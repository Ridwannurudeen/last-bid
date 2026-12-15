import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import {exitOrder,exitReceipt,exitRecord,MEMO_PROGRAM} from '../lib/server/exit.ts';
import {archiveEvidence,getEvidence} from '../lib/server/evidence-store.ts';
import {hash,SOL,TOKEN} from '../../src/core.ts';

// Synthetic addresses only; nothing is signed or sent.
const pk=(s:string)=>new PublicKey(createHash('sha256').update('exit '+s).digest()).toBase58();
const wallet=pk('wallet'),source=pk('source'),mint=pk('mint'),other=pk('other');
const blockhash=pk('blockhash'),swapSignature='5'.repeat(88);
const {SystemProgram,TransactionMessage,VersionedTransaction,TransactionInstruction}=await import('@solana/web3.js');
// A real, unsigned v0 swap stand-in paid by the holder; the preview must simulate it and never return it.
const swapBytes=(payer=wallet,program='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')=>Buffer.from(new VersionedTransaction(new TransactionMessage({payerKey:new PublicKey(payer),recentBlockhash:blockhash,
  instructions:[SystemProgram.transfer({fromPubkey:new PublicKey(payer),toPubkey:new PublicKey(other),lamports:1}),
  new TransactionInstruction({programId:new PublicKey(program),keys:[{pubkey:new PublicKey(source),isSigner:false,isWritable:true}],data:Buffer.alloc(0)})]}).compileToV0Message()).serialize()).toString('base64');

const account=(info:Record<string,unknown>={})=>({value:{owner:TOKEN,lamports:2039280,data:{parsed:{info:{mint,owner:wallet,state:'initialized',tokenAmount:{amount:'1000'},...info}}}}});
const order=(extra:Record<string,unknown>={})=>({status:200,payload:{inputMint:mint,outputMint:SOL,inAmount:'1000',outAmount:'40000',taker:wallet,
  transaction:swapBytes(),requestId:'r-1',lastValidBlockHeight:'99',signatureFeeLamports:5000,signatureFeePayer:wallet,prioritizationFeeLamports:29,prioritizationFeePayer:wallet,rentFeeLamports:0,rentFeePayer:null,router:'metis',...extra}});
function deps({source:src=account(),quote=order(),tx=null as unknown,after=account({tokenAmount:{amount:'0'}})}={}){
  const calls:string[]=[];let reads=0;
  return {calls,deps:{
    rpc:async(method:string,params:unknown[])=>{
      calls.push(method);
      if(method==='getAccountInfo')return reads++===0?src:after;
      if(method==='getTransaction')return tx;
      if(method==='getLatestBlockhash')return {value:{blockhash,lastValidBlockHeight:500}};
      throw Error('unexpected '+method+JSON.stringify(params));
    },
    fetchJson:async(url:string)=>{calls.push(url);return quote;},
    now:()=>'2026-12-11T12:00:00.000Z',
  }};
}

test('an exit order is only offered for the holder\'s own transferable account and an exact taker quote',async()=>{
  const {deps:ok,calls}=deps();
  const r=await exitOrder({wallet,source},ok);
  assert.equal(r.transaction,swapBytes());
  assert.equal(r.outLamports,'40000');
  assert.equal(r.networkFeeLamports,'5029');
  assert.equal(r.evidenceHash,hash(r.evidence));
  assert.equal(r.evidence.schema,'last-bid-exit/1');
  assert.equal(r.evidence.mode,'mainnet-readonly');
  const expectedMessageHash=createHash('sha256').update(VersionedTransaction.deserialize(Buffer.from(swapBytes(),'base64')).message.serialize()).digest('hex');
  assert.equal(Reflect.get(r.evidence.quote,'messageHash'),expectedMessageHash);
  assert.equal(r.evidence.burnAlternative.proceedsLamports,'0');
  assert.match(calls.find(c=>c.startsWith('https://api.jup.ag'))!,new RegExp('taker='+wallet));
  assert.match(calls.find(c=>c.startsWith('https://api.jup.ag'))!,/excludeRouters=jupiterz/);
  for(const [label,src] of [['owner',account({owner:other})],['frozen',account({state:'frozen'})],['delegate',account({delegate:other})],
    ['empty',account({tokenAmount:{amount:'0'}})],['close authority',account({closeAuthority:other})]] as const)
    await assert.rejects(exitOrder({wallet,source},deps({source:src}).deps),Error,label);
  for(const bad of [{inAmount:'999'},{outputMint:mint},{taker:other},{transaction:null},{outAmount:'-1'},{signatureFeePayer:other}])
    await assert.rejects(exitOrder({wallet,source},deps({quote:order(bad)}).deps));
  await assert.rejects(exitOrder({wallet,source},deps({quote:{status:200,payload:{errorCode:'NO_ROUTES_FOUND'}}}).deps),/No sale route/);
  await assert.rejects(exitOrder({wallet:'bad',source},ok),/address/);
});

test('the receipt closes the emptied account and anchors the evidence only after the holder\'s swap sold that exact balance',async()=>{
  const {deps:o}=deps();
  const {evidence}=await exitOrder({wallet,source},o);
  const evidenceHash=hash(evidence);
  const tb=(amount:string,index=2)=>({accountIndex:index,mint,owner:wallet,uiTokenAmount:{amount}});
  const landed=(extra:Record<string,unknown>={})=>({meta:{err:null,loadedAddresses:{writable:[source],readonly:[]},preTokenBalances:[tb('1000')],postTokenBalances:[tb('0')],...extra},transaction:{message:{accountKeys:[wallet,other]}}});
  const empty=account({tokenAmount:{amount:'0'}});
  const run=(tx:unknown,src=empty,ev:unknown=evidence)=>exitReceipt({wallet,source,evidence:ev,swapSignature},deps({tx,source:src}).deps);
  const r=await run(landed());
  const vtx=VersionedTransaction.deserialize(Buffer.from(r.base64,'base64'));
  assert.equal(vtx.version,0);assert.equal(vtx.message.addressTableLookups.length,0);
  assert.deepEqual(vtx.signatures.map(s=>[...s].every(b=>b===0)),[true]);
  const tx=TransactionMessage.decompile(vtx.message);
  assert.equal(r.evidenceHash,evidenceHash);
  assert.equal(tx.payerKey.toBase58(),wallet);
  assert.equal(tx.recentBlockhash,blockhash);
  assert.equal(tx.instructions.length,2);
  const [close,memo]=tx.instructions;
  assert.equal(close.programId.toBase58(),TOKEN);
  assert.deepEqual([...close.data],[9]);
  assert.deepEqual(close.keys.map(k=>k.pubkey.toBase58()),[source,wallet,wallet]);
  assert.equal(memo.programId.toBase58(),MEMO_PROGRAM);
  assert.equal(memo.data.toString('utf8'),'last-bid:exit:v1:'+evidenceHash+':'+swapSignature);
  await assert.rejects(run(null),/not found/);
  await assert.rejects(run(landed({err:{x:1}})),/failed/);
  await assert.rejects(run({...landed(),transaction:{message:{accountKeys:[other]}}}),/signed/);
  await assert.rejects(run(landed({preTokenBalances:[tb('999')]})),/exact balance/);
  await assert.rejects(run(landed({postTokenBalances:[tb('1')]})),/exact balance/);
  await assert.rejects(run(landed({preTokenBalances:[]})),/exact balance/);
  await assert.rejects(run(landed(),account()),/still holds/);
  await assert.rejects(run(landed(),empty,{...evidence,source:other}),/evidence/);
  await assert.rejects(run(landed(),empty,{...evidence,schema:'other'}),/evidence/);
});

test('exit evidence archives to the durable store so its anchored hash can be read back',async()=>{
  const {evidence}=await exitOrder({wallet,source},deps().deps);
  const store=new Map<string,string>();
  const redis=(async (_:unknown,init:{body:string})=>{
    const [cmd,key,value]=JSON.parse(init.body);
    if(cmd==='SET'){store.set(key,value);return Response.json({result:'OK'});}
    return Response.json({result:store.get(key)??null});
  }) as unknown as typeof fetch;
  const env={LAST_BID_KV_REST_URL:'https://exit-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token'};
  const id=await archiveEvidence(evidence,'mainnet-beta',env,redis);
  assert.equal(id,hash(evidence));
  assert.deepEqual(await getEvidence(id,env,redis),evidence);
});

