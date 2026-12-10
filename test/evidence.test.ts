import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SOL,USDC,TOKEN,classify,gate,hash,micros,pubkey,raw,stable} from '../src/core.ts';
import {Net,parseQuote} from '../src/providers.ts';
import {fifo,units,rpcSwap,rpcHistory,indexedRows} from '../src/history.ts';
import {probeSummary,summarize,scan} from '../src/probe.ts';

const valid={transfer:{kind:'ok'},quote:{kind:'no_route'},pools:{kind:'low'},trades:{kind:'stale'},purchase:{kind:'purchased'}};
test('only all-five-known passes',()=>{
  assert.equal(classify(valid),'eligible');
  for(const key of Object.keys(valid))assert.equal(classify({...valid,[key]:{kind:'unknown'}}),'unknown');
});
test('positive market evidence wins over stale/no route',()=>{
  assert.equal(classify({...valid,quote:{kind:'sellable'}}),'sellable');
  assert.equal(classify({...valid,pools:{kind:'live'}}),'market_signal');
  assert.equal(classify({...valid,trades:{kind:'recent'}}),'market_signal');
  assert.equal(classify({...valid,transfer:{kind:'blocked'},quote:{kind:'sellable'}}),'blocked');
});
test('bounded integers and canonical evidence',()=>{
  assert.equal(micros('0.0099999'),9999n); assert.equal(micros('1e100'),null); assert.equal(micros(''),null);
  assert.equal(raw('18446744073709551616'),false); assert.equal(pubkey(SOL),true); assert.equal(pubkey('1'.repeat(43)),false);
  assert.equal(stable({z:[2,1],a:'x'}),'{"a":"x","z":[2,1]}');
  assert.equal(hash({z:1,a:2}),hash({a:2,z:1})); assert.throws(()=>hash({a:NaN}));
});
test('quote no route requires documented payload, not a bad HTTP response',()=>{
  for(const op of [0,401,404,429,500])assert.equal(parseQuote({status:op,payload:{errorCode:'NO_ROUTES_FOUND'}},SOL,'5','url').kind,'unknown');
  assert.equal(parseQuote({status:400,payload:{error:'invalid mint'}},SOL,'5','url').kind,'unknown');
  assert.equal(parseQuote({status:400,payload:{errorCode:'NO_ROUTES_FOUND'}},SOL,'5','url').kind,'no_route');
});
test('quote exact-input identity and cents boundary',()=>{
  const payload={inputMint:SOL,outputMint:USDC,inAmount:'1000000',outAmount:'9999',routePlan:[{}]};
  const test=(p:any)=>parseQuote({status:200,payload:p},SOL,'1000000','url').kind;
  assert.equal(test(payload),'dust');
  assert.equal(test({...payload,outAmount:'10000'}),'sellable');
  assert.equal(test({...payload,inputMint:USDC}),'unknown');
  assert.equal(test({...payload,inAmount:'1000001'}),'unknown');
  assert.equal(test({...payload,routePlan:[]}),'unknown');
});
test('pool 404 never produces no-market evidence',async()=>{
  const n=new Net({},async()=>Response.json({}, {status:404}) as any);
  assert.equal((await n.pools(SOL)).kind,'unknown');
  assert.equal((await n.trades(SOL)).kind,'unknown');
});
test('pool identity, amount completeness and truncation defended',async()=>{
  let page=0;
  const n=new Net({},async()=>Response.json({data:++page===1?[{attributes:{address:USDC,reserve_in_usd:'99.99'},relationships:{base_token:{data:{id:'solana_'+SOL}}}}]:[]}) as any);
  assert.equal((await n.pools(SOL)).kind,'low');
  page=0;assert.equal((await n.pools(USDC)).kind,'unknown');
});
test('seven-day trade check classifies from actual dates, not old mark',async()=>{
  const expire=new Date(Date.now()-4*24*60*60*1000).toISOString();
  const n=new Net({COINGECKO_API_KEY:'synthetic'},async(url:any)=>{assert.match(url,/trading_period=7d/);assert.match(url,/include_anomalous=true/);return Response.json({data:[{attributes:{block_timestamp:expire}}]});});
  assert.equal((await n.trades(SOL)).kind,'recent');
  const malformed=new Net({COINGECKO_API_KEY:'synthetic'},async()=>Response.json({data:[{attributes:{}}]}));
  assert.equal((await malformed.trades(SOL)).kind,'unknown');
});
test('one known trade in a pool vetoes clearance even when the token route is empty',async()=>{
  const now=Date.now(), fourDaysAgo=new Date(now-4*86400000).toISOString();
  const n=new Net({COINGECKO_API_KEY:'synthetic'},async(url)=>{
    const u=new URL(String(url));
    assert.equal(u.searchParams.get('trading_period'),'7d');
    return Response.json(u.pathname.includes('/pools/')
      ?{data:[{attributes:{block_timestamp:fourDaysAgo,is_anomalous:true}}],meta:{next_cursor:'more'}}
      :{data:[],meta:{next_cursor:null}});
  });
  assert.equal((await n.trades(SOL,now,[TOKEN])).kind,'recent');
});
test('an empty trade page is not evidence unless every queried index ends its cursor',async()=>{
  for(const meta of [undefined,{}, {next_cursor:'unread-page'}, {next_cursor:12}, {next_cursor:null}]){
    const n=new Net({COINGECKO_API_KEY:'synthetic'},async url=>Response.json({
      data:[],meta:String(url).includes('/pools/')?meta:{next_cursor:null}
    }));
    assert.equal((await n.trades(SOL,Date.now(),[TOKEN])).kind,meta?.next_cursor===null?'stale':'unknown');
  }
});
test('page-one pools cannot clear material reserves on page two or a failed second page',async()=>{
  const pool=(address:string,reserve:string)=>({attributes:{address,reserve_in_usd:reserve},relationships:{quote_token:{data:{id:'solana_'+SOL}}}});
  for(const status of [200,429]){
    const n=new Net({},async url=>{
      const {searchParams}=new URL(String(url));
      return searchParams.get('page')==='1'
        ?Response.json({data:[pool(USDC,'0.5')]})
        :Response.json({data:[pool(TOKEN,'101')]},{status});
    });
    const result=await n.pools(SOL);
    assert.equal(result.kind,status===200?'live':'unknown');
    assert.equal(result.sources.length,2);
  }
});
test('FIFO handles partial exit and preserves unknown basis',()=>{
  const t=(signature:string,ts:number,delta:bigint,usd:bigint|null)=>({signature,ts,delta,usd,source:'fake'});
  const x=[t('a',1000,8n,80n),t('b',2000,4n,100n),t('c',3000,-5n,null)];
  assert.equal(fifo(x,7n).costMicros,'130');assert.equal(fifo(x,8n).costMicros,null);
  assert.equal(fifo([...x,t('b',5000,1n,10n)],8n).costMicros,null);
  assert.equal(fifo([...x,t('d',3000,1n,10n)],8n).costMicros,null);
  assert.equal(units('1.00001',4),null);assert.equal(units('1.0000',2),100n);
});
test('indexed trade direction uses mint identities; anomalous/different wallets excluded',()=>{
  const h={complete:true,trades:[{from_token_address:SOL,to_token_address:USDC,from_token_amount:'1',to_token_amount:'1',tx_hash:'a',tx_from_address:TOKEN,is_anomalous:false,block_timestamp:'2026-12-01T00:00:00Z',volume_in_usd:'60',kind:'sell'}],pnl:'x',sources:[]};
  const a={mint:USDC,amount:'1000000',decimals:6};
  assert.deepEqual(indexedRows(h,TOKEN,a).buys,['a']);
  assert.equal(indexedRows(h,TOKEN,a).cost.costMicros,'60000000');
  assert.equal(indexedRows(h,SOL,a).cost.costMicros,null);
});
test('airdrops or lamport-only fee changes are not RPC buys',()=>{
  const t={blockTime:1,meta:{err:null,preTokenBalances:[],postTokenBalances:[{accountIndex:1,mint:USDC,owner:TOKEN,uiTokenAmount:{amount:'5'}}]},transaction:{message:{accountKeys:[{pubkey:TOKEN,signer:true},{pubkey:SOL}],instructions:[{programId:'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'}]}}};
  assert.equal(rpcSwap(t,TOKEN,{mint:USDC,address:SOL}),null);
});
test('five-wallet gate requires owner and completeness; three qualify',()=>{
  const rows=Array.from({length:5},(_,i)=>({wallet:String(i),usable:true,passes:i<3}));
  assert.equal(gate(rows,'0',5).status,'PASS');
  assert.equal(gate(rows.slice(0,4),'0',5).status,'INCONCLUSIVE');
  assert.equal(gate(rows,null,5).status,'INCONCLUSIVE');
  assert.equal(gate(rows.map(x=>({...x,passes:false})),'0',5).status,'FAIL');
  assert.equal(gate(rows.map((x,i)=>({...x,usable:i!==4})),'0',5).status,'INCONCLUSIVE');
});
test('screening threshold integer math and missing values do not pass',()=>{
  const row=(kind:string,costMicros:string|null,outMicros?:string)=>({transfer:{kind:'ok'},quote:{kind,outMicros},purchase:{source:'none'},costMicros});
  const r={wallet:SOL,scanned:2,tokenAccounts:2,complete:true,rows:[row('no_route','20'),row('sellable','81','1')]};
  assert.equal(summarize(r).passes,true);
  assert.equal(summarize({...r,rows:[row('no_route','20'),row('unknown','80')]}).passes,false);
  assert.equal(summarize({...r,rows:[row('no_route',null)]}).passes,false);
  assert.equal(probeSummary([r],SOL).status,'INCONCLUSIVE');
});
test('no-key scanner keeps seven-day evidence unknown and does not sign',async()=>{
  const net=new Net({});
  net.accounts=async()=>[{address:TOKEN,mint:USDC,program:TOKEN,amount:'1',decimals:6,state:'initialized',lamports:2039280,delegate:null,closeAuthority:null}];
  net.quote=async()=>({kind:'no_route'} as any);
  net.pools=async()=>({kind:'low'} as any);
  const x=await scan(net,SOL);
  assert.equal(x.rows[0].status,'unknown');
  assert.equal(x.rows[0].evidenceHash.length,64);
  assert.equal(x.mode,'mainnet-readonly');
  assert.match(x.notes[0],/read-only/i);
  assert.match(x.notes[0],/mainnet sales stay disabled unless the verified market gate passes/i);
  assert.equal(x.rows[0].signature,undefined);
});

