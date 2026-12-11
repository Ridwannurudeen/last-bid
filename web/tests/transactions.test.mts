import test from 'node:test';
import assert from 'node:assert/strict';
import {AddressLookupTableProgram,Ed25519Program,Keypair,PublicKey,SystemProgram,SYSVAR_CLOCK_PUBKEY,Transaction,VersionedTransaction} from '@solana/web3.js';
import type {Connection,ParsedTransactionWithMeta} from '@solana/web3.js';
import {availability,backfillSaleRegistry,decodeConfirmedReceipt,decodeConfirmedReceipts,inspectMainnetTreasury,projectedTerms,reviewInput,reviewResale,reviewSale} from '../lib/server/devnet.ts';
import {indexedSeller,recordFinalizedSale} from '../lib/server/sale-registry.ts';
import {archiveEvidence,getEvidence} from '../lib/server/evidence-store.ts';
import {isolatedRedis} from './redis-fixture.mts';
import {ATA,activityPda,ata,createBuyerAta,discriminator,feeInstructions,instructions,pda,resaleInstruction} from '../lib/server/abi.ts';
import {staticSaleAddresses} from '../lib/static-lookup.ts';
import {hash,SOL,TOKEN,threshold} from '../../src/core.ts';
import {reviewedSaleEvidence} from '../../src/approval.ts';

import {CONFIG_SIZE,CONFIG_INITIALIZATION_SLOT_OFFSET,CONFIG_REPLAY_CLOCK_OFFSET,CONFIG_REPLAY_EXPIRIES_OFFSET,RESALE_HOLD_SECONDS} from '../../src/chain-layout.ts';
const sys=SystemProgram.programId,loader=new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'),token=new PublicKey(TOKEN);
const keys=Array.from({length:12},(_,i)=>Keypair.fromSeed(Buffer.alloc(32,i+1)));
const [progKey,walletKey,oracleKey,m1,m2,s1,s2]=keys;
const program=progKey.publicKey,wallet=walletKey.publicKey;
const mint1=m1.publicKey,mint2=m2.publicKey,source1=s1.publicKey,source2=s2.publicKey;
const amount=42n,rent=1_488_440,fee=10_000,flat=100_000n,price=25_000n;
const addr=(k:PublicKey)=>k.toBase58();
const asset=(mint:PublicKey,source:PublicKey)=>({mint:addr(mint),source:addr(source)});
const first=asset(mint1,source1),second=asset(mint1,source2);
const request=(assets=[first,second],cluster='devnet',versioned=false)=>reviewInput({cluster,wallet:addr(wallet),assets,versioned});
const fake=(owner:PublicKey,data=Buffer.alloc(0),lamports=rent,executable=false)=>({owner,data,lamports,executable,rentEpoch:0});
function config(n=5n,p=price){
  const data=Buffer.alloc(CONFIG_SIZE);
  discriminator('account:Config').copy(data,0);
  wallet.toBuffer().copy(data,8);
  oracleKey.publicKey.toBuffer().copy(data,40);
  data.writeBigUInt64LE(p,72);data.writeBigUInt64LE(flat,80);data.writeBigUInt64LE(price,88);data.writeBigUInt64LE(42n,97);data.writeBigUInt64LE(42n,105);data.writeBigUInt64LE(n,113);
  return fake(program,data);
}
function mint(){
  const b=Buffer.alloc(82);b[45]=1;return fake(token,b);
}
function source(k:PublicKey,balance=amount){
  const b=Buffer.alloc(165);k.toBuffer().copy(b,0);wallet.toBuffer().copy(b,32);
  b.writeBigUInt64LE(balance,64);b[108]=1;return fake(token,b);
}
function mock(opts:{different?:boolean,treasury?:number,price?:bigint,race?:boolean,simulationFail?:boolean,archiveFail?:boolean,gate?:boolean,invalidMarket?:boolean,expire?:boolean,table?:'valid'|'wrong-owner'}={}){
  const found=new Map<string,ReturnType<typeof fake>>([
    [addr(program),fake(loader,Buffer.alloc(36),rent,true)],
    [addr(pda(program,'config')),config(5n,opts.price)],
    [addr(pda(program,'treasury')),fake(sys,Buffer.alloc(0),opts.treasury??10_000_000)],
    [addr(wallet),fake(sys,Buffer.alloc(0),5_000_000)],
    [addr(mint1),mint()],[addr(mint2),mint()],[addr(source1),source(mint1)],
    [addr(source2),source(opts.different?mint2:mint1)],
  ]);
  const calls={read:0,market:0,simulate:0,archive:[] as {evidence:any,cluster:string}[]};
  const lookup=opts.table?keys[10].publicKey:undefined;
  const conn={
    async getAccountInfoAndContext(key:PublicKey){
      assert(key.equals(lookup!));
      const addresses=staticSaleAddresses(program),data=Buffer.alloc(56+addresses.length*32);
      data.writeUInt32LE(1);data.writeBigUInt64LE((1n<<64n)-1n,4);
      addresses.forEach((k,i)=>k.toBuffer().copy(data,56+32*i));
      return {context:{slot:100},value:fake(opts.table==='valid'?AddressLookupTableProgram.programId:sys,data)};
    },
    async getMultipleAccountsInfo(a:PublicKey[]){
      calls.read++;
      return a.map(k=>opts.race&&calls.read>1&&k.equals(source1)?source(mint1,41n):found.get(addr(k))??null);
    },
    async getMinimumBalanceForRentExemption(){return rent;},
    async getLatestBlockhash(){return {blockhash:addr(keys[11].publicKey),lastValidBlockHeight:240};},
    async getFeeForMessage(){return {value:fee};},
    async getBlockHeight(){return opts.expire?226:100;},
    async simulateTransaction(t:unknown){
      calls.simulate++;assert(t);assert(calls.archive.length>0,'persist before exposing any actual oracle signature to the simulator');
      return {value:{err:opts.simulationFail?'mock rejection':null}};
    },
  } as unknown as Connection;
  return {calls,deps:{
    open:async(c:'devnet'|'mainnet-beta',issuer=false)=>{
      assert(issuer);return {cluster:c,program,conn,lookup,mints:[addr(mint1),addr(mint2)],rpc:'synthetic local transport'};
    },
    signer:()=>oracleKey,
    gate:async()=>opts.gate??true,
    durable:()=>true,
    reserve:async()=>'reserved' as const,
    market:async(asset:any)=>{
      calls.market++;
      const path='https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/'+asset.mint;
      const now=new Date().toISOString();
      return {schema:'last-bid-evidence/1',mode:'mainnet-readonly',...asset,
        transfer:{kind:'ok'},
        quote:{kind:'no_route',at:now,status:400,url:`https://api.jup.ag/swap/v2/order?inputMint=${asset.mint}&outputMint=${SOL}&amount=${asset.amount}`},
        pools:{kind:'low',at:now,observed:[],sources:[path+'/pools?page=1']},
        trades:{kind:'stale',at:now,latest:null,sources:[path+'/trades?trading_period=7d&include_anomalous=true']},
        purchase:{kind:opts.invalidMarket?'no_purchase':'purchased',source:'rpc_derived',sourceAccount:asset.source,signatures:['1'.repeat(64)]},
        thresholds:{dustMicros:String(threshold.dustMicros),poolMicros:String(threshold.poolMicros),staleSecs:threshold.staleSecs},
      };
    },
    archive:async(evidence:any,cluster:'devnet'|'mainnet-beta')=>{
      calls.archive.push({evidence,cluster});return opts.archiveFail?'tampered':hash(evidence);
    },
  }};
}
test('sale request refuses duplicates, unsupported clusters and wallet PDAs',()=>{
  assert.throws(()=>request([first,first]),/only once/);
  assert.throws(()=>request([first],'localhost'),/supported Solana cluster/);
  assert.throws(()=>reviewInput({cluster:'devnet',wallet:addr(pda(program,'vault')),assets:[first]}),/wallet-controlled/);
  assert.throws(()=>request([asset(new PublicKey(SOL),source1)]),/Wrapped SOL/);
});