const market=(token:unknown,sol:unknown)=>async(url:string)=>
  url.includes('/simple/price')?{status:200,payload:sol}:url.includes('/networks/solana/tokens/')?{status:200,payload:token}:order({otherAmountThreshold:'39000'});
test('the exit order states the minimum output, every cost on both sides and whether the swap fees are complete',async()=>{
  const r=await exitOrder({wallet,source},deps({quote:order({otherAmountThreshold:'39000'})}).deps);
  assert.equal(r.evidence.quote.minOutLamports,'39000');
  assert.equal(r.evidence.quote.feesComplete,true);
  assert.equal(r.evidence.closeFeeLamports,'5000');
  assert.equal(r.evidence.burnAlternative.feeLamports,'5000');
  const partial=await exitOrder({wallet,source},deps({quote:order({prioritizationFeeLamports:undefined})}).deps);
  assert.equal(partial.evidence.quote.feesComplete,false);
  assert.equal(partial.evidence.quote.minOutLamports,null);
});

test('CoinGecko marks the same balance beside the Jupiter bid, and a missing mark never blocks the sale',async()=>{
  const fresh=()=>deps({source:account({tokenAmount:{amount:'1000',decimals:3}})}).deps;
  const token={data:{id:'solana_'+mint,type:'token',attributes:{address:mint,name:'Fixture',symbol:'FIX',price_usd:'0.25',total_reserve_in_usd:'2.0074',volume_usd:{h24:'0.0'}}}};
  const r=await exitOrder({wallet,source},{...fresh(),coingeckoHeaders:{'x-cg-pro-api-key':'fixture'},fetchJson:market(token,{solana:{usd:150,last_updated_at:Date.parse('2026-12-11T12:00:00.000Z')/1000}})});
  assert.deepEqual(
    {...r.market,url:undefined,priceUrl:undefined},
    {available:true,source:'coingecko',url:undefined,priceUrl:undefined,name:'Fixture',symbol:'FIX',
      priceUsd:'0.25',reserveUsd:'2.0074',volume24hUsd:'0.0',lastTradeAt:null,markMicros:'250000',solUsdMicros:'150000000',solUsdAt:'2026-12-11T12:00:00.000Z',bidMicros:'6000',bidPercent:'2%',bidRelation:'bid_below_mark',at:'2026-12-11T12:00:00.000Z'});
  assert.equal('market' in r.evidence,false);
  const noPrice=await exitOrder({wallet,source},{...fresh(),fetchJson:market({data:{id:'solana_'+mint,type:'token',attributes:{address:mint,price_usd:null,total_reserve_in_usd:'2'}}},{solana:{usd:150,last_updated_at:Date.parse('2026-12-11T12:00:00.000Z')/1000}})});
  assert.equal(noPrice.market.markMicros,null);
  assert.equal(noPrice.market.reserveUsd,'2');
  const down=await exitOrder({wallet,source},{...fresh(),fetchJson:market(null,null)});
  assert.equal(down.market.available,false);
  assert.equal(down.transaction,swapBytes());
  const noToken=await exitOrder({wallet,source},{...fresh(),fetchJson:market(null,{solana:{usd:150,last_updated_at:Date.parse('2026-12-11T12:00:00.000Z')/1000}})});
  assert.equal(noToken.market.available,false);
  assert.equal(noToken.market.solUsdMicros,'150000000');
  assert.equal('market' in noToken.evidence,false);
});

test('the holder bid uses only a fresh, positive CoinGecko SOL rate and an identified mint',async()=>{
  const token={data:{id:'solana_'+mint,type:'token',attributes:{address:mint,price_usd:'0.25'}}};
  const now=Date.parse('2026-12-11T12:00:00.000Z')/1000;
  let priceUrl='';
  const run=async(usd:unknown,at:unknown,observed:unknown=token)=>exitOrder({wallet,source},{...deps().deps,fetchJson:async(url)=>{
    if(url.includes('/simple/price'))priceUrl=url;
    return market(observed,{solana:{usd,last_updated_at:at}})(url);
  }});
  for(const stamp of [undefined,now-601,now+11]){
    const r=await run(150,stamp);
    assert.equal(r.market.available,true);
    assert.equal(r.market.bidMicros,null);
    assert.equal(r.market.solUsdAt,null);
  }
  assert.equal((await run(0,now)).market.bidMicros,null);
  const fresh=await run(150,now-600);
  assert.equal(fresh.market.bidMicros,'6000');
  assert.equal(fresh.market.solUsdAt,'2026-12-11T11:50:00.000Z');
  assert.equal(new URL(priceUrl).searchParams.get('include_last_updated_at'),'true');
  assert.equal((await run(150,now,{data:{...token.data,id:'solana_'+other}})).market.available,false);
  const tinyToken={data:{...token.data,attributes:{address:mint,price_usd:'0.000000002'}}};
  const tiny=await exitOrder({wallet,source},{...deps({source:account({tokenAmount:{amount:'1000',decimals:0}})}).deps,
    fetchJson:async(url)=>url.startsWith('https://api.jup.ag')?order({outAmount:'3'}):market(tinyToken,{solana:{usd:150,last_updated_at:now}})(url)});
  assert.equal(tiny.market.markMicros,'2');
  assert.equal(tiny.market.bidMicros,'0');
  assert.equal(tiny.market.bidPercent,'22%');
  assert.equal(tiny.market.bidRelation,'bid_below_mark');
});

test('a closing receipt signature reopens the whole exit without a wallet: memo, close, swap and the holder\'s SOL changes',async()=>{
  const {evidence}=await exitOrder({wallet,source},deps().deps);
  const evidenceHash=hash(evidence),closeSignature='4'.repeat(88);
  const memoText='last-bid:exit:v1:'+evidenceHash+':'+swapSignature;
  const key=(pubkey:string,signer=false)=>({pubkey,signer,writable:true,source:'transaction'});
  const closeTx=(memo=memoText,type='closeAccount',owner=wallet)=>({slot:9,blockTime:1765454400,meta:{err:null,fee:5000,preBalances:[1000000,2039280,1,1],postBalances:[3034280,0,1,1]},
    transaction:{message:{accountKeys:[key(wallet,true),key(source),key(TOKEN),key(MEMO_PROGRAM)],instructions:[
      {program:'spl-token',programId:TOKEN,parsed:{type,info:{account:source,destination:wallet,owner}}},
      {program:'spl-memo',programId:MEMO_PROGRAM,parsed:memo}]}}});
  const tb=(amount:string)=>({accountIndex:1,mint,owner:wallet,uiTokenAmount:{amount}});
  const swapTx={slot:8,blockTime:1765454390,meta:{err:null,fee:5029,preBalances:[1000000,2039280],postBalances:[1034971,2039280],preTokenBalances:[tb('1000')],postTokenBalances:[tb('0')]},
    transaction:{message:{accountKeys:[key(wallet,true),key(source)]}}};
  const reader=(close:unknown,swap:unknown=swapTx)=>({...deps().deps,rpc:async(method:string,params:unknown[])=>{
    if(method!=='getTransaction')throw Error('unexpected '+method);
    return params[0]===closeSignature?close:params[0]===swapSignature?swap:null;
  }});
  const r=await exitRecord(closeSignature,reader(closeTx()));
  assert.deepEqual(r,{kind:'jupiter-exit',cluster:'mainnet-beta',signature:closeSignature,swapSignature,wallet,source,mint,amount:'1000',evidenceHash,
    swap:{feeLamports:'5029',solChangeLamports:'34971',at:'2025-12-11T11:59:50.000Z',proceedsLamports:null,routerProgram:null,otherRefundLamports:null,otherRefundPump:false,otherDepositLamports:null},
    close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2025-12-11T12:00:00.000Z',sourceDepositLamports:'2039280'},
    netSolChangeLamports:'2069251'});
  await assert.rejects(exitRecord(closeSignature,reader(null)),/not finalized/);
  await assert.rejects(exitRecord(closeSignature,reader(closeTx('hello'))),/Last Bid exit receipt/);
  await assert.rejects(exitRecord(closeSignature,reader(closeTx(memoText,'transfer'))),/close/);
  await assert.rejects(exitRecord(closeSignature,reader(closeTx(),{...swapTx,meta:{...swapTx.meta,postTokenBalances:[tb('1')]}})),/full balance/);
  await assert.rejects(exitRecord(closeSignature,reader(closeTx(),{...swapTx,transaction:{message:{accountKeys:[key(other,true),key(source)]}}})),/wallet/);
});