test('future pre-sign policy requires exact scope, program evidence and fresh authenticated observations',async()=>{
  const {reviewedSaleEvidence}=await import('../src/approval.ts');
  const q={wallet:TOKEN,mint:USDC,source:SOL,amount:'1'};
  const path='https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/'+q.mint;
  const now=Date.now(), at=new Date(now).toISOString();
  const data={...q,schema:'last-bid-evidence/1',mode:'mainnet-readonly',
    transfer:{kind:'ok'},quote:{kind:'no_route',at,url:'https://api.jup.ag/swap/v2/order?inputMint='+q.mint+'&outputMint='+SOL+'&amount=1'},pools:{kind:'low',at,sources:[path+'/pools?page=1']},trades:{kind:'stale',at,sources:[path+'/trades?trading_period=7d']},
    purchase:{kind:'purchased',source:'rpc_derived',signatures:['synthetic']},
    thresholds:{dustMicros:'10000',poolMicros:'100000000',staleSecs:604800}};
  assert.equal(reviewedSaleEvidence(data,q,now).accepted,true);
  assert.equal(reviewedSaleEvidence(data,{...q,amount:'2'},now).accepted,false);
  assert.equal(reviewedSaleEvidence({...data,pools:{...data.pools,sources:['https://lookalike.invalid/'+q.mint]}},q,now).accepted,false);
  assert.equal(reviewedSaleEvidence(data,q,now+120000).accepted,false);
  assert.equal(reviewedSaleEvidence({...data,mode:'devnet-fixture'},q,now).accepted,false);
  assert.equal(reviewedSaleEvidence({...data,purchase:{kind:'unknown'}},q,now).accepted,false);
});