test('Mainnet inspection reads finalized treasury state while issuance is paused',async()=>{
  const conf=config(5n,150_000n);
  conf.data[96]=1;
  conf.data.writeBigInt64LE(130n,CONFIG_REPLAY_CLOCK_OFFSET);
  for(const [i,expiry] of [129n,130n,131n].entries())conf.data.writeBigInt64LE(expiry,CONFIG_REPLAY_EXPIRIES_OFFSET+i*8);
  const pdaBalance=fake(sys,Buffer.alloc(0),200_000_000);
  const clock=fake(new PublicKey('Sysvar1111111111111111111111111111111111111'),Buffer.alloc(40));
  clock.data.writeBigUInt64LE(500n,0);
  clock.data.writeBigInt64LE(120n,32);
  const conn={
    async getMultipleAccountsInfoAndContext(accounts:PublicKey[],commitment:string){
      assert.deepEqual(accounts,[program,pda(program,'config'),pda(program,'treasury'),SYSVAR_CLOCK_PUBKEY]);
      assert.equal(commitment,'finalized');
      return {context:{slot:500},value:[fake(loader,Buffer.alloc(36),rent,true),conf,pdaBalance,clock]};
    },
    async getMinimumBalanceForRentExemption(bytes:number,commitment:string){
      assert.equal(commitment,'finalized');
      return new Map([[24,100_000],[165,1_400_000],[170,1_500_000]]).get(bytes);
    },
  } as unknown as Connection;
  const open=async(cluster:string,issue?:boolean)=>{
    assert.equal(cluster,'mainnet-beta');assert.equal(issue,false);
    return {cluster:'mainnet-beta' as const,program,conn,mints:[],rpc:'synthetic local transport'};
  };
  const signal=AbortSignal.timeout(1000);
  assert.deepEqual(await inspectMainnetTreasury(signal,open),{slot:500,paused:true,price:150_000n,
    resalePrice:price,configVersion:5n,finalizedSales:42n,balance:200_000_000n,activityRent:100_000n,
    existingHold:1_050_000n,legacyHold:2_500_000n,extendedHold:2_600_000n,replay:{used:2,capacity:64}});
  pdaBalance.executable=true;
  await assert.rejects(inspectMainnetTreasury(signal,open),/treasury balance is unavailable/);
  pdaBalance.executable=false;
  clock.data.writeBigUInt64LE(499n,0);
  await assert.rejects(inspectMainnetTreasury(signal,open),/Solana clock is unavailable/);
});
test('legacy fallback archives and returns only the first offer; it does not pre-sign the rest',async()=>{
  for(const knob of [undefined,'wrong-owner'] as const){
    const {calls,deps}=mock({table:knob});
    const r=await reviewSale(request(undefined,'devnet',Boolean(knob)),deps);
    assert.deepEqual(r.remaining,[second]);assert.equal(r.packet,undefined);
    assert.equal(r.transactions.length,1);assert.equal(calls.archive.length,1);
    assert.equal(calls.market,0);assert.equal(calls.simulate,1);
    const x=r.transactions[0], e=calls.archive[0].evidence, tx=Transaction.from(Buffer.from(x.base64,'base64'));
    assert.equal(x.simulation,'passed');assert.equal(x.summary.feeLamports,String(rent));assert.equal(tx.signature,null);
    assert.equal(x.source,e.source);assert.equal(x.evidenceHash,hash(e));assert.equal(e.mode,'devnet-fixture');
    assert.equal(e.marketChecked,false);assert.equal(e.purchaseChecked,false);
  }
});
test('one v0 review packet archives both sales, allocates a shared fee, and leaves the third unsigned',async()=>{
  const {calls,deps}=mock({table:'valid'});
  const extra=asset(mint2,keys[9].publicKey);
  const review=await reviewSale(request([first,second,extra],'devnet',true),deps);
  assert.deepEqual(review.remaining,[extra]);assert.deepEqual(review.transactions,[]);
  assert.equal(calls.archive.length,2);assert.equal(calls.simulate,1);
  assert.ok(review.packet);
  const {packet}=review,wire=Buffer.from(packet.base64,'base64'),tx=VersionedTransaction.deserialize(wire);
  assert(wire.length<=1232);assert.equal(tx.version,0);assert.equal(tx.message.compiledInstructions.length,4);
  assert.equal(tx.message.addressTableLookups.length,1);assert.equal(tx.signatures.length,1);assert(tx.signatures[0].every(b=>b===0));
  assert.deepEqual(packet.items.map(x=>[x.configVersion,x.summary.feeLamports,x.summary.networkFeeLamports,x.simulation]),
    [['5',String(rent),'5000','passed'],['5',String(flat),'5000','passed']]);
  assert.deepEqual(packet.items.map(x=>x.evidenceHash),calls.archive.map(x=>hash(x.evidence)));
});
test('mainnet binds fresh market and purchase evidence to this precise source; gate and evidence retention fail closed',async()=>{
  const t=mock();
  const r=await reviewSale(request([first],'mainnet-beta'),t.deps);
  assert.equal(t.calls.market,1);
  const saved=t.calls.archive[0];
  assert.equal(saved.cluster,'mainnet-beta');assert.equal(saved.evidence.mode,'mainnet-readonly');
  assert.equal(saved.evidence.marketChecked,true);assert.equal(saved.evidence.purchaseChecked,true);
  assert.equal(saved.evidence.stage,'approved-unsigned');
  assert.equal(saved.evidence.source,r.transactions[0].source);
  assert.equal(hash(saved.evidence),r.transactions[0].evidenceHash);
  const market=mock({invalidMarket:true});
  await assert.rejects(reviewSale(request([first],'mainnet-beta'),market.deps),/stale|changed/);
  assert.equal(market.calls.archive.length,0);
  const gate=mock({gate:false});
  await assert.rejects(reviewSale(request([first],'mainnet-beta'),gate.deps),/gate/);
  assert.equal(gate.calls.archive.length,0);
  const store=mock({archiveFail:true});
  await assert.rejects(reviewSale(request([first],'mainnet-beta'),store.deps),/retained/);
});
if(process.env.LAST_BID_TEST_REDIS==='1')test('a two-sale review survives a partial archive outage without issuing an attestation',{timeout:15000},async t=>{
  const {redis}=await isolatedRedis(t);
  const env={LAST_BID_KV_REST_URL:'https://archive-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token'};
  const {deps,calls}=mock({table:'valid'});
  const reserve=t.mock.fn(deps.reserve);
  const signingKey=t.mock.getter(oracleKey,'secretKey');
  let outage:'SET'|'GET'|undefined;
  const pending:Promise<string>[]=[];
  const review=()=>reviewSale(request([first,second],'mainnet-beta',true),{...deps,reserve,
    archive:(evidence,cluster)=>{
      calls.archive.push({evidence,cluster});
      const store=archiveEvidence(evidence,cluster,env,(url,init)=>{
        const [command]=JSON.parse(String(init?.body));
        if(evidence.source===second.source&&command===outage)return Promise.resolve(new Response(null,{status:503}));
        return redis(url,init);
      });
      pending.push(store);
      return store;
    },
  });
  for(const command of ['SET','GET'] as const){
    outage=command;
    await assert.rejects(review(),/Durable evidence provider rejected request/);
    // Both archive calls start concurrently. Finish the surviving write before checking durable state.
    const [firstWrite,secondWrite]=await Promise.allSettled(pending.splice(0));
    assert.equal(firstWrite.status,'fulfilled');
    assert.equal(secondWrite.status,'rejected');
    const [a,b]=calls.archive.splice(0).map(row=>row.evidence);
    assert.deepEqual([a.source,b.source],[first.source,second.source]);
    assert.deepEqual(await getEvidence(hash(a),env,redis),a);
    assert.deepEqual(await getEvidence(hash(b),env,redis),command==='GET'?b:null);
    assert.equal(signingKey.mock.callCount(),0);
    assert.equal(reserve.mock.callCount(),0);
    assert.equal(calls.simulate,0);
  }
  outage=undefined;
  const {packet}=await review();
  assert.ok(packet);
  assert.equal(reserve.mock.callCount(),1);
  assert.ok(signingKey.mock.callCount()>0);
  assert.equal(calls.simulate,1);
  assert.deepEqual(packet.items.map(item=>item.source),[first.source,second.source]);
  const tx=VersionedTransaction.deserialize(Buffer.from(packet.base64,'base64'));
  assert.equal(tx.version,0);
  assert.equal(tx.message.compiledInstructions.length,4);
  assert.deepEqual(tx.signatures,[new Uint8Array(64)]);
  for(const [i,item] of packet.items.entries()){
    const evidence=calls.archive[i].evidence;
    assert.equal(item.evidenceHash,hash(evidence));
    assert.deepEqual(await getEvidence(item.evidenceHash,env,redis),evidence);
    assert.equal(Buffer.from(tx.message.compiledInstructions[2*i+1].data.subarray(16,48)).toString('hex'),item.evidenceHash);
  }
});
test('Mainnet review refuses market evidence collected with narrower provider filters',async()=>{
  const intended={...first,wallet:addr(wallet),amount:'42'};
  const evidence=await mock().deps.market(intended);
  const pools=evidence.pools,trades=evidence.trades,quote=evidence.quote;
  const pool=addr(mint2);
  const poolPath='https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/'+pool+'/trades?trading_period=7d&include_anomalous=true';
  const poolPages=[pools.sources[0],pools.sources[0].replace('page=1','page=2')];
  const complete={...evidence,pools:{...pools,sources:poolPages,observed:[{address:pool,reserveMicros:'99000000'}]},trades:{...trades,sources:[...trades.sources,poolPath]}};
  const now=Date.now();
  assert.equal(reviewedSaleEvidence(complete,intended).accepted,true);
  const altered=[
    {...complete,quote:{...quote,url:quote.url+'&excludeRouters=metis'}},
    {...complete,quote:{...quote,url:quote.url+'&amount=42'}},
    {...complete,quote:{...quote,status:429}},
    {...complete,pools:{...complete.pools,sources:[poolPages[1],poolPages[0]]}},
    {...complete,pools:{...complete.pools,sources:[poolPages[0]]}},
    {...complete,pools:{...complete.pools,sources:[...poolPages,poolPages[0].replace('page=1','page=3')]}},
    {...complete,pools:{...complete.pools,observed:[{address:pool,reserveMicros:'100000000'}]}},
    {...complete,trades:{...trades,sources:[trades.sources[0],poolPath+'&trade_volume_in_usd_greater_than=100']}},
    {...complete,trades:{...trades,sources:[trades.sources[0],poolPath.replace('7d','1d')]}},
    {...complete,trades:{...complete.trades,latest:new Date().toISOString()}},
    {...complete,trades:{...complete.trades,at:new Date(now-60_000).toISOString(),latest:new Date(now-threshold.staleSecs*1000-30_000).toISOString()}},
    {...complete,trades:{...complete.trades,sources:[...complete.trades.sources,poolPath]}},
    {...complete,purchase:{...complete.purchase,sourceAccount:addr(source2)}},
    {...complete,purchase:{...complete.purchase,signatures:[complete.purchase.signatures[0],complete.purchase.signatures[0]]}},
    {...complete,purchase:{...complete.purchase,signatures:['fixture only']}},
  ];
  for(const candidate of altered)assert.equal(reviewedSaleEvidence(candidate,intended,now).accepted,false);
  const conversion={at:quote.at,micros:'60000000',url:'https://pro-api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true'};
  const dust={...complete,quote:{...quote,kind:'dust',status:200,outLamports:'100000',outMicros:'6000',price:conversion}};
  assert.equal(reviewedSaleEvidence(dust,intended).accepted,true);
  assert.equal(reviewedSaleEvidence({...dust,quote:{...dust.quote,price:{...conversion,url:conversion.url.replace('usd','eur')}}},intended).accepted,false);
});
test('mainnet atomically reserves exposure for approved accounts before signing or simulation',async()=>{
  const t=mock({table:'valid'});
  const reserved:unknown[]=[];
  const deps={...t.deps,reserve:async (terms:unknown)=>{
    assert.equal(t.calls.archive.length,2);
    assert.equal(t.calls.simulate,0);
    reserved.push(terms);
    return 'limited' as const;
  }};
  await assert.rejects(reviewSale(request([first,second,asset(mint2,keys[9].publicKey)],'mainnet-beta',true),deps),/pilot limit/);
  assert.equal(t.calls.simulate,0);
  assert.equal(reserved.length,1);
  assert.deepEqual(reserved[0],{program:addr(program),price,lamports:2n*price+BigInt(rent),newMints:1,expiry:BigInt(t.calls.archive[0].evidence.expiresAt)});
});
test('a zero rent quote returned on an RPC error cannot understate required rent',async()=>{
  const t=mock();
  for(const degraded of ['finalized','confirmed'] as const){
    const deps={...t.deps,open:async (cluster:'devnet'|'mainnet-beta',issue=false)=>{
      const opened=await t.deps.open(cluster,issue);
      opened.conn.getMinimumBalanceForRentExemption=async (_size,commitment)=>commitment===degraded?0:rent;
      return opened;
    },reserve:async()=>assert.fail('rent failure reached the budget')};
    await assert.rejects(reviewSale(request([first],'mainnet-beta'),deps),/rent quote is unavailable/);
    assert.equal(t.calls.simulate,0);
  }
});
test('sale review refuses changed balances, failed simulation, expiry, cumulative shortfall and negative user outcome',async()=>{
  const race=mock({race:true});
  await assert.rejects(reviewSale(request(),race.deps),/state or source balances changed/);
  assert.equal(race.calls.archive.length,0);
  const noSim=mock({simulationFail:true,table:'valid'});
  await assert.rejects(reviewSale(request(undefined,'devnet',true),noSim.deps),/simulation/);
  assert.equal(noSim.calls.archive.length,2);
  const late=mock({expire:true});
  await assert.rejects(reviewSale(request(),late.deps),/expired/);
  const treasury=mock({different:true,table:'valid',treasury:rent+1_000_000+1_000});
  await assert.rejects(reviewSale(request([first,asset(mint2,source2)],'devnet',true),treasury.deps),/Treasury cannot cover/);
  assert.equal(treasury.calls.archive.length,0);
  const neg=mock({price:1000n});
  await assert.rejects(reviewSale(request(),neg.deps),/lose lamports/);
});
test('pre-funded new vault, existing fee and marginal network funding use distinct projections',()=>{
  const common={rent:1488n,sourceRefund:1488n,price:50n,flatFee:200n,networkFee:25n,treasury:2_000_000n,wallet:100n};
  assert.deepEqual(projectedTerms({...common,exists:false,prefunded:400n}),{
    rentDue:1088n,serviceFee:1088n,afterTreasury:1_999_950n,afterWallet:525n,sellerProceeds:425n,
  });
  assert.deepEqual(projectedTerms({...common,exists:true,prefunded:0n}),{
    rentDue:0n,serviceFee:200n,afterTreasury:2_000_150n,afterWallet:1413n,sellerProceeds:1313n,
  });
  assert.throws(()=>projectedTerms({...common,exists:false,prefunded:0n,wallet:0n}),/before rent returns/);
});
test('mainnet execution is unavailable in an unconfigured local environment',async()=>{
  const a=await availability();
  assert.equal(a.maxAssets,4);
  if(process.env.LAST_BID_ENABLE_MAINNET!=='true')assert.equal(a.clusters['mainnet-beta'].enabled,false);
});
test('resale wire binds amount and price, creates only the buyer ATA idempotently',()=>{
  const ix=resaleInstruction({program,buyer:wallet,mint:mint1,token,amount,price});
  assert.deepEqual(ix.data.subarray(0,8),discriminator('global:resale'));assert.equal(ix.data.length,24);
  assert.equal(ix.data.readBigUInt64LE(8),price);assert.equal(ix.data.readBigUInt64LE(16),amount);
  assert.equal(addr(ix.keys[5].pubkey),addr(ata(pda(program,'vault'),mint1,token)));
  assert.equal(addr(ix.keys[6].pubkey),addr(ata(wallet,mint1,token)));
  const create=createBuyerAta(wallet,mint1,token);
  assert(create.programId.equals(ATA));assert.deepEqual(create.data,Buffer.from([1]));
  assert.deepEqual(create.keys.filter(x=>x.isSigner).map(x=>addr(x.pubkey)),[addr(wallet)]);
});
function b58(b:Buffer){
  const abc='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let s='',v=BigInt('0x'+b.toString('hex'));while(v>0n){s=abc[Number(v%58n)]+s;v/=58n;}
  let zeros=0;while(zeros<b.length&&b[zeros]===0)zeros++;return '1'.repeat(zeros)+s;
}
test('finalized readback authenticates signed bytes, event identity, fee, slot and independent sale ID',()=>{
  const evidenceHash='34'.repeat(32),signature=b58(Buffer.alloc(64,42));
  const s={program,seller:wallet,source:source1,mint:mint1,token,amount,evidenceHash,expiry:600n,price,feeBound:1000n,configVersion:5n};
  const outer=instructions(s,oracleKey.secretKey).map(i=>({data:b58(i.data),accounts:i.keys.map(x=>x.pubkey),programId:i.programId}));
  const event=Buffer.alloc(216);
  Buffer.from('e445a52e51cb9a1d','hex').copy(event,0);discriminator('event:SaleEvent').copy(event,8);
  for(const [offset,k] of [[16,wallet],[48,mint1],[80,source1]] as const)k.toBuffer().copy(event,offset);
  for(const [offset,n] of [[112,amount],[120,price],[128,1000n],[136,1488n],[144,price+488n],[152,1000n],[192,100n],[208,16n]] as const)
    event.writeBigUInt64LE(n,offset);
  Buffer.from(evidenceHash,'hex').copy(event,160);event.writeBigInt64LE(1796842800n,200);
  const meta={err:null,fee,innerInstructions:[{index:1,instructions:[{programId:program,data:b58(event)}]}]};
  const tx={meta,slot:100,transaction:{signatures:[signature],message:{instructions:outer,accountKeys:[{pubkey:wallet}]}}} as unknown as ParsedTransactionWithMeta;
  assert.equal(decodeConfirmedReceipt(tx,program,signature,'mainnet-beta').netLamports,String(price+488n-BigInt(fee)));
  assert.throws(()=>decodeConfirmedReceipt(tx,program,b58(Buffer.alloc(64,43)),'mainnet-beta'),/signature/);
  assert.throws(()=>decodeConfirmedReceipt({...tx,slot:101},program,signature,'mainnet-beta'),/does not match/);
  assert.equal(decodeConfirmedReceipt(tx,program,signature,'mainnet-beta').saleId,'16');
  const vault=outer[1].accounts[6];
  outer[1].accounts[6]=source2;
  assert.throws(()=>decodeConfirmedReceipts(tx,program,signature,'mainnet-beta'),/vault/);
  outer[1].accounts[6]=vault;
  const s2={...s,source:source2,mint:mint2};
  const e2=Buffer.from(event);source2.toBuffer().copy(e2,80);mint2.toBuffer().copy(e2,48);e2.writeBigUInt64LE(17n,208);
  const group={...tx,version:0,meta:{...meta,fee:15001,innerInstructions:[...meta.innerInstructions,{index:3,instructions:[{programId:program,data:b58(e2)}]}]},
    transaction:{...tx.transaction,message:{...tx.transaction.message,instructions:[...outer,...instructions(s2,oracleKey.secretKey).map(i=>({data:b58(i.data),accounts:i.keys.map(x=>x.pubkey),programId:i.programId}))]}}} as unknown as ParsedTransactionWithMeta;
  const rows=decodeConfirmedReceipts(group,program,signature,'mainnet-beta');
  assert.deepEqual(rows.map(x=>[x.saleId,x.networkFeeLamports,x.transactionNetworkFeeLamports]),[['16','7501','15001'],['17','7500','15001']]);
  assert.equal(decodeConfirmedReceipt(group,program,signature,'mainnet-beta',addr(source2)).saleId,'17');
  assert.throws(()=>decodeConfirmedReceipt(group,program,signature,'mainnet-beta'),/Specify a source/);
  const signatureBytes=Buffer.from(instructions(s,oracleKey.secretKey)[0].data);
  signatureBytes[113]^=1;outer[0].data=b58(signatureBytes);
  assert.throws(()=>decodeConfirmedReceipt(tx,program,signature,'mainnet-beta'),/does not match/);
});