test('archived quote matching requires receipt scope and proves the reviewed message separately',async()=>{
  const {verifyReceiptEvidence}=await import('../lib/server/exit.ts');
  const {evidence,evidenceHash,transaction}=await exitOrder({wallet,source},deps().deps);
  const record={kind:'jupiter-exit' as const,evidenceHash,wallet,source,mint,amount:'1000',swapSignature};
  const read=(base64:string)=>({rpc:async(method:string,params:unknown[])=>{
    assert.equal(method,'getTransaction');
    assert.equal(params[0],swapSignature);
    assert.deepEqual(params[1],{commitment:'finalized',maxSupportedTransactionVersion:0,encoding:'base64'});
    return {meta:{err:null},transaction:[base64,'base64']};
  }});
  assert.deepEqual(await verifyReceiptEvidence(record,evidence,read(transaction)),{evidence,orderMessageState:'matched'});
  assert.deepEqual(await verifyReceiptEvidence(record,evidence,read(swapBytes(other))),{evidence,orderMessageState:'different'});
  assert.deepEqual(await verifyReceiptEvidence(record,evidence,{rpc:async()=>{throw Error('History unavailable');}}),{evidence,orderMessageState:'unavailable'});
  const wrong={...evidence,source:other};
  assert.deepEqual(await verifyReceiptEvidence({...record,evidenceHash:hash(wrong)},wrong,read(transaction)),{evidence:null,orderMessageState:'unbound'});
  const historical={...evidence,quote:{venue:'jupiter'}};
  assert.deepEqual(await verifyReceiptEvidence({...record,evidenceHash:hash(historical)},historical,read(transaction)),{evidence:historical,orderMessageState:'unbound'});
});

test('only fees the holder pays count against the sale, and a positive fee with no stated payer is incomplete',async()=>{
  const r=await exitOrder({wallet,source},deps({quote:order({signatureFeePayer:wallet,prioritizationFeePayer:wallet,rentFeeLamports:2000,rentFeePayer:other})}).deps);
  assert.equal(r.networkFeeLamports,'5029');
  assert.equal(r.evidence.quote.feesComplete,true);
  assert.deepEqual(r.evidence.quote.charges,[{kind:'signature',lamports:'5000',payer:wallet},{kind:'priority',lamports:'29',payer:wallet},{kind:'rent',lamports:'2000',payer:other}]);
  const unstated=await exitOrder({wallet,source},deps({quote:order({signatureFeePayer:wallet,prioritizationFeePayer:wallet,rentFeeLamports:2000})}).deps);
  assert.equal(unstated.networkFeeLamports,'7029');
  assert.equal(unstated.evidence.quote.feesComplete,false);
  const zero=await exitOrder({wallet,source},deps({quote:order({signatureFeeLamports:0,signatureFeePayer:null,prioritizationFeeLamports:0,prioritizationFeePayer:null})}).deps);
  assert.equal(zero.evidence.quote.feesComplete,true);
  assert.equal(zero.networkFeeLamports,'0');
});

test('CoinGecko observations stay out of the anchored evidence, keep exact decimals and survive a failed SOL price',async()=>{
  const big=()=>deps({source:account({tokenAmount:{amount:'10000000000000000000',decimals:0}}),quote:order({inAmount:'10000000000000000000'})}).deps;
  const priced=(price:unknown,sol:unknown={solana:{usd:150,last_updated_at:Date.parse('2026-12-11T12:00:00.000Z')/1000}})=>async(url:string)=>
    url.includes('/simple/price')?(sol instanceof Error?Promise.reject(sol):{status:200,payload:sol}):url.includes('/networks/solana/tokens/')?{status:200,payload:{data:{id:'solana_'+mint,type:'token',attributes:{address:mint,price_usd:price,total_reserve_in_usd:null}}}}:order({inAmount:'10000000000000000000'});
  for(const [price,micros] of [['0.0000001','1000000000000000000'],['1e-7','1000000000000000000'],[1e-7,'1000000000000000000'],['0.0000000000000000009','9000000'],['9E-19','9000000']] as const){
    const r=await exitOrder({wallet,source},{...big(),fetchJson:priced(price)});
    assert.equal(r.market.markMicros,micros,String(price));
    assert.equal('market' in r.evidence,false);
    assert.equal(r.evidenceHash,hash(r.evidence));
  }
  const noSol=await exitOrder({wallet,source},{...big(),fetchJson:priced('0.25',Error('down'))});
  assert.equal(noSol.market.available,true);
  assert.equal(noSol.market.markMicros,'2500000000000000000000000');
  assert.equal(noSol.market.bidMicros,null);
  assert.equal(noSol.market.reserveUsd,null);
});

test('the quote time is taken when Jupiter answers, and a slow market read is dropped instead of delaying the sale',async()=>{
  let tick=0;
  const slow=async(url:string)=>url.startsWith('https://api.jup.ag')?order():new Promise<never>(()=>{});
  const started=Date.now();
  const r=await exitOrder({wallet,source},{...deps().deps,now:()=>'t'+(++tick),fetchJson:slow});
  assert.ok(Date.now()-started<6000);
  assert.equal(r.evidence.quote.at,'t1');
  assert.equal(r.market.available,false);
});

test('receipt lookup outcomes are typed: pending, another receipt kind and provider outages stay distinct',async()=>{
  const {ExitLookupError}=await import('../lib/server/exit.ts');
  const sigX='4'.repeat(88);
  const reader=(fn:()=>unknown)=>({...deps().deps,rpc:async()=>fn()});
  await assert.rejects(exitRecord(sigX,reader(()=>null)),(e:unknown)=>e instanceof ExitLookupError&&e.code==='pending');
  const plain={meta:{err:null,preBalances:[1],postBalances:[1]},transaction:{message:{accountKeys:[],instructions:[]}}};
  await assert.rejects(exitRecord(sigX,reader(()=>plain)),(e:unknown)=>e instanceof ExitLookupError&&e.code==='other');
  await assert.rejects(exitRecord(sigX,reader(()=>{throw Error('Solana RPC unavailable.');})),(e:unknown)=>!(e instanceof ExitLookupError));
});

const tokenAccount=(amount:bigint)=>{const b=Buffer.alloc(165);b.writeBigUInt64LE(amount,64);return {lamports:2039280,owner:TOKEN,data:[b.toString('base64'),'base64']};};
const simulated=(extra:Record<string,unknown>={})=>({context:{slot:1},value:{err:null,logs:['Program log: ok'],fee:5000,preBalances:[1000000,0,0,1,1],postBalances:[1035000,0,0,1,1],innerInstructions:[],accounts:[tokenAccount(0n)],unitsConsumed:91000,...extra}});
function previewDeps({quote=order({transaction:swapBytes()}),sim=simulated() as unknown}={}){
  const calls:{method:string;params:unknown[]}[]=[];
  return {calls,deps:{...deps().deps,
    rpc:async(method:string,params:unknown[])=>{
      calls.push({method,params});
      if(method==='getAccountInfo')return account();
      if(method==='simulateTransaction'){if(sim instanceof Error)throw sim;return sim;}
      throw Error('unexpected '+method);
    },
    fetchJson:async(url:string)=>url.startsWith('https://api.jup.ag')?quote:{status:503,payload:null},
  }};
}

test('a wallet-free preview simulates the holder\'s exact quote over read-only RPC and returns no transaction bytes',async()=>{
  const {exitPreview}=await import('../lib/server/exit.ts');
  const tx=swapBytes(),{deps:d,calls}=previewDeps({quote:order({transaction:tx,otherAmountThreshold:'39000'})});
  const r=await exitPreview({wallet,source},d);
  assert.deepEqual(Object.keys(r).sort(),['market','simulation','terms']);
  assert.equal(JSON.stringify(r).includes(tx),false);
  assert.equal(r.terms.quote.outLamports,'40000');
  assert.equal(r.terms.quote.minOutLamports,'39000');
  assert.equal(r.terms.quote.networkFeeLamports,'5029');
  assert.equal(r.market.available,false);
  assert.deepEqual(r.simulation,{status:'passed',solChangeLamports:'35000',feeLamports:'5000',sourceAfter:'0',unitsConsumed:91000,at:'2026-12-11T12:00:00.000Z'});
  const sim=calls.find(c=>c.method==='simulateTransaction')!;
  assert.equal(sim.params[0],tx);
  assert.deepEqual(sim.params[1],{encoding:'base64',sigVerify:false,replaceRecentBlockhash:true,commitment:'confirmed',innerInstructions:true,accounts:{encoding:'base64',addresses:[source]}});
  assert.deepEqual(calls.map(c=>c.method),['getAccountInfo','simulateTransaction']);
});

