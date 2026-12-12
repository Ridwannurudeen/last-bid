import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PublicKey,Transaction} from '@solana/web3.js';
import {exitOrder,exitReceipt,exitRecord,MEMO_PROGRAM} from '../lib/server/exit.ts';
import {archiveEvidence,getEvidence} from '../lib/server/evidence-store.ts';
import {hash,SOL,TOKEN} from '../../src/core.ts';

// Synthetic addresses only; nothing is signed or sent.
const pk=(s:string)=>new PublicKey(createHash('sha256').update('exit '+s).digest()).toBase58();
const wallet=pk('wallet'),source=pk('source'),mint=pk('mint'),other=pk('other');
const blockhash=pk('blockhash'),swapSignature='5'.repeat(88);
const account=(info:Record<string,unknown>={})=>({value:{owner:TOKEN,lamports:2039280,data:{parsed:{info:{mint,owner:wallet,state:'initialized',tokenAmount:{amount:'1000'},...info}}}}});
const order=(extra:Record<string,unknown>={})=>({status:200,payload:{inputMint:mint,outputMint:SOL,inAmount:'1000',outAmount:'40000',taker:wallet,
  transaction:'AQID',requestId:'r-1',lastValidBlockHeight:'99',signatureFeeLamports:5000,signatureFeePayer:wallet,prioritizationFeeLamports:29,prioritizationFeePayer:wallet,rentFeeLamports:0,rentFeePayer:null,router:'metis',...extra}});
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
  assert.equal(r.transaction,'AQID');
  assert.equal(r.outLamports,'40000');
  assert.equal(r.networkFeeLamports,'5029');
  assert.equal(r.evidenceHash,hash(r.evidence));
  assert.equal(r.evidence.schema,'last-bid-exit/1');
  assert.equal(r.evidence.mode,'mainnet-readonly');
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
  const tx=Transaction.from(Buffer.from(r.base64,'base64'));
  assert.equal(r.evidenceHash,evidenceHash);
  assert.equal(tx.feePayer?.toBase58(),wallet);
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
  const token={data:{attributes:{name:'Fixture',symbol:'FIX',price_usd:'0.25',total_reserve_in_usd:'2.0074',volume_usd:{h24:'0.0'}}}};
  const r=await exitOrder({wallet,source},{...fresh(),coingeckoHeaders:{'x-cg-pro-api-key':'fixture'},fetchJson:market(token,{solana:{usd:150}})});
  assert.deepEqual(
    {...r.market,url:undefined,priceUrl:undefined},
    {available:true,source:'coingecko',url:undefined,priceUrl:undefined,name:'Fixture',symbol:'FIX',
      priceUsd:'0.25',reserveUsd:'2.0074',volume24hUsd:'0.0',markMicros:'250000',solUsdMicros:'150000000',bidMicros:'6000',at:'2026-12-11T12:00:00.000Z'});
  assert.equal('market' in r.evidence,false);
  const noPrice=await exitOrder({wallet,source},{...fresh(),fetchJson:market({data:{attributes:{price_usd:null,total_reserve_in_usd:'2'}}},{solana:{usd:150}})});
  assert.equal(noPrice.market.markMicros,null);
  assert.equal(noPrice.market.reserveUsd,'2');
  const down=await exitOrder({wallet,source},{...fresh(),fetchJson:market(null,null)});
  assert.equal(down.market.available,false);
  assert.equal(down.transaction,'AQID');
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
    swap:{feeLamports:'5029',solChangeLamports:'34971',at:'2025-12-11T11:59:50.000Z'},close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2025-12-11T12:00:00.000Z'},
    netSolChangeLamports:'2069251'});
  await assert.rejects(exitRecord(closeSignature,reader(null)),/not finalized/);
  await assert.rejects(exitRecord(closeSignature,reader(closeTx('hello'))),/Last Bid exit receipt/);
  await assert.rejects(exitRecord(closeSignature,reader(closeTx(memoText,'transfer'))),/close/);
  await assert.rejects(exitRecord(closeSignature,reader(closeTx(),{...swapTx,meta:{...swapTx.meta,postTokenBalances:[tb('1')]}})),/full balance/);
  await assert.rejects(exitRecord(closeSignature,reader(closeTx(),{...swapTx,transaction:{message:{accountKeys:[key(other,true),key(source)]}}})),/wallet/);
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
  const priced=(price:unknown,sol:unknown={solana:{usd:150}})=>async(url:string)=>
    url.includes('/simple/price')?(sol instanceof Error?Promise.reject(sol):{status:200,payload:sol}):url.includes('/networks/solana/tokens/')?{status:200,payload:{data:{attributes:{price_usd:price,total_reserve_in_usd:null}}}}:order({inAmount:'10000000000000000000'});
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
