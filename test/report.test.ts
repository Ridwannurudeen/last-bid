import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRecord,holdingPeriod,parseIso,receiptLots,reportCsv,tokenUnits,verifiedEvidence} from '../src/report.ts';
import type {ChainReceipt,Report} from '../src/report.ts';
import {reportPdf} from '../src/report-pdf.ts';
import {hash,USDC,SOL} from '../src/core.ts';
import {MarketSources,poolCandles,selectPrice} from '../web/lib/server/report-sources.ts';

const signer='11111111111111111111111111111111';
const signature='3'.repeat(88);
const solPrice=(at='2026-12-09T19:00:00Z', priceMicros='245000000')=>({at,priceMicros,url:'https://pro-api.coingecko.com/api/v3/coins/solana/market_chart/range'});
const soldAt='2026-12-09T19:19:20Z';
const mockCost={lots:[
 {amount:'2',acquiredAt:'2025-12-08T11:00:00Z',costMicros:'3300000',source:'coingecko_trades',signature},
 {amount:'1',acquiredAt:'2026-12-08T11:00:00Z',costMicros:null,source:'rpc_derived',signature:'4'.repeat(88)}]};
const evidence={schema:'last-bid-evidence/1',mode:'mainnet-readonly',wallet:signer,mint:USDC,source:SOL,amount:'3',decimals:6,cost:mockCost};
const tx:ChainReceipt={signature,cluster:'mainnet-beta',wallet:signer,mint:USDC,source:SOL,amount:'3',priceLamports:'1001',feeLamports:'351001',
 rentRefundLamports:'2039280',networkFeeLamports:'10000',evidenceHash:hash(evidence),soldAt,slot:'123',saleId:'2'};