test('the preview reports a failed simulation with its reason, and an account left holding tokens as a failure',async()=>{
  const {exitPreview}=await import('../lib/server/exit.ts');
  const failed=await exitPreview({wallet,source},previewDeps({sim:simulated({err:{InstructionError:[3,{Custom:6001}]},logs:['a','b','Program log: slippage exceeded','Program failed'],accounts:null})}).deps);
  assert.equal(failed.simulation.status,'failed');
  assert.match(failed.simulation.reason!,/Custom.*6001/);
  assert.deepEqual(failed.simulation.logs,['b','Program log: slippage exceeded','Program failed']);
  const partial=await exitPreview({wallet,source},previewDeps({sim:simulated({accounts:[tokenAccount(7n)]})}).deps);
  assert.equal(partial.simulation.status,'failed');
  assert.match(partial.simulation.reason!,/did not empty/);
});

test('the preview keeps the comparison when the simulation is unavailable or Jupiter returns no transaction for this wallet',async()=>{
  const {exitPreview}=await import('../lib/server/exit.ts');
  const down=await exitPreview({wallet,source},previewDeps({sim:Error('Solana RPC unavailable.')}).deps);
  assert.deepEqual(down.simulation,{status:'unavailable',reason:'Solana RPC unavailable.',at:'2026-12-11T12:00:00.000Z'});
  assert.equal(down.terms.quote.outLamports,'40000');
  const {deps:noTx,calls}=previewDeps({quote:order({transaction:'',errorMessage:'Insufficient funds'})});
  const unfunded=await exitPreview({wallet,source},noTx);
  assert.equal(unfunded.simulation.status,'unavailable');
  assert.match(unfunded.simulation.reason!,/Insufficient funds/);
  assert.equal(calls.some(c=>c.method==='simulateTransaction'),false);
  const odd=await exitPreview({wallet,source},previewDeps({sim:{context:{slot:1},value:{err:null,accounts:[tokenAccount(0n)]}}}).deps);
  assert.deepEqual(odd.simulation,{status:'passed',solChangeLamports:null,feeLamports:null,sourceAfter:'0',unitsConsumed:null,at:'2026-12-11T12:00:00.000Z'});
});

test('a simulation that cannot show the token account afterwards is unavailable, never a pass',async()=>{
  const {exitPreview}=await import('../lib/server/exit.ts');
  for(const accounts of [undefined,[],[{lamports:1,owner:TOKEN,data:['','base64']}]]){
    const r=await exitPreview({wallet,source},previewDeps({sim:simulated({accounts})}).deps);
    assert.equal(r.simulation.status,'unavailable');
    assert.match(r.simulation.reason!,/could not confirm the token account empties/);
  }
  const closed=await exitPreview({wallet,source},previewDeps({sim:simulated({accounts:[null]})}).deps);
  assert.equal(closed.simulation.status,'passed');
});

test('a valid SOL route can be previewed and ordered without CoinGecko conversion',async()=>{
  const {exitPreview}=await import('../lib/server/exit.ts');
  const tx=swapBytes(),d=previewDeps({quote:order({transaction:tx})}).deps;
  const preview=await exitPreview({wallet,source},d),r=await exitOrder({wallet,source},d);
  assert.equal(preview.market.available,false);
  assert.equal(r.market.available,false);
  assert.equal(preview.terms.quote.outLamports,'40000');
  const {messageHash,...orderQuote}=r.evidence.quote;
  assert.match(messageHash,/^[a-f0-9]{64}$/);
  assert.deepEqual({...r.evidence,quote:orderQuote},preview.terms);
  assert.deepEqual(r.simulation,preview.simulation);
  assert.equal(r.transaction,tx);
  assert.equal(r.simulation.status,'passed');
  assert.equal(r.simulation.solChangeLamports,'35000');
  assert.equal(JSON.stringify(r.evidence).includes('35000'),false);
});

test('the preview refuses with no route, a transaction someone else pays, or an account the wallet does not hold, and never simulates then',async()=>{
  const {exitPreview}=await import('../lib/server/exit.ts');
  const {deps:none,calls}=previewDeps({quote:{status:400,payload:{errorCode:'NO_ROUTES_FOUND'}}});
  const {ExitNoRouteError}=await import('../lib/server/exit.ts');
  await assert.rejects(exitPreview({wallet,source},none),(e:unknown)=>e instanceof ExitNoRouteError);
  assert.equal(calls.some(c=>c.method==='simulateTransaction'),false);
  const {deps:paid,calls:paidCalls}=previewDeps({quote:order({transaction:swapBytes(other)})});
  await assert.rejects(exitPreview({wallet,source},paid),/paid and signed only by this wallet/);
  assert.equal(paidCalls.some(c=>c.method==='simulateTransaction'),false);
  await assert.rejects(exitPreview({wallet,source},{...previewDeps().deps,rpc:async()=>account({owner:other})}),/not held by this wallet/);
});

test('a swap-closed source keeps its raw simulated wallet change',async()=>{
  const r=await exitOrder({wallet,source},previewDeps({sim:simulated({accounts:[null],postBalances:[3074280,0]})}).deps);
  assert.equal(r.simulation.status,'passed');assert.equal(r.simulation.sourceClosed,true);
  assert.equal(r.simulation.solChangeLamports,'2074280');
});

test('swap-closed and emptied sources complete order, receipt and record',async()=>{
  const key=(pubkey:string,signer=false)=>({pubkey,signer,writable:true,source:'transaction'});
  for(const closed of [false,true])for(const destination of closed?[wallet,other]:[wallet]){
    const {evidence}=await exitOrder({wallet,source},previewDeps({sim:simulated({accounts:closed?[null]:[tokenAccount(0n)]})}).deps);
    const tb={accountIndex:1,mint,owner:wallet,programId:TOKEN,uiTokenAmount:{amount:'1000'}};
    const shut={program:'spl-token',programId:TOKEN,parsed:{type:'closeAccount',info:{account:source,destination,owner:wallet}}};
    const swap={slot:8,meta:{err:null,fee:5029,preBalances:[1000000,2039280],postBalances:[closed&&destination===wallet?3074251:1034971,closed?0:2039280],preTokenBalances:[tb],postTokenBalances:closed?[]:[{...tb,uiTokenAmount:{amount:'0'}}],innerInstructions:closed?[{index:0,instructions:[shut]}]:[]},transaction:{message:{accountKeys:[key(wallet,true),key(source)],instructions:[]}}};
    const build=(sale:unknown=swap,current:unknown=closed?{context:{slot:8},value:null}:account({tokenAmount:{amount:'0'}}))=>({...deps().deps,rpc:async(method:string,params:unknown[])=>{
      if(method==='getTransaction')return sale;
      if(method==='getAccountInfo'){if(closed&&'minContextSlot' in (params[1] as object))assert.equal((params[1] as {minContextSlot:number}).minContextSlot,8);return current;}
      if(method==='getLatestBlockhash')return {value:{blockhash,lastValidBlockHeight:500}};
      throw Error('unexpected '+method);
    }});
    const r=await exitReceipt({wallet,source,evidence,swapSignature},build());
    const tx=TransactionMessage.decompile(VersionedTransaction.deserialize(Buffer.from(r.base64,'base64')).message);
    assert.equal(tx.instructions.length,closed?1:2);
    const memo=tx.instructions.at(-1)!.data.toString();
    assert.equal(memo,'last-bid:exit:'+ (closed?'v2:':'v1:')+hash(evidence)+':'+swapSignature+(closed?':'+source:''));
    const signature='4'.repeat(88);
    const receipt={slot:9,meta:{err:null,fee:5000,preBalances:[destination===wallet?3074251:1034971,2039280],postBalances:[closed?(destination===wallet?3069251:1029971):5108531,closed?2039280:0]},transaction:{message:{accountKeys:[key(wallet,true),key(source)],instructions:[...(closed?[]:[{...shut,parsed:{...shut.parsed,info:{...shut.parsed.info,destination:wallet}}}]),{programId:MEMO_PROGRAM,parsed:memo}]}}};
    const reader=(sale:unknown=swap,record:unknown=receipt)=>({...deps().deps,rpc:async(method:string,params:unknown[])=>{assert.equal(method,'getTransaction');return params[0]===signature?record:sale;}});
    const record=await exitRecord(signature,reader());
    // A wallet may add ComputeBudget and Lighthouse instructions; the receipt is still the same receipt.
    const overhead=[{programId:'ComputeBudget111111111111111111111111111111',accounts:[],data:'3GJGL3Vr'},{programId:'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95',accounts:[wallet],data:'3'}];
    const adjusted={...receipt,transaction:{message:{...receipt.transaction.message,instructions:[overhead[0],...receipt.transaction.message.instructions,overhead[1]]}}};
    assert.deepEqual(await exitRecord(signature,reader(swap,adjusted)),record);
    const smuggled={...receipt,transaction:{message:{...receipt.transaction.message,instructions:[...receipt.transaction.message.instructions,{programId:SystemProgram.programId.toBase58(),parsed:{type:'transfer'}}]}}};
    if(closed)await assert.rejects(exitRecord(signature,reader(swap,smuggled)),/close format/);
    assert.equal(record.source,source);assert.equal(record.amount,'1000');assert.equal(record.netSolChangeLamports,destination===wallet?'2069251':'29971');
    if(closed){
      assert.equal(r.closeStatus,'closed-by-swap');assert.equal(r.closeDestination,destination);
      assert.equal(record.closeStatus,'closed-by-swap');assert.equal(record.closeDestination,destination);
      for(const meta of [{...swap.meta,postBalances:[3074251,1]},{...swap.meta,preBalances:[1000000,0]},{...swap.meta,postTokenBalances:null},{...swap.meta,innerInstructions:[]},{...swap.meta,innerInstructions:[{index:0,instructions:[shut,shut]}]},{...swap.meta,preTokenBalances:[{...tb,owner:other}]}]){
        const bad={...swap,meta};
        await assert.rejects(exitReceipt({wallet,source,evidence,swapSignature},build(bad)),/close|balance|held/);
        await assert.rejects(exitRecord(signature,reader(bad)),/close|balance|held/);
      }
      assert.equal((await exitReceipt({wallet,source,evidence,swapSignature},build(swap,account()))).closeStatus,'closed-by-swap');
      const unsigned={...swap,transaction:{message:{...swap.transaction.message,accountKeys:[key(wallet),key(source)]}}};
      await assert.rejects(exitReceipt({wallet,source,evidence,swapSignature},build(unsigned)),/signed/);
      await assert.rejects(exitRecord(signature,reader(unsigned)),/signed/);
      const top={...swap,meta:{...swap.meta,innerInstructions:[]},transaction:{message:{...swap.transaction.message,instructions:[shut]}}};
      assert.equal((await exitReceipt({wallet,source,evidence,swapSignature},build(top))).closeStatus,'closed-by-swap');
      assert.equal((await exitRecord(signature,reader(top))).closeStatus,'closed-by-swap');
      const badMemo={...receipt,transaction:{message:{...receipt.transaction.message,instructions:[{programId:MEMO_PROGRAM,parsed:memo.replace(':'+source,':'+other)}]}}};
      await assert.rejects(exitRecord(signature,reader(swap,badMemo)),/close|balance|held/);
    }
  }
});


