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
  assert.equal(down.transaction,'AQID');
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

// A real, unsigned v0 swap stand-in paid by the holder; the preview must simulate it and never return it.
const {SystemProgram,TransactionMessage,VersionedTransaction}=await import('@solana/web3.js');
const swapBytes=(payer=wallet)=>Buffer.from(new VersionedTransaction(new TransactionMessage({payerKey:new PublicKey(payer),recentBlockhash:blockhash,
  instructions:[SystemProgram.transfer({fromPubkey:new PublicKey(payer),toPubkey:new PublicKey(other),lamports:1})]}).compileToV0Message()).serialize()).toString('base64');
const tokenAccount=(amount:bigint)=>{const b=Buffer.alloc(165);b.writeBigUInt64LE(amount,64);return {lamports:2039280,owner:TOKEN,data:[b.toString('base64'),'base64']};};
const simulated=(extra:Record<string,unknown>={})=>({context:{slot:1},value:{err:null,logs:['Program log: ok'],fee:5000,preBalances:[1000000,0],postBalances:[1035000,0],accounts:[tokenAccount(0n)],unitsConsumed:91000,...extra}});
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
  assert.deepEqual(sim.params[1],{encoding:'base64',sigVerify:false,replaceRecentBlockhash:true,commitment:'confirmed',accounts:{encoding:'base64',addresses:[source]}});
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
  assert.deepEqual(r.evidence,preview.terms);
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
    const tx=Transaction.from(Buffer.from(r.base64,'base64'));
    assert.equal(tx.instructions.length,closed?1:2);
    const memo=tx.instructions.at(-1)!.data.toString();
    assert.equal(memo,'last-bid:exit:'+ (closed?'v2:':'v1:')+hash(evidence)+':'+swapSignature+(closed?':'+source:''));
    const signature='4'.repeat(88);
    const receipt={slot:9,meta:{err:null,fee:5000,preBalances:[destination===wallet?3074251:1034971,2039280],postBalances:[closed?(destination===wallet?3069251:1029971):5108531,closed?2039280:0]},transaction:{message:{accountKeys:[key(wallet,true),key(source)],instructions:[...(closed?[]:[{...shut,parsed:{...shut.parsed,info:{...shut.parsed.info,destination:wallet}}}]),{programId:MEMO_PROGRAM,parsed:memo}]}}};
    const reader=(sale:unknown=swap,record:unknown=receipt)=>({...deps().deps,rpc:async(method:string,params:unknown[])=>{assert.equal(method,'getTransaction');return params[0]===signature?record:sale;}});
    const record=await exitRecord(signature,reader());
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