const wrap=(record:ReturnType<typeof createRecord>):Report=>({schema:'last-bid-export/1',cluster:record.cluster,currency:record.currency,records:[record]});
const tests=[
 ['scope binds hash, wallet, amount, cluster, source',()=>{
  assert.equal(verifiedEvidence(tx,evidence),evidence);
  assert.equal(verifiedEvidence({...tx,wallet:SOL},evidence),null);
  assert.equal(verifiedEvidence({...tx,amount:'4'},evidence),null);
  assert.equal(verifiedEvidence({...tx,source:signer},evidence),null);
  assert.equal(verifiedEvidence({...tx,cluster:'devnet'},evidence),null);
  assert.equal(verifiedEvidence(tx,{...evidence,cost:{lots:[]}}),null);
 }],
 ['FIFO rows allocate micros exactly and distinguish fees, rent and unknown amounts',()=>{
  const r=createRecord(tx,evidence,solPrice(),'usd');
  assert.equal(r.tokenAmount,'0.000003');
  assert.equal(r.rows.length,2);
  assert.equal(r.rows[0].gainLossBeforeFeesMicros,'-3299837');
  assert.equal(r.rows[1].gainLossBeforeFeesMicros,null);
  assert.equal(r.rows[1].costMicros,null);
  const sum=(k:'grossProceedsMicros'|'serviceFeeMicros'|'networkFeeMicros'|'rentRefundMicros')=>r.rows.reduce((a,n)=>a+BigInt(n[k]!),0n);
  assert.equal(sum('grossProceedsMicros'),245n);
  assert.equal(sum('serviceFeeMicros'),85995n);
  assert.equal(sum('networkFeeMicros'),2450n);
  assert.equal(sum('rentRefundMicros'),499623n);
 }],
 ['zero observed cost and null cost are distinguishable; missing store still preserves verified price',()=>{
  const zero={...evidence,cost:{lots:[{...mockCost.lots[0],amount:'3',costMicros:'0'}]}};
  const g=createRecord({...tx,evidenceHash:hash(zero)},zero,null,'usd');
  assert.equal(g.rows[0].costMicros,'0');
  assert.equal(g.rows[0].grossProceedsMicros,null);
  const r=createRecord(tx,null,solPrice(),'usd');
  assert.equal(r.rows.length,1);
  assert.equal(r.rows[0].costMicros,null);
  assert.equal(r.rows[0].grossProceedsMicros,'245');
  assert.equal(r.evidence,null);
 }],
 ['lot inventory disagreement and legacy aggregate cost stay unknown',()=>{
  assert.equal(receiptLots({...evidence,cost:{lots:[{...mockCost.lots[0],amount:'4'}]}},tx)[0].costMicros,null);
  assert.equal(receiptLots({...evidence,cost:{costMicros:'5'}},tx)[0].costMicros,null);
 }],
 ['UTC date and anniversary boundaries are strict',()=>{
  assert.equal(parseIso('2026-02-30T00:00:00Z'),null);
  assert.equal(holdingPeriod('2020-02-29T00:00:00Z','2021-02-28T23:00:00Z'),'short estimate');
  assert.equal(holdingPeriod('2020-02-29T00:00:00Z','2021-03-01T00:00:00Z'),'long estimate');
  assert.equal(holdingPeriod('2026-02-01T00:00:00Z','2026-01-01T00:00:00Z'),null);
  assert.equal(tokenUnits('1234000',6),'1.234');
 }],
 ['historical FX requires a matching on-date market sample',()=>{
  const reference={usd:solPrice('2025-12-08T00:00:00Z'),selected:solPrice('2025-12-08T00:00:00Z','196000000')};
  const r=createRecord(tx,evidence,solPrice(undefined,'196000000'),'eur',new Map([['2025-12-08',reference]]));
  assert.equal(r.rows[0].costMicros,'2640000');
  assert.equal(r.rows[1].costMicros,null);
  const missing=createRecord(tx,evidence,solPrice(),'gbp');
  assert.equal(missing.rows[0].costMicros,null);
 }],
 ['devnet receipts cannot inherit Fiat or mainnet lot details',()=>{
  const data={...evidence,mode:'devnet-fixture'};
  const r=createRecord({...tx,cluster:'devnet',evidenceHash:hash(data)},data,solPrice(),'usd',new Map(),{type:'fake'});
  assert.equal(r.marketContext,null);
  assert.equal(r.rows[0].costMicros,null);
  assert.equal(r.rows[0].grossProceedsMicros,null);
  assert.match(reportCsv(wrap(r)),/TEST SETTLEMENT/);
  assert.doesNotMatch(reportCsv(wrap(r)),/cost basis/);
 }],
 ['CSV columns maintain separation of rent and estimates, PDF has valid table',()=>{
  const report=wrap(createRecord(tx,evidence,solPrice(),'usd'));
  const csv=reportCsv(report);
  assert.match(csv,/Gross proceeds \(USD\)/);
  assert.match(csv,/Rent returned, not proceeds/);
  assert.match(csv,/"-3\.299837"/);
  assert.match(csv,/Not tax advice/);
  const pdf=reportPdf(report).toString('ascii');
  const pointer=Number(/startxref\n(\d+)\n/.exec(pdf)![1]);
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.equal(pdf.slice(pointer,pointer+4),'xref');
  assert.match(pdf,/Sale signature/);
  assert.match(pdf,/Returned rent/);
 }],
 ['price selector cannot accidentally use future or stale prices',()=>{
  const at=Date.parse(soldAt);
  const points=[[at+1,999],[at-5_500_000,250],[at-30_000,180],[at-10_000,190]];
  assert.equal(selectPrice({prices:points},'url',at)?.priceMicros,'190000000');
  assert.equal(selectPrice({prices:[...points,[at-10_000,191]]},'url',at),null);
  assert.equal(selectPrice({prices:points.slice(0,2)},'url',at),null);
 }],
 ['pool uses exact token addresses and only real completed candles',()=>{
  const t=Date.parse('2026-12-09T00:00:00Z')/1000;
  const body={meta:{base:{address:SOL},quote:{address:USDC}},data:{attributes:{ohlcv_list:[
    [t,1,2,0.5,1,200],
    [t-86400,1,2,0.5,1,200],
    [t-86400*2,1,2,0.5,1,0],
  ]}}};
  const parsed=poolCandles(body,USDC,Date.parse(soldAt));
  assert.deepEqual(parsed,[{at:'2026-12-08T00:00:00.000Z',open:1,high:2,low:0.5,close:1,volume:200}]);
  assert.equal(poolCandles(body,signer,Date.parse(soldAt)),null);
 }],
 ['market adapter keeps credential out of provenance links and uses documented parameters',async()=>{
  let calls=0;
  const market=new MarketSources('fixture-key',async (url,opts)=>{
    calls++;
    assert.equal(opts.redirect,'error');
    assert.equal(new URL(url).searchParams.get('vs_currency'),'usd');
    assert.equal(new URL(url).searchParams.get('interval'),'hourly');
    assert.equal(new Headers(opts.headers).get('x-cg-pro-api-key'),'fixture-key');
    return Response.json({prices:[[Date.parse(soldAt)-20_000,324.12]]});
  });
  const result=await market.settle(Date.parse(soldAt),'usd');
  assert.equal(calls,1);
  assert.equal(result?.priceMicros,'324120000');
  assert.ok(!result?.url.includes('fixture-key'));
 }],
] as const;
for(const [name,fn] of tests)test(name,fn);

