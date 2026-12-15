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
  assert.match(csv,/Data by CoinGecko API/);
  assert.match(csv,/up to 90 minutes old/);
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

// A Jupiter exit read from its closing receipt (exitRecord output). Synthetic values only.
const exitSig='4'.repeat(88),swapSig='5'.repeat(88),laterSig='6'.repeat(88),laterSwap='7'.repeat(88);
const exitEvidence={schema:'last-bid-exit/1',mode:'mainnet-readonly',wallet:signer,source:SOL,mint:USDC,amount:'1000',quote:{venue:'jupiter'}};
const exitRead=(over:Record<string,unknown>={})=>({kind:'jupiter-exit' as const,cluster:'mainnet-beta' as const,signature:exitSig,swapSignature:swapSig,wallet:signer,source:SOL,mint:USDC,amount:'1000',
  evidenceHash:hash(exitEvidence),swap:{feeLamports:'5029',solChangeLamports:'34971',at:'2026-12-11T11:59:50.000Z'},close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2026-12-11T12:00:00.000Z'},netSolChangeLamports:'2069251',...over});
const csvRows=(text:string)=>text.trim().split('\r\n').map(line=>[...line.matchAll(/"((?:[^"]|"")*)"/g)].map(m=>m[1].replaceAll('""','"')));

test('exit receipts export as a Jupiter sale with the same numbers in JSON, CSV and PDF, and the program reader is untouched',async()=>{
  const {reportHandler}=await import('../web/lib/server/report-handler.ts');
  const {ExitLookupError}=await import('../web/lib/server/exit.ts');
  const later=exitRead({signature:laterSig,swapSignature:laterSwap,evidenceHash:'e'.repeat(64),swap:{feeLamports:'6000',solChangeLamports:'-12000',at:null},close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2026-12-12T08:00:00.000Z'},netSolChangeLamports:'2022280'});
  const reads=new Map<string,unknown>([[exitSig,exitRead()],[laterSig,later]]);
  const get=reportHandler({
    confirmedReceipts:async()=>{throw Error('This cluster has no configured Last Bid program.');},
    getEvidence:async id=>id===hash(exitEvidence)?exitEvidence:null,
    exits:{read:async s=>{const r=reads.get(s);if(!r)throw new ExitLookupError('Not an exit.','other');return r as ReturnType<typeof exitRead>;},durable:()=>true},
  });
  const url='http://localhost/api/report?cluster=mainnet-beta&signature='+exitSig+'&signature='+laterSig;
  const json=await get(new Request(url));
  assert.equal(json.status,200);
  const j=await json.json();
  assert.equal(j.schema,'last-bid-exit-export/1');
  assert.equal(j.records.length,2);
  const [a,b]=j.records;
  assert.equal(a.kind,'jupiter-exit');
  assert.equal(a.label,'Jupiter sale (order evidence matched)');
  assert.equal(b.label,'Swap (venue not verified)');
  assert.deepEqual([a.evidenceState,b.evidenceState],['matched','not-found']);
  assert.deepEqual(a.evidence,exitEvidence);assert.equal(b.evidence,null);
  assert.deepEqual({sale:a.sale,receipt:a.receipt,net:a.netSolChangeLamports},{sale:{signature:swapSig,at:'2026-12-11T11:59:50.000Z',solChangeLamports:'34971',feeLamports:'5029'},
    receipt:{signature:exitSig,at:'2026-12-11T12:00:00.000Z',solChangeLamports:'2034280',feeLamports:'5000'},net:'2069251'});
  const csv=await get(new Request(url+'&format=csv'));
  assert.match(csv.headers.get('content-disposition')!,/exit-record\.csv/);
  const [head,...rows]=csvRows(await csv.text());
  assert.equal(rows.length,3);
  assert.match(rows[2][0],/^TOTAL \(2 records\)$/);
  const pdf=await get(new Request(url+'&format=pdf'));
  assert.equal(pdf.headers.get('content-type'),'application/pdf');
  const text=Buffer.from(await pdf.arrayBuffer()).toString('ascii');
  const pointer=Number(/startxref\n(\d+)\n/.exec(text)![1]);
  assert.equal(text.slice(pointer,pointer+4),'xref');
  for(const [i,r] of j.records.entries()){
    const row=Object.fromEntries(head.map((h,k)=>[h,rows[i][k]]));
    const fields:[string,string|null,string][]=[['Wallet',r.wallet,'Wallet'],['Mint',r.mint,'Mint'],['Token account',r.source,'Token account'],['Raw units',r.amount,'Raw units sold'],
      ['Sale signature',r.sale.signature,'Sale signature'],['Sale time (UTC)',r.sale.at,'Sale time (UTC)'],['Sale SOL change incl. fee (lamports)',r.sale.solChangeLamports,'Sale SOL change, fee included (lamports)'],['Sale fee (lamports)',r.sale.feeLamports,'Sale fee (lamports)'],
      ['Receipt signature',r.receipt.signature,'Receipt signature'],['Receipt time (UTC)',r.receipt.at,'Receipt time (UTC)'],['Receipt SOL change incl. fee (lamports)',r.receipt.solChangeLamports,'Receipt SOL change, fee included (lamports)'],['Receipt fee (lamports)',r.receipt.feeLamports,'Receipt fee (lamports)'],
      ['Net SOL change (lamports)',r.netSolChangeLamports,'Net SOL change across both (lamports)'],['Evidence SHA-256',r.evidenceHash,'Evidence SHA-256'],['Stored evidence copy',r.evidenceState,'Stored evidence copy']];
    for(const [column,value,label] of fields){
      assert.equal(row[column],value??'',column);
      assert.ok(text.includes('('+(label+': '+(value??'unknown')).replace(/[()\\]/g,'\\$&')+')'),label+' in PDF');
    }
    assert.equal(row.Kind,r.label);
    assert.ok(text.includes(r.label.replace(/[()\\]/g,'\\$&')));
  }
  assert.doesNotMatch(text,/SALE THROUGH JUPITER|JUPITER EXIT RECORD/);
  assert.equal(BigInt(b.sale.solChangeLamports)+BigInt(b.receipt.solChangeLamports),BigInt(b.netSolChangeLamports));
  const program=reportHandler({confirmedReceipt:async s=>s===signature?tx:null,getEvidence:async()=>null,
    exits:{read:async()=>{throw new ExitLookupError('Not an exit.','other');},durable:()=>false},newMarket:()=>new MarketSources('fixture-key',async()=>Response.json({prices:[]}))});
  const p=await program(new Request('http://localhost/api/report?cluster=mainnet-beta&signature='+signature));
  assert.equal(p.status,200);
  assert.equal((await p.json()).schema,'last-bid-export/1');
});

test('exit exports keep pending, invalid, outage, mixed and unarchived cases apart',async()=>{
  const {reportHandler}=await import('../web/lib/server/report-handler.ts');
  const {ExitLookupError}=await import('../web/lib/server/exit.ts');
  const main='http://localhost/api/report?cluster=mainnet-beta&signature=';
  const with_=(read:(s:string)=>Promise<ReturnType<typeof exitRead>>,durable=false)=>reportHandler({confirmedReceipt:async s=>s===signature?tx:null,getEvidence:async()=>null,exits:{read,durable:()=>durable},
    newMarket:()=>new MarketSources('fixture-key',async()=>Response.json({prices:[]}))});
  assert.equal((await with_(async()=>{throw new ExitLookupError('Not finalized.','pending');})(new Request(main+exitSig))).status,409);
  const invalid=await with_(async()=>{throw new ExitLookupError('The sale did not sell the full balance of the closed account.','invalid');})(new Request(main+exitSig));
  assert.equal(invalid.status,409);assert.match((await invalid.json()).error,/full balance/);
  assert.equal((await with_(async()=>{throw Error('Solana RPC unavailable.');})(new Request(main+exitSig))).status,503);
  const mixed=with_(async s=>{if(s===exitSig)return exitRead();throw new ExitLookupError('Not an exit.','other');});
  assert.equal((await mixed(new Request(main+exitSig+'&signature='+signature))).status,400);
  const plain=with_(async()=>exitRead()),label='Swap (venue not verified)';
  const j=await (await plain(new Request(main+exitSig))).json();
  assert.equal(j.records[0].evidenceState,'not-archived');
  assert.equal(j.records[0].label,label);
  const csv=csvRows(await (await plain(new Request(main+exitSig+'&format=csv'))).text());
  assert.equal(csv[1][0],label);
  const pdf=Buffer.from(await (await plain(new Request(main+exitSig+'&format=pdf'))).arrayBuffer()).toString('ascii');
  assert.ok(pdf.includes(label.replace(/[()\\]/g,'\\$&')));
  assert.doesNotMatch(pdf,/JUPITER/);
  const wrongOrder={...exitEvidence,amount:'1'};
  const wrongScope=reportHandler({getEvidence:async()=>wrongOrder,exits:{read:async()=>exitRead({evidenceHash:hash(wrongOrder)}),durable:()=>true}});
  const receipt=(await (await wrongScope(new Request(main+exitSig))).json()).records[0];
  assert.equal(receipt.label,label);
  assert.equal(receipt.evidence,null);
  const broken=await with_(async()=>exitRead({netSolChangeLamports:'1'}))(new Request(main+exitSig));
  assert.equal(broken.status,503);
});

test('mainnet disposal exports compute CoinGecko fiat lines, packet totals, unavailable prices, and confirmed-only cost basis',async()=>{
  const {reportHandler}=await import('../web/lib/server/report-handler.ts');
  const sig2='8'.repeat(88),swap2='9'.repeat(88);
  const evWithBasis={...exitEvidence,accountDepositLamports:'2039280',costBasis:{confirmedPurchase:{source:'rpc_derived',sourceAccount:SOL,signature,amount:'1000',usdMicros:'50000'}}};
  const evNoBasis={...exitEvidence,accountDepositLamports:'2039280',costBasis:{walletEstimate:{amount:'1000',costMicros:'40000',lots:[{amount:'1000'}]}}};
  const r1=exitRead({evidenceHash:hash(evWithBasis),swap:{feeLamports:'5029',solChangeLamports:'34971',at:'2026-12-11T11:59:50.000Z',otherRefundLamports:'0',otherRefundPump:false}});
  const r2=exitRead({signature:sig2,swapSignature:swap2,evidenceHash:hash(evNoBasis),swap:{feeLamports:'5000',solChangeLamports:'100000',at:'2026-12-11T11:59:50.000Z',otherRefundLamports:'0',otherRefundPump:false},close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2026-12-11T12:00:00.000Z'},netSolChangeLamports:'2134280'});
  const reads=new Map([[exitSig,r1],[sig2,r2]]);
  const evStore=new Map([[hash(evWithBasis),evWithBasis],[hash(evNoBasis),evNoBasis]]);
  const cgSale=Date.parse('2026-12-11T11:55:00.000Z'),cgClose=Date.parse('2026-12-11T12:00:00.000Z');
  const mockMarket=(dropAfter1=false)=>{
    let calls=0;
    return ()=>new MarketSources('fixture-key',async url=>{
      calls++;
      if(dropAfter1&&calls>1)return Response.json({prices:[]});
      const cur=new URL(url).searchParams.get('vs_currency');
      const px=cur==='eur'?180:cur==='gbp'?150:200;
      return Response.json({prices:[[cgSale,px],[cgClose,px]]});
    });
  };
  const handler=(dropAfter1=false)=>reportHandler({
    getEvidence:async id=>evStore.get(id)??null,
    exits:{read:async s=>reads.get(s)!,durable:()=>true},
    newMarket:mockMarket(dropAfter1),
  });

  // 1. USD packet with 2 receipts: confirmed basis on r1, unknown basis (walletEstimate only) on r2, and complete totals.
  const base='http://localhost/api/report?cluster=mainnet-beta&signature='+exitSig+'&signature='+sig2;
  const usdJson=await (await handler()(new Request(base+'&currency=usd'))).json();
  assert.equal(usdJson.currency,'usd');
  assert.equal(usdJson.statement,'Dated, verifiable on-chain disposal records for your tax adviser. Not tax advice.');
  assert.equal(usdJson.attribution,'Price data by CoinGecko API');
  assert.equal(usdJson.records[0].fiat.values.proceeds.lamports,'40000');
  assert.equal(usdJson.records[0].fiat.values.proceeds.valueMicros,'8000');
  assert.equal(usdJson.records[0].fiat.values.fees.valueMicros,'2005');
  assert.equal(usdJson.records[0].fiat.values.deposit.valueMicros,'407856');
  assert.equal(usdJson.records[0].fiat.basis.status,'confirmed');
  assert.equal(usdJson.records[0].fiat.basis.valueMicros,'50000');
  assert.equal(usdJson.records[0].fiat.gainLossBeforeFeesMicros,'-42000');
  assert.equal(usdJson.records[1].fiat.basis.status,'unknown');
  assert.equal(usdJson.records[1].fiat.basis.valueMicros,null);
  assert.equal(usdJson.records[1].fiat.gainLossBeforeFeesMicros,null);
  assert.equal(usdJson.totals.proceeds.complete,true);
  assert.equal(usdJson.totals.proceeds.valueMicros,'29000');

  // 2. EUR selector: fiat values use EUR rate, confirmed USD basis is not converted and stays unknown.
  const eurCsv=await (await handler()(new Request(base+'&currency=eur&format=csv'))).text();
  const [eurHead,...eurRows]=csvRows(eurCsv);
  const col=(row:string[],name:string)=>row[eurHead.indexOf(name)];
  assert.equal(col(eurRows[0],'Currency'),'EUR');
  assert.equal(col(eurRows[0],'Sale proceeds (EUR)'),'0.007200');
  assert.equal(col(eurRows[0],'Cost basis status'),'unknown');
  assert.equal(col(eurRows[0],'Cost basis (EUR)'),'');
  assert.equal(col(eurRows[0],'Price data'),'Price data by CoinGecko API');
  assert.match(col(eurRows[0],'SOL price source at sale'),/coingecko\.com/);
  assert.equal(col(eurRows[2],'Kind'),'TOTAL (2 records)');
  assert.equal(col(eurRows[2],'Sale proceeds (EUR)'),'0.026100');

  // 3. GBP PDF and unavailable price handling: incomplete totals stay blank and PDF states price unavailable.
  const gbpPdf=Buffer.from(await (await handler(true)(new Request(base+'&currency=gbp&format=pdf'))).arrayBuffer()).toString('ascii');
  assert.match(gbpPdf,/Disposal records/);
  assert.match(gbpPdf,/Dated, verifiable on-chain disposal records for your tax adviser\. Not tax advice\./);
  assert.match(gbpPdf,/Price data by CoinGecko API/);
  assert.match(gbpPdf,/price unavailable/);
  assert.match(gbpPdf,/Cost basis: unknown/);
  assert.match(gbpPdf,/TOTALS \\\(2 records\\\)/);
  assert.match(gbpPdf,/incomplete: an amount or price is unavailable/);
});

test('burn disposal records, user-entered/estimate cost basis, and Form 8949-style worksheet CSV/PDF work without mixing labels',async()=>{
  const {reportHandler}=await import('../web/lib/server/report-handler.ts');
  const burnSig='5'.repeat(88);
  const burnEvidence={schema:'last-bid-burn/1',mode:'mainnet-readonly',wallet:exitEvidence.wallet,source:SOL,mint:exitEvidence.mint,amount:'1000',
    accountDepositLamports:'2039280',burnFeeLamports:'5000',quote:{venue:'jupiter',status:'no-buyer'}};
  const burnRec={kind:'last-bid-burn' as const,cluster:'mainnet-beta' as const,signature:burnSig,wallet:exitEvidence.wallet,source:SOL,mint:exitEvidence.mint,amount:'1000',
    evidenceHash:hash(burnEvidence),depositReturnedLamports:'2039280',
    burn:{feeLamports:'5000',solChangeLamports:'2034280',at:'2026-12-11T12:00:00.000Z'},netSolChangeLamports:'2034280'};
  const evWithEstimate={...exitEvidence,accountDepositLamports:'2039280',
    costBasis:{walletEstimate:{amount:'1000',costMicros:'40000',acquisitionDate:'2026-01-15',lots:[{amount:'1000'}]}}};
  const sig2='6'.repeat(88);
  const saleRec=exitRead({signature:sig2,swapSignature:'7'.repeat(88),evidenceHash:hash(evWithEstimate),
    swap:{feeLamports:'5000',solChangeLamports:'100000',at:'2026-12-11T11:59:50.000Z',otherRefundLamports:'0',otherRefundPump:false},
    close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2026-12-11T12:00:00.000Z'},netSolChangeLamports:'2134280'});
  const reads=new Map<string,any>([[burnSig,burnRec],[sig2,saleRec]]);
  const evStore=new Map<string,any>([[hash(burnEvidence),burnEvidence],[hash(evWithEstimate),evWithEstimate]]);
  const cgTime=Date.parse('2026-12-11T11:55:00.000Z');
  const h=reportHandler({
    getEvidence:async id=>evStore.get(id)??null,
    exits:{read:async s=>reads.get(s)!,durable:()=>true},
    newMarket:()=>new MarketSources('fixture-key',async()=>Response.json({prices:[[cgTime,200]]})),
  });

  // POST with userBasis ("entered by you") on burnSig + useEstimate ("estimate") on sig2.
  const post=(format:string)=>h(new Request('http://localhost/api/report',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({
      cluster:'mainnet-beta',currency:'usd',format,signatures:[burnSig,sig2],useEstimate:true,
      userBasis:{[burnSig]:{micros:'100000',currency:'usd',acquiredAt:'2026-02-01'}},
    }),
  }));
  const json=await (await post('json')).json();
  assert.equal(json.records[0].kind,'last-bid-burn');
  assert.equal(json.records[0].fiat.values.proceeds.lamports,'0');
  assert.equal(json.records[0].fiat.values.proceeds.valueMicros,'0');
  assert.equal(json.records[0].fiat.basis.status,'entered by you');
  assert.equal(json.records[0].fiat.gainLossBeforeFeesMicros,'-100000');
  assert.equal(json.records[1].fiat.basis.status,'estimate');
  assert.equal(json.records[1].fiat.basis.valueMicros,'40000');

  const wCsv=csvRows(await (await post('8949-csv')).text());
  assert.equal(wCsv[1][wCsv[0].indexOf('Basis source')],'entered by you');
  assert.equal(wCsv[1][wCsv[0].indexOf('Proceeds (USD)')],'0.000000');
  assert.equal(wCsv[1][wCsv[0].indexOf('Gain or loss before fees (USD)')],'-0.100000');
  assert.equal(wCsv[2][wCsv[0].indexOf('Basis source')],'estimate');
  assert.match(wCsv[1][wCsv[0].indexOf('Note')],/Worksheet for your tax adviser\. Not a filed form\. Not tax advice\./);
  assert.match(wCsv[1][wCsv[0].indexOf('Note')],/US-style layout/);

  const wPdf=Buffer.from(await (await post('8949-pdf')).arrayBuffer()).toString('ascii');
  assert.match(wPdf,/FORM 8949-STYLE WORKSHEET/);
  assert.match(wPdf,/Worksheet for your tax adviser\. Not a filed form\. Not tax advice\./);
});

test('export-time CoinGecko walletEstimate populates estimate basis without overwriting confirmed or user basis',async()=>{
  const {reportHandler}=await import('../web/lib/server/report-handler.ts');
  const sigA='a'.repeat(88),sigB='b'.repeat(88),buySig='c'.repeat(88);
  const {wallet,source,mint}=exitEvidence;
  const evA={schema:'last-bid-exit/1',mode:'mainnet-readonly',wallet,source,mint,amount:'1000',quote:{venue:'jupiter'}};
  const evB={...evA,accountDepositLamports:'2039280',costBasis:{confirmedPurchase:{sourceAccount:source,amount:'1000',usdMicros:'120000',signature:buySig}}};
  const recA={...exitRead({signature:sigA,evidenceHash:hash(evA),
    swap:{feeLamports:'5000',solChangeLamports:'100000',at:'2026-12-11T12:00:00.000Z',otherRefundLamports:'0',otherRefundPump:false},
    close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2026-12-11T12:00:00.000Z'},netSolChangeLamports:'2134280'}),decimals:3};
  const recB={...exitRead({signature:sigB,swapSignature:'d'.repeat(88),evidenceHash:hash(evB),
    swap:{feeLamports:'5000',solChangeLamports:'100000',at:'2026-12-11T12:00:00.000Z',otherRefundLamports:'0',otherRefundPump:false},
    close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2026-12-11T12:00:00.000Z'},netSolChangeLamports:'2134280'}),decimals:3};
  const cgTime=Date.parse('2026-12-11T11:55:00.000Z');
  const buyTime='2026-12-01T10:00:00.000Z';
  const fxTime=Date.parse('2026-12-01T00:00:00.000Z');
  const fetcher=async(url:string)=>{
    if(url.includes('/market_chart/range')){
      const isEur=url.includes('vs_currency=eur');
      if(url.includes(String(Math.floor(fxTime/1000))))return Response.json({prices:[[fxTime,isEur?100:200]]});
      return Response.json({prices:[[cgTime,isEur?100:200]]});
    }
    if(url.includes('/wallets/'+wallet+'/trades')){
      const u=new URL(url);
      const from=Number(u.searchParams.get('from'))*1000,to=Number(u.searchParams.get('to'))*1000+999;
      const rows=[
        {attributes:{tx_hash:buySig,tx_from_address:wallet,from_token_address:'So11111111111111111111111111111111111111112',to_token_address:mint,from_token_amount:'0.001',to_token_amount:'1',block_timestamp:buyTime,block_number:100,is_anomalous:false,volume_in_usd:'0.50'}},
        {attributes:{tx_hash:recA.swapSignature,tx_from_address:wallet,from_token_address:mint,to_token_address:'So11111111111111111111111111111111111111112',from_token_amount:'1',to_token_amount:'0.001',block_timestamp:'2026-12-11T12:00:00.000Z',block_number:200,is_anomalous:false,volume_in_usd:'0.20'}},
      ].filter(r=>{const ms=Date.parse(r.attributes.block_timestamp);return ms>=from&&ms<=to;});
      return Response.json({data:rows,meta:{next_cursor:null}});
    }
    if(url.includes('/pnl'))return Response.json({data:{id:wallet,type:'wallet_pnl',attributes:{wallet_address:wallet,networks:[{network:'solana'}],token_stats:[]}}});
    return Response.json({});
  };
  const h=reportHandler({
    getEvidence:async id=>id===hash(evA)?evA:id===hash(evB)?evB:null,
    exits:{read:async s=>s===sigA?recA:recB,durable:()=>true},
    newMarket:()=>new MarketSources('fixture-key',fetcher),
  });
  const resUsd=await (await h(new Request('http://localhost/api/report',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({cluster:'mainnet-beta',currency:'usd',format:'json',signatures:[sigA,sigB],useEstimate:true}),
  }))).json();
  assert.equal(resUsd.records[0].fiat.basis.status,'estimate');
  assert.equal(resUsd.records[0].fiat.basis.valueMicros,'500000');
  assert.equal(resUsd.records[0].fiat.basis.acquiredAt,'2026-12-01');
  assert.ok(resUsd.records[0].fiat.gainLossBeforeFeesMicros!==null);
  assert.equal(resUsd.records[1].fiat.basis.status,'confirmed');
  assert.equal(resUsd.records[1].fiat.basis.valueMicros,'120000');

  const resEur=await (await h(new Request('http://localhost/api/report',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({cluster:'mainnet-beta',currency:'eur',format:'json',signatures:[sigA],useEstimate:true}),
  }))).json();
  assert.equal(resEur.records[0].fiat.basis.status,'estimate');
  assert.equal(resEur.records[0].fiat.basis.valueMicros,'250000');
  assert.ok(resEur.records[0].fiat.gainLossBeforeFeesMicros!==null);
});

test('settle() deduplicates 5 timestamps in the same UTC hour to 1 market_chart/range call',async()=>{
  let rangeCalls=0;
  const hourStart=Date.parse('2026-12-11T12:00:00.000Z');
  const market=new MarketSources('fixture-key',async url=>{
    if(url.includes('/market_chart/range'))rangeCalls++;
    return Response.json({prices:[[hourStart,200]]});
  });
  const results=await Promise.all([0,5,15,30,55].map(min=>market.settle(hourStart+min*60_000,'usd')));
  assert.equal(rangeCalls,1);
  assert.ok(results.every(r=>r?.priceMicros==='200000000'));
});