// Accounts other than the holder's and the source. Each scenario is a real v0 transaction whose
// accounts, balances and instructions (top-level and inner) are described by address.
const {Keypair,AddressLookupTableAccount}=await import('@solana/web3.js');
const {exitPreview}=await import('../lib/server/exit.ts');
const {PUMP}=await import('../../src/pump-acquisition.ts');
const SYS=SystemProgram.programId.toBase58(),TOKEN22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const extra=()=>Keypair.generate().publicKey.toBase58();
const B58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58(b:Buffer){let n=BigInt('0x0'+b.toString('hex')),s='';while(n>0n){s=B58[Number(n%58n)]+s;n/=58n;}return '1'.repeat(b.findIndex(x=>x!==0)<0?b.length:b.findIndex(x=>x!==0))+s;}
type Ixd={program:string;accounts:string[];data:Buffer};
const u64=(n:number|bigint)=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b;};
const u32=(n:number)=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const sysTransfer=(from:string,to:string,n:number):Ixd=>({program:SYS,accounts:[from,to],data:Buffer.concat([u32(2),u64(n)])});
const sysCreate=(from:string,to:string,n:number):Ixd=>({program:SYS,accounts:[from,to],data:Buffer.concat([u32(0),u64(n),u64(165),Buffer.alloc(32)])});
const tokenInit=(account:string,mintAddress:string,owner:string):Ixd=>({program:TOKEN,accounts:[account,mintAddress],data:Buffer.concat([Buffer.from([18]),new PublicKey(owner).toBuffer()])});
const tokenClose=(account:string,destination:string,owner:string):Ixd=>({program:TOKEN,accounts:[account,destination,owner],data:Buffer.from([9])});
const pumpAccumulator=PublicKey.findProgramAddressSync([Buffer.from('user_volume_accumulator'),new PublicKey(wallet).toBuffer()],new PublicKey(PUMP))[0].toBase58();
const pumpClose=(user:string,accumulator:string):Ixd=>({program:PUMP,accounts:[user,accumulator],data:Buffer.from([249,69,164,218,150,103,84,138])});
type Scenario={accounts:string[];balances?:Record<string,[number,number]>;inner?:Ixd[];top?:Ixd[];walletListed?:boolean;omitSource?:boolean;
  innerRaw?:unknown;lookup?:{key:string;addresses:string[];tableOwner?:string;read?:unknown;fail?:boolean;lookupWritable?:number[]};preLength?:number;slot?:number};
// The program account and any address used by an instruction are added as keys so inner indexes resolve.
async function run(s:Scenario,sim:Record<string,unknown>={}){
  const keyMeta=(a:string,isWritable=true)=>({pubkey:new PublicKey(a),isSigner:false,isWritable});
  const used=[...new Set([...(s.inner??[]),...(s.top??[])].flatMap(x=>x.accounts))].filter(a=>a!==wallet);
  const programs=[...new Set([...(s.inner??[]),...(s.top??[])].map(x=>x.program))];
  const lookupAddresses=s.lookup?.addresses??[];
  const moved=[...s.accounts,...used].filter((a,i,l)=>l.indexOf(a)===i&&!lookupAddresses.includes(a));
  const main=new TransactionInstruction({programId:new PublicKey(other),keys:[...(s.omitSource?[]:[keyMeta(source)]),...(s.walletListed?[{pubkey:new PublicKey(wallet),isSigner:true,isWritable:true}]:[]),
    ...moved.map(a=>keyMeta(a)),...programs.map(p=>keyMeta(p,false)),...lookupAddresses.map(a=>keyMeta(a))],data:Buffer.alloc(0)});
  const table=s.lookup?new AddressLookupTableAccount({key:new PublicKey(s.lookup.key),state:{deactivationSlot:2n**64n-1n,lastExtendedSlot:0,lastExtendedSlotStartIndex:0,authority:undefined,addresses:lookupAddresses.map(a=>new PublicKey(a))}}):null;
  const tx=new VersionedTransaction(new TransactionMessage({payerKey:new PublicKey(wallet),recentBlockhash:blockhash,instructions:[main]}).compileToV0Message(table?[table]:[]));
  const keys=[...tx.message.staticAccountKeys.map(k=>k.toBase58()),...(table?lookupAddresses:[])];
  const at=(a:string)=>keys.indexOf(a);
  const compiled=(x:Ixd)=>({programIdIndex:at(x.program),accounts:x.accounts.map(at),data:b58(x.data)});
  const bal=(a:string,i:number)=>s.balances?.[a]?.[i]??1;
  const pre=keys.map(a=>bal(a,0)),post=keys.map(a=>bal(a,1));
  const {deps:d,calls}=previewDeps({quote:order({transaction:Buffer.from(tx.serialize()).toString('base64')}),
    sim:simulated({preBalances:s.preLength?pre.slice(0,s.preLength):pre,postBalances:s.preLength?post.slice(0,s.preLength):post,accounts:[null],innerInstructions:s.innerRaw!==undefined?s.innerRaw:[{index:0,instructions:(s.inner??[]).map(compiled)}],...sim})});
  const base=d.rpc;
  d.rpc=async(method:string,params:unknown[])=>{
    if(method==='getMultipleAccounts'){
      calls.push({method,params});
      if(s.lookup?.fail)throw Error('Solana RPC unavailable.');
      if(s.lookup?.read!==undefined)return s.lookup.read;
      const data=Buffer.concat([Buffer.alloc(56),...lookupAddresses.map(a=>new PublicKey(a).toBuffer())]);
      return {value:[{owner:s.lookup?.tableOwner??'AddressLookupTab1e1111111111111111111111111',data:[data.toString('base64'),'base64'],lamports:1}]};
    }
    const r:any=await base(method,params);
    if(method==='simulateTransaction'&&s.slot)r.context={slot:s.slot};
    return r;
  };
  return {sim:(await exitPreview({wallet,source},d)).simulation as Record<string,unknown>,calls,keys};
}
const baseBalances={[wallet]:[1000000,2802662] as [number,number],[source]:[2039280,0] as [number,number]};

