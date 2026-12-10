import test from 'node:test';
import assert from 'node:assert/strict';
import {Ed25519Program,Keypair,PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import type {Connection,ParsedTransactionWithMeta} from '@solana/web3.js';
import {availability,decodeConfirmedReceipt,projectedTerms,reviewInput,reviewSale} from '../lib/server/devnet.ts';
import {ATA,ata,createBuyerAta,discriminator,feeInstructions,instructions,pda,resaleInstruction} from '../lib/server/abi.ts';
import {hash,SOL,TOKEN,threshold} from '../../src/core.ts';

const CONFIG_SIZE=121+64*24+8;
const sys=SystemProgram.programId,loader=new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'),token=new PublicKey(TOKEN);
const keys=Array.from({length:12},(_,i)=>Keypair.fromSeed(Buffer.alloc(32,i+1)));
const [progKey,walletKey,oracleKey,m1,m2,s1,s2]=keys;
const program=progKey.publicKey,wallet=walletKey.publicKey;
const mint1=m1.publicKey,mint2=m2.publicKey,source1=s1.publicKey,source2=s2.publicKey;
const amount=42n,rent=1_488_440,fee=10_000,flat=100_000n,price=25_000n;
const addr=(k:PublicKey)=>k.toBase58();
const asset=(mint:PublicKey,source:PublicKey)=>({mint:addr(mint),source:addr(source)});
const first=asset(mint1,source1),second=asset(mint1,source2);
const request=(assets=[first,second],cluster='devnet')=>reviewInput({cluster,wallet:addr(wallet),assets});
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
function mock(opts:{different?:boolean,treasury?:number,price?:bigint,race?:boolean,simulationFail?:boolean,archiveFail?:boolean,gate?:boolean,invalidMarket?:boolean,expire?:boolean}={}){
  const found=new Map<string,ReturnType<typeof fake>>([
    [addr(program),fake(loader,Buffer.alloc(36),rent,true)],
    [addr(pda(program,'config')),config(5n,opts.price)],
    [addr(pda(program,'treasury')),fake(sys,Buffer.alloc(0),opts.treasury??10_000_000)],
    [addr(wallet),fake(sys,Buffer.alloc(0),5_000_000)],
    [addr(mint1),mint()],[addr(mint2),mint()],[addr(source1),source(mint1)],
    [addr(source2),source(opts.different?mint2:mint1)],
  ]);
  const calls={read:0,market:0,simulate:0,archive:[] as {evidence:any,cluster:string}[]};
  const conn={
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
      assert(issuer);return {cluster:c,program,conn,mints:[addr(mint1),addr(mint2)],rpc:'synthetic local transport'};
    },
    signer:()=>oracleKey,
    gate:async()=>opts.gate??true,
    durable:()=>true,
    market:async(asset:any)=>{
      calls.market++;
      const path='https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/'+asset.mint;
      const now=new Date().toISOString();
      return {schema:'last-bid-evidence/1',mode:'mainnet-readonly',...asset,
        transfer:{kind:'ok'},
        quote:{kind:'no_route',at:now,url:`https://api.jup.ag/swap/v2/order?inputMint=${asset.mint}&outputMint=${SOL}&amount=${asset.amount}`},
        pools:{kind:'low',at:now,sources:[path+'/pools']},
        trades:{kind:'stale',at:now,sources:[path+'/trades']},
        purchase:{kind:opts.invalidMarket?'no_purchase':'purchased',source:'rpc_derived',signatures:['fixture only']},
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
test('devnet batch signs independently bound envelopes at the same reviewed terms, uses first vault rent once, archives before returning and sends nothing',async()=>{
  const {calls,deps}=mock();
  const r=await reviewSale(request(),deps);
  assert.equal(r.wallet,addr(wallet));assert.equal(r.cluster,'devnet');
  assert.equal(calls.market,0);assert.equal(calls.simulate,1);assert.equal(calls.archive.length,2);
  assert.equal(r.transactions[0].blockhash,r.transactions[1].blockhash);
  assert.deepEqual(r.transactions.map(x=>[x.configVersion,x.summary.feeLamports,x.simulation]),
    [['5',String(rent),'passed'],['5',String(flat),'after-previous-finalized']]);
  for(const [i,x] of r.transactions.entries()){
    const tx=Transaction.from(Buffer.from(x.base64,'base64')),e=calls.archive[i].evidence;
    assert.equal(tx.instructions.length,2);assert(tx.instructions[0].programId.equals(Ed25519Program.programId));
    assert.equal(tx.signature,null);
    assert.equal(x.source,e.source);assert.equal(x.evidenceHash,hash(e));assert.equal(e.mode,'devnet-fixture');
    assert.equal(e.marketChecked,false);assert.equal(e.purchaseChecked,false);
    assert.equal(tx.instructions[1].data.readBigUInt64LE(72),5n);
    assert.equal(tx.instructions[1].data.readBigUInt64LE(64),BigInt(x.summary.feeLamports));
  }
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
test('sale review refuses changed balances, failed simulation, expiry, cumulative shortfall and negative user outcome',async()=>{
  const race=mock({race:true});
  await assert.rejects(reviewSale(request(),race.deps),/state or source balances changed/);
  assert.equal(race.calls.archive.length,0);
  const noSim=mock({simulationFail:true});
  await assert.rejects(reviewSale(request(),noSim.deps),/simulation/);
  assert.equal(noSim.calls.archive.length,2);
  const late=mock({expire:true});
  await assert.rejects(reviewSale(request(),late.deps),/expired/);
  const treasury=mock({different:true,treasury:rent+1_000_000+1_000});
  await assert.rejects(reviewSale(request([first,asset(mint2,source2)]),treasury.deps),/Treasury cannot cover/);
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