test('report HTTP refuses pending, mixed-wallet and non-finalized sale requests',async()=>{
  const {reportHandler}=await import('../web/lib/server/report-handler.ts');
  const nil=()=>Promise.resolve(null);
  const main='http://localhost/api/report?';
  const blocked=reportHandler({confirmedReceipt:nil,getEvidence:nil});
  assert.equal((await blocked(new Request(main+'cluster=mainnet&signature='+signature))).status,409);
  assert.equal((await blocked(new Request(main+'cluster=wrong&signature='+signature))).status,400);
  assert.equal((await blocked(new Request(main+'cluster=devnet&currency=gbp&signature='+signature))).status,400);
  const mixed=reportHandler({confirmedReceipt:async s=>s===signature?tx:{...tx,signature:s,wallet:SOL},getEvidence:nil});
  assert.equal((await mixed(new Request(main+'cluster=mainnet-beta&signature='+signature+'&signature='+'4'.repeat(88)))).status,400);
});

test('report HTTP returns self-contained JSON and genuine downloadable CSV and PDF',async()=>{
  const {reportHandler}=await import('../web/lib/server/report-handler.ts');
  const get=reportHandler({
    confirmedReceipt:async (s,cluster)=>s===signature && cluster==='mainnet-beta'?tx:null,
    getEvidence:async id=>id===hash(evidence)?evidence:null,
    newMarket:()=>new MarketSources('fixture-key',async()=>Response.json({prices:[[Date.parse(soldAt)-60_000,245]]})),
  });
  const testUrl='http://localhost/api/report?cluster=mainnet-beta&signature='+signature;
  const hit=await get(new Request(testUrl));
  assert.equal(hit.status,200);
  assert.match(hit.headers.get('cache-control')!,/private/);
  const j=await hit.json();
  assert.equal(hash(j.records[0].evidence),tx.evidenceHash);
  assert.equal(j.records[0].prices.sale.priceMicros,'245000000');
  assert.equal(j.records[0].rows[0].holdingPeriod,'long estimate');
  const csv=await get(new Request(testUrl+'&format=csv'));
  assert.match(csv.headers.get('content-disposition')!,/token-disposal-record.csv/);
  assert.match(await csv.text(),/Data by|coingecko/);
  const pdf=await get(new Request(testUrl+'&format=pdf'));
  assert.equal(pdf.headers.get('content-type'),'application/pdf');
  assert.match(await pdf.text(),/^%PDF-/);
});

test('acquisition pool can recover an older daily candle without manufacturing recent liquidity',async()=>{
  const acq=mockCost.lots[0].acquiredAt;
  const oldDay=Date.parse(acq.slice(0,10)+'T00:00:00Z')/1000;
  const source={...evidence,cost:{lots:[{...mockCost.lots[0],pool:SOL},{...mockCost.lots[1],pool:SOL}]}};
  const t={...tx,evidenceHash:hash(source)};
  const seen:string[]=[];
  const market=new MarketSources('fixture-key',async url=>{
    seen.push(url);
    const u=new URL(url);
    const before=Number(u.searchParams.get('before_timestamp'));
    assert.match(u.pathname,new RegExp('/solana/pools/'+SOL+'/ohlcv/day$'));
    assert.equal(u.searchParams.get('token'),USDC);
    return Response.json({meta:{base:{address:USDC}},data:{attributes:{ohlcv_list:before===oldDay+86399?[[oldDay,1,2,0.5,1,12]]:[]}}});
  });
  const ctx=await market.pool(t,source,receiptLots(source,t));
  assert.equal(ctx.status,'unavailable');
  assert.ok('acquisition' in ctx&&ctx.acquisition?.[0].dayCandle?.at==='2025-12-08T00:00:00.000Z');
  assert.equal(seen.length,3);
});

test('grouped report keeps both sales and attributes the packet fee only once',async()=>{
  const {reportHandler}=await import('../web/lib/server/report-handler.ts');
  const first={...tx,cluster:'devnet' as const,networkFeeLamports:'7501',transactionNetworkFeeLamports:'15001'};
  const second={...first,source:USDC,networkFeeLamports:'7500'};
  const get=reportHandler({confirmedReceipts:async()=>[first,second],getEvidence:async()=>null});
  const url='http://localhost/api/report?cluster=devnet&signature='+signature;
  const response=await get(new Request(url)), report=await response.json();
  assert.equal(response.status,200);assert.equal(report.records.length,2);
  assert.equal(report.records.reduce((n:number,r:any)=>n+Number(r.receipt.networkFeeLamports),0),15001);
  const csv=await (await get(new Request(url+'&format=csv'))).text();
  assert.match(csv,/Allocated network fee/);assert.match(csv,/shared packet fee \(15001 lamports total\)/);
  assert.equal((await (await get(new Request(url+'&source='+USDC))).json()).records[0].receipt.source,USDC);
});