test('equal refunds from different accounts, pump operation changes and simulated fees require approval',async()=>{
  const {approvalChanges,snapshot}=await import('../ui/journey.ts');
  const terms={accountDepositLamports:'2039280',quote:{outLamports:'40000',minOutLamports:null,networkFeeLamports:'5000',feesComplete:true},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}};
  const prior={status:'passed' as const,otherAccountsRefundLamports:'1350000',otherAccountsRefundPump:true,feeLamports:'5000'};
  const before=snapshot(terms,prior);
  for(const [changed,label] of [[{otherAccountsRefundPump:false},/pump\.fun/],[{feeLamports:'5001'},/fee/i],[{accountsUnresolved:true},/unresolved/i]] as const){
    const result=approvalChanges(before,before,prior,{...prior,...changed});
    assert.equal(result.material,true);
    assert.match(JSON.stringify(result.changes),label);
  }
  const refund=async(a:string)=>(await run({accounts:[a],balances:{...baseBalances,[a]:[1350000,0]},inner:[tokenClose(a,wallet,wallet)]})).sim;
  const a=extra(),b=extra();
  const left={...prior,...await refund(a)},right={...prior,...await refund(b)};
  assert.equal(approvalChanges(before,before,left,left).material,false);
  const result=approvalChanges(before,before,left,right);
  assert.equal(result.material,true);
  assert.match(result.changes[0].before,new RegExp(a));
  assert.match(result.changes[0].after,new RegExp(b));
});

test('simulation proves a unique source refund recipient before review and detects recipient changes',async()=>{
  const {approvalChanges,explainSides,snapshot}=await import('../ui/journey.ts');
  const terms={wallet,accountDepositLamports:'2039280',quote:{outLamports:'40000',minOutLamports:null,networkFeeLamports:'5000',feesComplete:true},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}};
  const close=async(inner:Ixd[])=>({status:'passed' as const,...(await run({accounts:[other],balances:baseBalances,inner})).sim});
  const mine=tokenClose(source,wallet,wallet),theirs=tokenClose(source,other,wallet);
  const holder=await close([mine]),diverted=await close([theirs]);
  assert.equal(Reflect.get(holder,'closeDestination'),wallet);
  assert.equal(Reflect.get(diverted,'closeDestination'),other);
  assert.match(explainSides(terms,holder).depositNote,/your wallet/);
  assert.match(explainSides(terms,diverted).depositNote,/another wallet/);
  const before=snapshot(terms,holder);
  const changed=approvalChanges(before,before,holder,diverted);
  assert.equal(changed.material,true);
  assert.match(changed.changes[0].after,new RegExp(other));
  for(const uncertain of [await close([]),await close([mine,theirs]),{status:'unavailable' as const}]){
    assert.match(explainSides(terms,uncertain).depositNote,/destination is unverified/);
    assert.equal(approvalChanges(before,before,holder,uncertain).material,true);
  }
});

test('a refund from an unrelated account that closes to the holder is reported apart and not counted as sale value',async()=>{
  const a=extra();
  const {sim:s}=await run({accounts:[a],balances:{...baseBalances,[a]:[1350000,0]},inner:[tokenClose(a,wallet,wallet)]});
  assert.equal(s.status,'passed');
  assert.equal(s.solChangeLamports,'1802662');
  assert.equal(s.sourceClosed,true);
  assert.equal(s.otherAccountsRefundLamports,'1350000');
  assert.equal(s.otherAccountsDepositLamports,'0');
  assert.equal(s.saleSolChangeLamports,'452662');
  assert.equal('otherAccountsRefundPump' in s,false);
  assert.equal('accountsUnresolved' in s,false);
});

test('a closed account whose lamports went to someone else is not subtracted from the sale',async()=>{
  const a=extra(),b=extra();
  const {sim:s}=await run({accounts:[a,b],balances:{...baseBalances,[a]:[1350000,0],[b]:[10,1350010]},inner:[tokenClose(a,b,wallet)]});
  assert.equal(s.solChangeLamports,'1802662');
  for(const k of ['saleSolChangeLamports','otherAccountsRefundLamports','otherAccountsDepositLamports'])assert.equal(k in s,false,k);
  // A program that closes an account without naming the holder, with the lamports landing elsewhere.
  const c=extra(),d=extra(),prog=extra();
  const {sim:p}=await run({accounts:[c,d],balances:{...baseBalances,[c]:[1350000,0],[d]:[10,1350010]},inner:[{program:prog,accounts:[c,d],data:Buffer.from([1])}]});
  assert.equal('otherAccountsRefundLamports' in p,false);
  // The same close naming the holder, with no other account receiving that amount, is the holder's.
  const {sim:q}=await run({accounts:[c],balances:{...baseBalances,[c]:[1350000,0]},inner:[{program:prog,accounts:[wallet,c],data:Buffer.from([1])}]});
  assert.equal(q.otherAccountsRefundLamports,'1350000');
  assert.equal('otherAccountsRefundPump' in q,false);
});

test('only pump.fun\'s own accumulator close is labelled as pump.fun\'s',async()=>{
  const {sim:s}=await run({accounts:[pumpAccumulator],balances:{...baseBalances,[pumpAccumulator]:[1350000,0]},inner:[pumpClose(wallet,pumpAccumulator)]});
  assert.equal(s.otherAccountsRefundLamports,'1350000');
  assert.equal(s.otherAccountsRefundPump,true);
  const other2=extra();
  const {sim:t}=await run({accounts:[other2],balances:{...baseBalances,[other2]:[1350000,0]},inner:[pumpClose(wallet,other2)]});
  assert.equal(t.otherAccountsRefundLamports,'1350000');
  assert.equal('otherAccountsRefundPump' in t,false);
});

test('a created account counts as a deposit only when the holder paid for it and can close it',async()=>{
  const owned=extra(),m=extra();
  // The holder's own token account, funded by the holder: credited, capped at what the holder paid.
  const ok=await run({accounts:[owned],balances:{...baseBalances,[owned]:[0,2090000]},inner:[sysCreate(wallet,owned,2039280),tokenInit(owned,m,wallet)]});
  assert.equal(ok.sim.otherAccountsDepositLamports,'2039280');
  assert.equal(ok.sim.saleSolChangeLamports,String(1802662+2039280));
  // pump.fun's volume accumulator for this wallet, funded by the holder.
  const pump=await run({accounts:[pumpAccumulator],balances:{...baseBalances,[pumpAccumulator]:[0,1350000]},inner:[sysTransfer(wallet,pumpAccumulator,1350000)]});
  assert.equal(pump.sim.otherAccountsDepositLamports,'1350000');
  // Funded by a pool or another party: the holder paid nothing, so nothing is credited.
  const third=extra(),pool=extra();
  const t=await run({accounts:[third,pool],balances:{...baseBalances,[third]:[0,2039280],[pool]:[5,5]},inner:[sysCreate(pool,third,2039280),tokenInit(third,m,wallet)]});
  assert.equal('otherAccountsDepositLamports' in t.sim,false);
  assert.equal('saleSolChangeLamports' in t.sim,false);
  // Funded by the holder but not closable by the holder: a fee recipient, a token account owned by
  // someone else, or a wrapped-SOL account. Each stays a cost.
  const fee=extra(),theirs=extra(),wrapped=extra();
  for(const [label,ixs,a] of [['plain account',[sysTransfer(wallet,fee,2039280)],fee],
    ['someone else\'s token account',[sysCreate(wallet,theirs,2039280),tokenInit(theirs,m,other)],theirs],
    ['wrapped SOL',[sysCreate(wallet,wrapped,2039280),tokenInit(wrapped,SOL,wallet)],wrapped]] as const){
    const r=await run({accounts:[a],balances:{...baseBalances,[a]:[0,2039280]},inner:[...ixs]});
    assert.equal('otherAccountsDepositLamports' in r.sim,false,label);
    assert.equal('saleSolChangeLamports' in r.sim,false,label);
  }
  // A token account whose authority was changed is no longer the holder's to close.
  const moved=extra();
  const swapped=await run({accounts:[moved],balances:{...baseBalances,[moved]:[0,2039280]},inner:[sysCreate(wallet,moved,2039280),tokenInit(moved,m,wallet),
    {program:TOKEN,accounts:[moved,wallet],data:Buffer.from([6,3,1,...Buffer.alloc(32,7)])}]});
  assert.equal('otherAccountsDepositLamports' in swapped.sim,false);
});