test('native exact-size quote requires fresh sponsored SOL price to classify dust',async()=>{
  const mock=(async(url:any)=>{
    const u=new URL(url);
    if(u.hostname==='api.jup.ag'){
      assert.equal(u.searchParams.get('outputMint'),SOL);
      assert.equal(u.searchParams.get('inputMint'),USDC);
      assert.equal(u.searchParams.get('amount'),'50');
      assert.ok(!u.searchParams.has('taker'));
      return Response.json({inputMint:USDC,outputMint:SOL,inAmount:'50',outAmount:'100000',routePlan:[{}]});
    }
    return Response.json({solana:{usd:60,last_updated_at:Math.floor(Date.now()/1000)}});
  }) as typeof fetch;
  assert.equal((await new Net({},mock).quote(USDC,'50')).kind,'unknown');
  const quote=await new Net({COINGECKO_API_KEY:'test-key'},mock).quote(USDC,'50');
  assert.equal(quote.kind,'dust');assert.equal(quote.outMicros,'6000');
});

test('release receipt requires five complete current wallets, their exact evidence and owner',async()=>{
  const {gateReceiptFromProbe,validateGateReceipt}=await import('../src/gate-receipt.ts');
  const {TOKEN22}=await import('../src/core.ts');
  const wallets=[SOL,TOKEN,USDC,TOKEN22,'11111111111111111111111111111111'];
  const checkedAt=new Date().toISOString();
  const report=wallets.map((wallet,i)=>{
    const kind=i<3?'no_route':'sellable';
    const transfer={kind:'ok'},quote={kind,...(i<3?{}:{outMicros:'50'})},purchase={kind:'purchased'};
    const evidence={schema:'last-bid-evidence/1',mode:'mainnet-readonly',wallet,source:SOL,mint:USDC,amount:'123',transfer,quote,purchase,cost:{costMicros:'100'},checkedAt};
    return {wallet,mode:evidence.mode,scanned:1,tokenAccounts:1,complete:true,rows:[{address:SOL,mint:USDC,amount:'123',costMicros:'100',transfer,quote,purchase,evidence,evidenceHash:hash(evidence)}]};
  });
  const value={schema:'last-bid-probe/1',checkedAt,report};
  const receipt=gateReceiptFromProbe(value,SOL);
  assert.equal(validateGateReceipt(receipt,hash(receipt),SOL),true);
  assert.equal(validateGateReceipt(receipt,hash(receipt),SOL,Date.now()+15*86400000),false);
  assert.equal(validateGateReceipt(receipt,hash(receipt),'11111111111111111111111111111112'),false);
  assert.equal(validateGateReceipt({...receipt,wallets:receipt.wallets.slice(0,4)},hash(receipt),SOL),false);
  assert.throws(()=>gateReceiptFromProbe({...value,report:report.slice(0,4)},SOL),/five-wallet/);
  const amplified=structuredClone(value); amplified.report[0].rows[0].costMicros='999';
  assert.throws(()=>gateReceiptFromProbe(amplified,SOL),/differs/);
});