test('RPC fee-calibration message has an invalid zero oracle signature',()=>{
  const [verifyIx,sellIx]=feeInstructions({program,seller:wallet,source:source1,mint:mint1,token,amount,evidenceHash:'01'.repeat(32),
    expiry:600n,price,feeBound:1000n,configVersion:5n},oracleKey.publicKey);
  assert(verifyIx.programId.equals(Ed25519Program.programId));
  assert.deepEqual(verifyIx.data.subarray(48,112),Buffer.alloc(64));
  assert.equal(sellIx.data.length,80);
});

function resaleMock(knob:'prior-seller'|'other-seller'|'pruned'|'missing'|'recent'|'no-events'|'older-omitted'|'busy'|'tampered'|'paused'|
  'signature'|'digest'|'layout'|'precompile'|'authority'|'token'|'extra-sale'|'conflict'){
  const buyer=wallet,mintKey=mint1,vaultAuthority=pda(program,'vault'),vaultKey=ata(vaultAuthority,mintKey,token);
  const oldSeller=knob==='prior-seller'?buyer:keys[8].publicKey;
  const terms={program,seller:oldSeller,source:source1,mint:mintKey,token,amount,evidenceHash:'ab'.repeat(32),expiry:600n,price,feeBound:1000n,configVersion:5n};
  const conf=config();
  if(knob==='paused')conf.data[96]=1;
  const past=BigInt(Math.floor(Date.now()/1000)-RESALE_HOLD_SECONDS-300);
  const record=Buffer.alloc(24);discriminator('account:VaultActivity').copy(record);
  record.writeBigInt64LE(knob==='recent'?past+500n:past,8);
  record.writeBigUInt64LE(knob==='busy'?130n:knob==='older-omitted'?2n:1n,16);
  conf.data.writeBigUInt64LE(50n,CONFIG_INITIALIZATION_SLOT_OFFSET);
  const event=Buffer.alloc(216);
  Buffer.from('e445a52e51cb9a1d','hex').copy(event,0);discriminator('event:SaleEvent').copy(event,8);
  oldSeller.toBuffer().copy(event,16);mintKey.toBuffer().copy(event,48);source1.toBuffer().copy(event,80);
  event.writeBigUInt64LE(amount,112);event.writeBigUInt64LE(75n,192);
  Buffer.from(terms.evidenceHash,'hex').copy(event,160);event.writeBigInt64LE(past,200);
  if(knob==='tampered')event[160]^=1;
  const signature=b58(Buffer.alloc(64,43));
  const saleIxs=instructions(terms,oracleKey.secretKey).map(i=>({data:b58(i.data),accounts:i.keys.map(k=>k.pubkey),programId:i.programId}));
  if(knob==='signature'||knob==='digest'||knob==='layout'){
    const bytes=Buffer.from(instructions(terms,oracleKey.secretKey)[0].data);
    bytes[knob==='signature'?48:knob==='digest'?112:4]^=1;
    saleIxs[0].data=b58(bytes);
  }
  if(knob==='precompile')saleIxs[0].programId=sys;
  if(knob==='authority')saleIxs[1].accounts[2]=buyer;
  if(knob==='token')saleIxs[1].accounts[7]=sys;
  // A direct sale mixed with an unrelated outer instruction must still be found.
  const outer=[{programId:sys,accounts:[],data:'1'},...saleIxs];
  const evidence={slot:75,meta:{err:null,innerInstructions:[{index:2,instructions:[{programId:program,data:b58(event)}]}]},
    transaction:{signatures:[signature],message:{instructions:outer}}};
  if(knob==='extra-sale'||knob==='conflict'){
    const second=Buffer.from(event);source2.toBuffer().copy(second,80);
    if(knob==='extra-sale')second.writeBigUInt64LE(1n,208);
    outer.push(...instructions({...terms,source:source2},oracleKey.secretKey).map(i=>({data:b58(i.data),accounts:i.keys.map(k=>k.pubkey),programId:i.programId})));
    evidence.meta.innerInstructions.push({index:4,instructions:[{programId:program,data:b58(second)}]});
  }
  const held=source(mintKey);vaultAuthority.toBuffer().copy(held.data,32);
  const accounts=new Map([[addr(program),fake(loader,Buffer.alloc(36),rent,true)],[addr(pda(program,'config')),conf],
    [addr(mintKey),mint()],[addr(buyer),fake(sys,Buffer.alloc(0),100_000_000)],[addr(oldSeller),fake(sys,Buffer.alloc(0),100_000_000)],
    [addr(vaultKey),held],[addr(activityPda(program,mintKey)),fake(program,record)],[addr(pda(program,'treasury')),fake(sys)]]);
  const calls={history:0,priced:0,simulated:0};
  const refs=knob==='busy'?Array.from({length:130},(_,i)=>b58(Buffer.alloc(64,i+1))):[];
  const conn={
    getMultipleAccountsInfo:async (keys:PublicKey[])=>keys.map(k=>accounts.get(addr(k))??null),
    getMultipleAccountsInfoAndContext:async (keys:PublicKey[])=>({context:{slot:100},value:keys.map(k=>accounts.get(addr(k))??null)}),
    async getSignaturesForAddress(key:PublicKey,opts:{minContextSlot:number,limit:number,before?:string},commitment:string){
      calls.history++;assert(key.equals(vaultKey));assert.equal(opts.minContextSlot,100);assert.equal(commitment,'finalized');
      if(knob==='busy'){
        const from=opts.before?refs.indexOf(opts.before)+1:0;
        return refs.slice(from,from+opts.limit).map(signature=>({signature,slot:75,err:null}));
      }
      return knob==='no-events'||knob==='pruned'?[]:[{signature,slot:75,err:null}];
    },
    async getParsedTransactions(ids:string[],opts:{commitment:string,maxSupportedTransactionVersion:number}){
      if(knob==='busy')return ids.map(id=>{
        const data=Buffer.from(event);data.writeBigUInt64LE(BigInt(refs.indexOf(id)),208);
        return {...evidence,transaction:{...evidence.transaction,signatures:[id]},
          meta:{err:null,innerInstructions:[{index:2,instructions:[{programId:program,data:b58(data)}]}]}};
      });
      assert.deepEqual(ids,[signature]);assert.equal(opts.commitment,'finalized');assert.equal(opts.maxSupportedTransactionVersion,0);
      return knob==='missing'?[null]:[evidence];
    },
    getMinimumBalanceForRentExemption:async()=>rent,
    getLatestBlockhash:async()=>({blockhash:addr(keys[9].publicKey),lastValidBlockHeight:200}),
    getFeeForMessage:async()=>{calls.priced++;return {value:fee};},
    simulateTransaction:async()=>{calls.simulated++;return {value:{err:null}};},
  } as unknown as Connection;
  const open=async()=>({cluster:'devnet' as const,program,conn,rpc:'local test',mints:[addr(mintKey)]});
  return {calls,open,review:(lookup:typeof indexedSeller=async()=>'unverified')=>reviewResale('devnet',addr(buyer),addr(mintKey),open,lookup)};
}
test('resale review refuses an earlier seller from finalized history before transaction building',async()=>{
  const prior=resaleMock('prior-seller');await assert.rejects(prior.review(),/previously sold into this mint/);
  assert.deepEqual(prior.calls,{history:1,priced:0,simulated:0});
  const other=resaleMock('other-seller'),offer=await other.review();
  assert.equal(offer.wallet,addr(wallet));assert.equal(offer.mint,addr(mint1));
  assert.deepEqual(other.calls,{history:1,priced:1,simulated:1});assert.equal(Transaction.from(Buffer.from(offer.base64,'base64')).signature,null);
});
test('resale review fails closed on pruned, incomplete or absent history, and skips RPC history during the hold',async()=>{
  for(const knob of ['pruned','missing','no-events','older-omitted'] as const){
    const t=resaleMock(knob);await assert.rejects(t.review(),/history could not be verified/);assert.equal(t.calls.priced,0);
  }
  const recent=resaleMock('recent');await assert.rejects(recent.review(),/holding period/);
  assert.deepEqual(recent.calls,{history:0,priced:0,simulated:0});
});