test('an account made and closed inside the swap, and pools that only change balance, have no effect',async()=>{
  const a=extra(),b=extra();
  const {sim:s}=await run({accounts:[a,b],balances:{[wallet]:[1000000,1035000],[source]:[2039280,0],[a]:[0,0],[b]:[5000000,5300000]},inner:[]});
  assert.equal(s.solChangeLamports,'35000');
  for(const k of ['saleSolChangeLamports','otherAccountsRefundLamports','accountsUnresolved'])assert.equal(k in s,false,k);
});

test('accounts that cannot be resolved leave the simulation without a sale figure',async()=>{
  const a=extra(),bal={...baseBalances,[a]:[1350000,0]};
  const cases:[string,Scenario,RegExp][]=[
    ['lookup table fetch fails',{accounts:[],lookup:{key:extra(),addresses:[a],fail:true},balances:bal},/lookup table could not be read/],
    ['lookup table owned by another program',{accounts:[],lookup:{key:extra(),addresses:[a],tableOwner:extra()},balances:bal},/lookup table was not valid/],
    ['lookup table missing',{accounts:[],lookup:{key:extra(),addresses:[a],read:{value:[null]}},balances:bal},/lookup table was not valid/],
    ['lookup table too short',{accounts:[],lookup:{key:extra(),addresses:[a],read:{value:[{owner:'AddressLookupTab1e1111111111111111111111111',data:[Buffer.alloc(60).toString('base64'),'base64']}]}},balances:bal},/out of range/],
    ['account count differs from the balance arrays',{accounts:[a],balances:bal,preLength:3},/did not match/],
    ['token account not among the accounts',{accounts:[a],balances:bal,omitSource:true},/not found among/],
  ];
  for(const [label,scenario,reason] of cases){
    const {sim:s}=await run(scenario);
    assert.equal(s.status,'passed',label);
    assert.equal(s.solChangeLamports,'1802662',label);
    assert.equal(s.accountsUnresolved,true,label);
    assert.match(String(s.accountsReason),reason,label);
    for(const k of ['saleSolChangeLamports','otherAccountsRefundLamports','otherAccountsDepositLamports'])assert.equal(k in s,false,label+' '+k);
  }
  // No inner instructions reported while an account closed: it cannot be attributed.
  const {sim:blind}=await run({accounts:[a],balances:bal},{innerInstructions:null});
  assert.equal(blind.accountsUnresolved,true);
});

test('a resolved lookup table is read at or after the simulation slot, and its addresses are used in order',async()=>{
  const a=extra();
  const {sim:s,calls}=await run({accounts:[],lookup:{key:extra(),addresses:[a]},balances:{...baseBalances,[a]:[1350000,0]},slot:4242,inner:[tokenClose(a,wallet,wallet)]});
  assert.equal(s.otherAccountsRefundLamports,'1350000');
  assert.equal('accountsUnresolved' in s,false);
  const read=calls.find(c=>c.method==='getMultipleAccounts')!;
  assert.deepEqual(read.params[1],{encoding:'base64',commitment:'confirmed',minContextSlot:4242});
});

test('a sale that cannot be attributed is never shown as a win from the raw wallet change',async()=>{
  const {shownVerdict,simulatedAdvantage,exitAnswer,previewGaps}=await import('../ui/model.ts');
  // Like The Bull Toad: a quote of 2,758 lamports against a raw wallet change of +1,200,299.
  const terms={accountDepositLamports:'2039280',quote:{outLamports:'2758',minOutLamports:null,networkFeeLamports:'5000',feesComplete:true},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}};
  const raw={status:'passed' as const,solChangeLamports:'1200299'};
  assert.equal(shownVerdict(terms,raw),'sell');
  const unresolved={...raw,accountsUnresolved:true,accountsReason:'An address lookup table could not be read.'};
  assert.equal(simulatedAdvantage(terms,unresolved),null);
  assert.equal(shownVerdict(terms,unresolved),'unknown');
  assert.equal(shownVerdict({...terms,quote:{...terms.quote,outLamports:'9000000'}},unresolved),'unknown');
  assert.match(exitAnswer(terms,unresolved).certainty,/could not be attributed.*lookup table/);
  assert.ok(previewGaps(terms,{available:false,reason:'x'},unresolved).some(g=>/could not be attributed/.test(g)));
});

test('a simulated win that loses at the slippage floor depends on the fill even when the source stays open',async()=>{
  const {shownVerdict,minimumAdvantage}=await import('../ui/model.ts');
  const terms={accountDepositLamports:'2039280',quote:{outLamports:'100000',minOutLamports:'50000',networkFeeLamports:'5000',feesComplete:true},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}};
  // The quote says +100,000 ahead and +50,000 at the floor. The simulation shows only +20,000.
  const s={status:'passed' as const,solChangeLamports:'20000'};
  assert.equal(minimumAdvantage(terms,s),50000n-80000n);
  assert.equal(shownVerdict(terms,s),'depends');
  assert.equal(shownVerdict(terms,{status:'passed',solChangeLamports:'200000'}),'sell');
});

test('an exit order is refused when the quoted transaction is not paid and signed only by the wallet',async()=>{
  await assert.rejects(exitOrder({wallet,source},deps({quote:order({transaction:swapBytes(other)})}).deps),/paid and signed only by this wallet/);
  await assert.rejects(exitOrder({wallet,source},deps({quote:order({transaction:'AQID'})}).deps),/paid and signed only by this wallet/);
  const twoSigners=Buffer.from(new VersionedTransaction(new TransactionMessage({payerKey:new PublicKey(wallet),recentBlockhash:blockhash,
    instructions:[new TransactionInstruction({programId:new PublicKey(other),keys:[{pubkey:new PublicKey(source),isSigner:true,isWritable:true}],data:Buffer.alloc(0)})]}).compileToV0Message()).serialize()).toString('base64');
  await assert.rejects(exitOrder({wallet,source},deps({quote:order({transaction:twoSigners})}).deps),/paid and signed only by this wallet/);
});
test('the RPC\'s own inner-instruction forms (parsed System and token, partially decoded program) are read the same way',async()=>{
  const closed=extra(),made=extra(),m=extra(),pool=extra();
  const parsed=(program:string,programId:string,type:string,info:Record<string,unknown>)=>({parsed:{type,info},program,programId,stackHeight:2});
  const {sim:s}=await run({accounts:[closed,made,pool,pumpAccumulator],balances:{...baseBalances,[closed]:[682375,0],[made]:[0,2039280],[pool]:[5,5],[pumpAccumulator]:[1346200,0]},
    innerRaw:[{index:0,instructions:[
      parsed('spl-token',TOKEN,'closeAccount',{account:closed,destination:wallet,owner:wallet}),
      parsed('system',SYS,'createAccount',{lamports:2039280,newAccount:made,owner:TOKEN,source:wallet,space:165}),
      parsed('spl-token',TOKEN,'initializeAccount3',{account:made,mint:m,owner:wallet}),
      {accounts:[wallet,pumpAccumulator,pool,PUMP],data:b58(Buffer.from([249,69,164,218,150,103,84,138])),programId:PUMP,stackHeight:2},
    ]}]});
  assert.equal(s.accountsUnresolved,undefined);
  assert.equal(s.otherAccountsRefundLamports,String(682375+1346200));
  assert.equal(s.otherAccountsDepositLamports,'2039280');
  assert.equal('otherAccountsRefundPump' in s,false);
  // A shape it cannot read leaves the sale without a figure.
  const {sim:odd}=await run({accounts:[closed],balances:{...baseBalances,[closed]:[682375,0]},innerRaw:[{index:0,instructions:[{unknown:true}]}]});
  assert.equal(odd.accountsUnresolved,true);
});