test('native swap proof requires exact signed wrapped funding spent inside Jupiter, excluding rent',()=>{
  const wallet='11111111111111111111111111111111', source=SOL, wsol=TOKEN;
  const JUP='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
  const t={blockTime:1,
    meta:{err:null,preTokenBalances:[],postTokenBalances:[{accountIndex:1,mint:USDC,owner:wallet,uiTokenAmount:{amount:'5'}}],
      innerInstructions:[{index:3,instructions:[{programId:TOKEN,parsed:{type:'transfer',info:{source:wsol,destination:USDC,amount:'800000'}}}]}]},
    transaction:{message:{accountKeys:[{pubkey:wallet,signer:true},{pubkey:source},{pubkey:wsol}],
      instructions:[{program:'spl-associated-token-account',parsed:{info:{account:wsol,wallet,mint:SOL}}},
        {programId:wallet,parsed:{type:'transfer',info:{source:wallet,destination:wsol,lamports:800000}}},
        {programId:TOKEN,parsed:{type:'syncNative',info:{account:wsol}}},{programId:JUP},
        {programId:TOKEN,parsed:{type:'closeAccount',info:{account:wsol,destination:wallet}}}]}}};
  const a={mint:USDC,address:source};
  // USDC is a quote asset for the algorithm; use a distinct target to test the inferred native spend.
  const target='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
  t.meta.postTokenBalances[0].mint=target;a.mint=target;
  assert.equal(rpcSwap(t,wallet,a)?.spent,800000n);
  const altered=structuredClone(t);altered.meta.innerInstructions[0].instructions[0].parsed.info.amount='799999';
  assert.equal(rpcSwap(altered,wallet,a),null);
});