test('registry backfill reuses finalized mixed-instruction checks and verifies the stored checkpoint',async()=>{
  const signal=AbortSignal.timeout(2000);
  for(const knob of ['tampered','pruned','missing','signature','digest','layout','precompile','authority','token','extra-sale','older-omitted','other-seller'] as const){
    const {open}=resaleMock(knob);
    let writes=0;
    await assert.rejects(backfillSaleRegistry('devnet',addr(mint1),signal,{open,
      record:async()=>{writes++;return true;},lookup:async()=>'unverified'}),/history could not be verified/);
    assert.equal(writes,knob==='older-omitted'||knob==='other-seller'?1:0,knob);
  }
  const prior=resaleMock('prior-seller');
  await assert.rejects(prior.review(async()=>'prior'),/previously sold/);
  assert.deepEqual(prior.calls,{history:0,priced:0,simulated:0});
  const paused=resaleMock('paused');
  await assert.rejects(paused.review(),/paused/);
  const proof=await backfillSaleRegistry('devnet',addr(mint1),signal,{open:paused.open,record:async()=>true,lookup:async()=>'prior'});
  assert.equal(proof.count,'1');
  assert.deepEqual(paused.calls,{history:1,priced:0,simulated:0});
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('backfill covers a vault exceeding the interactive scan limit and keeps resale reads bounded',{timeout:15000},async t=>{
  const {redis}=await isolatedRedis(t);
  const env={LAST_BID_KV_REST_URL:'https://registry-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token'};
  const lookup:typeof indexedSeller=(proof,buyer,signal)=>indexedSeller(proof,buyer,signal,env,redis);
  const record:typeof recordFinalizedSale=(cluster,id,sale,signal)=>recordFinalizedSale(cluster,id,sale,signal,env,redis);
  const {open,review,calls}=resaleMock('busy');
  await assert.rejects(review(lookup),/history could not be verified/);
  const signal=AbortSignal.timeout(10000);
  const proof=await backfillSaleRegistry('devnet',addr(mint1),signal,{open,record,lookup});
  assert.equal(proof.count,'130');
  assert.equal(calls.history,2);
  await assert.rejects(reviewResale('devnet',addr(keys[8].publicKey),addr(mint1),open,lookup),/previously sold/);
  assert.equal((await review(lookup)).wallet,addr(wallet));
  assert.deepEqual(calls,{history:2,priced:1,simulated:1});
  assert.deepEqual(await backfillSaleRegistry('devnet',addr(mint1),signal,{open,record,lookup}),proof);
  assert.equal(calls.history,3);
  await assert.rejects(backfillSaleRegistry('devnet',addr(mint1),signal,{open:resaleMock('conflict').open,record,lookup}),/history could not be verified/);
  await assert.rejects(review(lookup),/history could not be verified/);
});