test('unavailable relay programs remain visible in read-only previews but never reach wallet review',async()=>{
  const {exitPreview}=await import('../lib/server/exit.ts');
  const transaction=swapBytes();
  assert.equal((await exitOrder({wallet,source},previewDeps().deps)).transaction,transaction);
  const quote=order({transaction:swapBytes(wallet,other)});
  const {deps:d,calls}=previewDeps({quote});
  const preview=await exitPreview({wallet,source},d);
  assert.equal('transaction' in preview,false);
  assert.equal(calls.some(c=>c.method==='simulateTransaction'),true);
  await assert.rejects(exitOrder({wallet,source},d),/unsupported program/);
});

test('burnOrder builds a single burn+close+memo transaction and allowedBurnSendPrograms accepts only that exact shape',async()=>{
  const {burnOrder,allowedBurnSendPrograms,allowedReceiptSendPrograms,COMPUTE_BUDGET_PROGRAM,LIGHTHOUSE_PROGRAM,MEMO_PROGRAM}=await import('../lib/server/exit.ts');
  const d=deps({quote:{status:400,payload:{errorCode:'NO_ROUTES_FOUND'}}});
  const res=await burnOrder({wallet,source},d.deps);
  assert.equal(res.evidence.schema,'last-bid-burn/1');
  assert.equal(res.evidence.quote.status,'no-buyer');
  assert.equal(res.evidence.burnFeeLamports,'5000');
  const tx=VersionedTransaction.deserialize(Buffer.from(res.base64,'base64'));
  assert.equal(allowedBurnSendPrograms(tx),true);
  assert.equal(allowedReceiptSendPrograms(tx),false);

  // Wallet-added compute budget & Lighthouse overhead still pass.
  const msg=TransactionMessage.decompile(tx.message);
  const withOverhead=new VersionedTransaction(new TransactionMessage({
    payerKey:new PublicKey(wallet),recentBlockhash:blockhash,
    instructions:[
      new TransactionInstruction({programId:new PublicKey(COMPUTE_BUDGET_PROGRAM),keys:[],data:Buffer.from([2,100,0,0,0])}),
      new TransactionInstruction({programId:new PublicKey(LIGHTHOUSE_PROGRAM),keys:[],data:Buffer.from([1])}),
      ...msg.instructions,
    ],
  }).compileToV0Message());
  assert.equal(allowedBurnSendPrograms(withOverhead),true);

  // Refusals: wrong memo, burn without close, close without burn, mismatched account, extra transfer, wrong token program.
  const badMemo=new VersionedTransaction(new TransactionMessage({
    payerKey:new PublicKey(wallet),recentBlockhash:blockhash,
    instructions:[msg.instructions[0],msg.instructions[1],new TransactionInstruction({
      programId:new PublicKey(MEMO_PROGRAM),keys:[{pubkey:new PublicKey(wallet),isSigner:true,isWritable:false}],
      data:Buffer.from('last-bid:burn:v1:not-a-hash:'+source,'utf8'),
    })],
  }).compileToV0Message());
  assert.equal(allowedBurnSendPrograms(badMemo),false);

  const noClose=new VersionedTransaction(new TransactionMessage({
    payerKey:new PublicKey(wallet),recentBlockhash:blockhash,
    instructions:[msg.instructions[0],msg.instructions[2]],
  }).compileToV0Message());
  assert.equal(allowedBurnSendPrograms(noClose),false);

  const noBurn=new VersionedTransaction(new TransactionMessage({
    payerKey:new PublicKey(wallet),recentBlockhash:blockhash,
    instructions:[msg.instructions[1],msg.instructions[2]],
  }).compileToV0Message());
  assert.equal(allowedBurnSendPrograms(noBurn),false);

  const wrongAccountClose=new VersionedTransaction(new TransactionMessage({
    payerKey:new PublicKey(wallet),recentBlockhash:blockhash,
    instructions:[
      msg.instructions[0],
      new TransactionInstruction({
        programId:new PublicKey(TOKEN),data:Buffer.from([9]),
        keys:[{pubkey:new PublicKey(other),isSigner:false,isWritable:true},{pubkey:new PublicKey(wallet),isSigner:false,isWritable:true},{pubkey:new PublicKey(wallet),isSigner:true,isWritable:false}],
      }),
      msg.instructions[2],
    ],
  }).compileToV0Message());
  assert.equal(allowedBurnSendPrograms(wrongAccountClose),false);

  const withExtra=new VersionedTransaction(new TransactionMessage({
    payerKey:new PublicKey(wallet),recentBlockhash:blockhash,
    instructions:[...msg.instructions,new TransactionInstruction({programId:new PublicKey(SYS),keys:[],data:Buffer.alloc(0)})],
  }).compileToV0Message());
  assert.equal(allowedBurnSendPrograms(withExtra),false);
});

test('exitRecord reads finalized last-bid-burn transactions and discoverWalletYearRecords pages by UTC year',async()=>{
  const {exitRecord,discoverWalletYearRecords,MEMO_PROGRAM}=await import('../lib/server/exit.ts');
  const burnSig='7'.repeat(88);
  const evidenceHash='ab'.repeat(32);
  const burnTx={
    slot:12,blockTime:1765454400,
    meta:{err:null,fee:5000,preBalances:[1000000,2039280],postBalances:[3034280,0],
      preTokenBalances:[{accountIndex:1,mint,owner:wallet,uiTokenAmount:{amount:'5000'}}],
      postTokenBalances:[]},
    transaction:{message:{
      accountKeys:[{pubkey:wallet,signer:true},{pubkey:source,signer:false}],
      instructions:[
        {programId:TOKEN,parsed:{type:'burn',info:{account:source,mint,authority:wallet,amount:'5000'}}},
        {programId:TOKEN,parsed:{type:'closeAccount',info:{account:source,destination:wallet,owner:wallet}}},
        {programId:MEMO_PROGRAM,parsed:'last-bid:burn:v1:'+evidenceHash+':'+source},
      ],
    }},
  };
  const rec=await exitRecord(burnSig,{rpc:async(m)=>m==='getTransaction'?burnTx:null} as never);
  assert.equal(rec.kind,'last-bid-burn');
  assert.equal(rec.depositReturnedLamports,'2039280');
  assert.equal(rec.burn.feeLamports,'5000');
  assert.equal(rec.netSolChangeLamports,'2034280');

  // Year discovery: 2026 UTC, stops when blockTime < 2026-01-01T00:00:00Z, filters err and non-Last-Bid memos.
  const t2026=Math.floor(Date.UTC(2026,5,1)/1000),t2025=Math.floor(Date.UTC(2025,11,31)/1000);
  const yearRes=await discoverWalletYearRecords({wallet,year:2026},{
    rpc:async(m,params)=>{
      if(m==='getTransaction'){
        assert.equal(params[0],burnSig);
        return {...burnTx,blockTime:t2026};
      }
      assert.equal(m,'getSignaturesForAddress');
      return [
        {signature:burnSig,err:null,blockTime:t2026,memo:'[100] last-bid:burn:v1:'+evidenceHash+':'+source},
        {signature:'5'.repeat(88),err:{InstructionError:[0,'Custom']},blockTime:t2026-20,memo:'last-bid:burn:v1:'+evidenceHash+':'+source},
        {signature:'4'.repeat(88),err:null,blockTime:t2026-30,memo:'unrelated memo'},
        {signature:'3'.repeat(88),err:null,blockTime:t2025,memo:'last-bid:burn:v1:'+evidenceHash+':'+source},
      ];
    },
  });
  assert.deepEqual(yearRes.signatures,[burnSig]);
  assert.equal(yearRes.records[0].kind,'last-bid-burn');
  assert.equal(yearRes.truncated,false);
});

test('burn evidence (last-bid-burn/1) archives to the durable store and reads back',async()=>{
  const {burnOrder}=await import('../lib/server/exit.ts');
  const d=deps({quote:{status:400,payload:{errorCode:'NO_ROUTES_FOUND'}}});
  const {evidence}=await burnOrder({wallet,source},d.deps);
  assert.equal(evidence.schema,'last-bid-burn/1');
  const store=new Map<string,string>();
  const redis=(async (_:unknown,init:{body:string})=>{
    const [cmd,key,value]=JSON.parse(init.body);
    if(cmd==='SET'){store.set(key,value);return Response.json({result:'OK'});}
    return Response.json({result:store.get(key)??null});
  }) as unknown as typeof fetch;
  const env={LAST_BID_KV_REST_URL:'https://exit-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token'};
  const id=await archiveEvidence(evidence,'mainnet-beta',env,redis);
  assert.equal(id,hash(evidence));
  assert.deepEqual(await getEvidence(id,env,redis),evidence);
});