test('parsed v1 purchase remains observable after a missing RPC transaction, without inventing full basis',async()=>{
  const wallet=TOKEN,source=USDC,target='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
  const tx={version:1,blockTime:1796700000,meta:{err:null,
    preTokenBalances:[{accountIndex:2,mint:USDC,owner:wallet,uiTokenAmount:{amount:'1000000'}}],
    postTokenBalances:[{accountIndex:1,mint:target,owner:wallet,uiTokenAmount:{amount:'5'}}]},
    transaction:{message:{accountKeys:[{pubkey:wallet,signer:true},{pubkey:source},{pubkey:SOL}],
      transactionConfig:{computeUnitLimit:50000},instructions:[{programId:'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'}]}}};
  const calls:string[]=[];
  const net=new Net({COINGECKO_API_KEY:'synthetic'},async (url,req)=>{
    if(new URL(String(url)).hostname==='pro-api.coingecko.com'){
      return Response.json({market_data:{current_price:{usd:1}}});
    }
    const {method,params}=JSON.parse(req?.body as string);
    if(method==='getSignaturesForAddress')return Response.json({result:[{signature:'not-returned',err:null},{signature:'observed',err:null}]});
    assert.equal(method,'getTransaction');assert.equal(params[1].maxSupportedTransactionVersion,1);
    calls.push(params[0]);
    return Response.json(params[0]==='observed'?{result:tx}:{error:{code:-32001,message:'missing'}});
  });
  const result=await rpcHistory(net,wallet,{address:source,mint:target,amount:'5'});
  assert.deepEqual(calls,['not-returned','observed']);
  assert.deepEqual(result.buys,['observed']);
  assert.equal(result.cost.costMicros,null);
});

test('wallet trade history requests explicit nonoverlapping windows and follows each cursor',async()=>{
  const {walletTradeWindows,fetchCoinHistory}=await import('../src/history.ts');
  const now=Date.parse('2026-12-09T20:00:00Z');
  const ranges=walletTradeWindows(now,3);
  assert.equal(Date.parse(ranges[0].from+'Z')-Date.parse(ranges[1].to+'Z'),1000);
  const seen:string[]=[];
  const net=new Net({COINGECKO_API_KEY:'fixture'},(async(url:any)=>{
    const u=new URL(url);
    if(u.pathname.endsWith('/pnl'))return Response.json({data:[]});
    const from=u.searchParams.get('from'),to=u.searchParams.get('to'),cursor=u.searchParams.get('cursor');
    assert.ok(from&&to);
    seen.push(from);
    if(from===ranges[1].from)return Response.json({data:[{attributes:{block_timestamp:'2025-01-01T00:00:00Z'}}],meta:{next_cursor:null}});
    return Response.json({data:[],meta:{next_cursor:cursor?null:'more'}});
  }) as typeof fetch);
  const h=await fetchCoinHistory(net,SOL,3,now);
  assert.equal(seen.length,5);
  assert.deepEqual(h.coverage.map(x=>x.complete),[true,false,true]);
  assert.equal(h.complete,false);
  assert.equal(h.trades.length,0);
});
