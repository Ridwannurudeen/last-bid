import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {checkDate,checkItem,cleanName,providerLabel,shownVerdict,simulatedAdvantage,simulationExtras,checkLabel,checkReason,evidenceView,exitAnswer,marginDollars,marketRule,plural,rankBatchCandidates,rateDollars,recordedItems,recordedTeaser,scanDecision,shareText,summarizeChecks,summarizeScanDecisions,boughtKind,boughtText,comparisonCurrent,coverageLine,discoveryNote,exitMarketReasons,marketChips,marketReasonText,minDifferenceLamports,minDifferenceOptions,readDiscovery,recordedChips,resultHeadline,rowReasons,type MarketComparison,type RecordedCheck,type Row} from '../ui/model.ts';

const marketAt='2026-12-12T10:00:02.000Z';
const bidAt='2026-12-12T10:00:00.500Z';
const scanComparison:MarketComparison={sourceAccount:'S',mint:'M',market:{source:'coingecko',at:marketAt,available:true,priceUsd:'1',indexedPoolReservesUsd:'800',volume24hUsd:null,lastTradeAt:null},
  bid:{kind:'quoted',outLamports:'10000000',at:bidAt},solUsd:null,observationGapMs:1500,markUsd:'1',bidUsd:'1.5',agreement:'disagree',relation:'bid_above_mark'};

test('the detailed comparison replaces the scan bid, percentage and timestamps with the holder check',()=>{
  const holder={quote:{outLamports:'3000000',at:'2026-12-12T10:00:01.000Z'},market:{source:'coingecko',available:true,at:marketAt,markMicros:'1000000',bidMicros:'450000',bidPercent:'45%',bidRelation:'bid_below_mark',reserveUsd:'800'}};
  const view=evidenceView({marketComparison:scanComparison},'S','M',holder)?.comparison;
  assert.equal(view?.bidLamports,'3000000');
  assert.equal(view?.bidAt,holder.quote.at);
  assert.equal(view?.bid,'$0.45');
  assert.equal(view?.percent,'45%');
  assert.equal(view?.agreement,'The bid is below the market mark.');
  assert.equal(view?.gap,'1.0 s');
  const missing=evidenceView({marketComparison:scanComparison},'S','M',{...holder,market:{...holder.market,available:false,bidMicros:null,markMicros:null,bidPercent:null,bidRelation:null}})?.comparison;
  assert.equal(missing?.bidLamports,'3000000');
  assert.equal(missing?.bid,'unavailable');
  assert.equal(missing?.percent,null);
  const tiny=evidenceView({marketComparison:scanComparison},'S','M',{quote:{outLamports:'3',at:bidAt},market:{...holder.market,markMicros:'2',bidMicros:'0',bidPercent:'22%',bidRelation:'bid_below_mark'}})?.comparison;
  assert.equal(tiny?.bid,'<$0.000001');
  assert.equal(tiny?.percent,'22%');
  assert.equal(evidenceView({marketComparison:{...scanComparison,amountRaw:'75'}},'S','M',holder,'50'),null);
});

const priced={available:true,source:'coingecko',at:marketAt,priceUsd:'1',reserveUsd:'500'};
const unpriced={...priced,priceUsd:null};
const down={...priced,available:false};
const terms={quote:{outLamports:'40000',minOutLamports:'30000',networkFeeLamports:'6000',feesComplete:true},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}};
const pass={status:'passed' as const,solChangeLamports:'32000'};
const failed={status:'failed' as const};
const unavailable={status:'unavailable' as const};

test('the market rule distinguishes an unpriced token from an unavailable read',()=>{
  assert.equal(marketRule(unpriced),'worthless');
  assert.equal(marketRule({...priced,reserveUsd:'499.99'}),'worthless');
  assert.equal(marketRule(priced),'valuable');
  assert.equal(marketRule({...priced,reserveUsd:null}),'unknown');
  assert.equal(marketRule(down),'unknown');
  assert.equal(marketRule({...priced,reserveUsd:''}),'unknown');
});

test('the batch counts only supported wins and separates apparently valuable simulation failures',()=>{
  const rows=[scanDecision({terms,simulation:pass,market:unpriced}),scanDecision({terms,simulation:failed,market:priced}),
    scanDecision({terms,simulation:failed,market:unpriced}),scanDecision({terms,simulation:pass,market:down}),
    scanDecision({terms,simulation:unavailable,market:unpriced}),scanDecision()];
  assert.deepEqual(summarizeScanDecisions(rows),{scope:'all',inScope:6,byReason:{no_price:3,market_unknown:1,small:0,no_route:0,differs:0,bought:0},worthless:3,sell:1,margin:32000n,failedValuable:1,cannotSell:0,notChecked:2,marketUnknown:1});
  assert.deepEqual(rows[1],{market:'valuable',scope:'all',reasons:[],reason:null,verdict:'failed',margin:null,cannotSellMark:null});
  assert.equal(rows[3].verdict,'sell');
});

test('all unavailable stays unknown, and fees, missing deltas and fill-dependent returns cannot make the total',()=>{
  assert.deepEqual(summarizeScanDecisions([scanDecision(),scanDecision({terms,simulation:unavailable,market:down})]),
    {scope:'all',inScope:2,byReason:{no_price:0,market_unknown:1,small:0,no_route:0,differs:0,bought:0},worthless:0,sell:0,margin:null,failedValuable:0,cannotSell:0,notChecked:2,marketUnknown:1});
  const incomplete=scanDecision({terms:{...terms,quote:{...terms.quote,feesComplete:false}},simulation:pass,market:unpriced});
  const depends=scanDecision({terms:{...terms,quote:{...terms.quote,minOutLamports:'1000'}},simulation:pass,market:unpriced});
  assert.equal(incomplete.verdict,'unknown');assert.equal(incomplete.margin,null);
  assert.equal(depends.verdict,'depends');assert.equal(depends.margin,32000n);
  assert.equal(scanDecision({terms,simulation:{status:'passed'},market:priced}).verdict,'unchecked');
  assert.equal(summarizeScanDecisions([incomplete,depends]).margin,null);
});

test('the plain verdict leads with the simulated answer, SOL margin and certainty',()=>{
  assert.deepEqual(exitAnswer(terms,pass),{verdict:'sell',headline:'Selling was estimated to return more.',amount:'0.000032 SOL ahead of burning.',certainty:'The unsigned simulation passed. No sale has been made.'});
  assert.equal(exitAnswer(terms,{...pass,solChangeLamports:'-12'}).amount,'0.000000012 SOL ahead of selling.');
  const depends=exitAnswer({...terms,quote:{...terms.quote,minOutLamports:'1000'}},pass);
  assert.equal(depends.verdict,'depends');assert.match(depends.amount,/0\.000032 SOL.*minimum/);
  const incomplete=exitAnswer({...terms,quote:{...terms.quote,feesComplete:false}},pass);
  assert.match(incomplete.certainty,/Fees are incomplete/);
  assert.equal(exitAnswer(terms,unavailable).amount,'The difference is unknown.');
  assert.equal(exitAnswer(terms).verdict,'unknown');
  assert.equal(exitAnswer(terms,failed).verdict,'failed');
});

test('the simulated margin excludes the deposit when the swap already closes the account',()=>{
  const withDeposit={...terms,accountDepositLamports:'2039280'};
  const closes={...pass,sourceClosed:true,solChangeLamports:'2071280'};
  assert.equal(exitAnswer(withDeposit,closes).amount,'0.000032 SOL ahead of burning.');
  assert.equal(exitAnswer(terms,closes).verdict,'unknown');
  const alternateDestination={...withDeposit,quote:{...terms.quote,outLamports:'3000000',minOutLamports:'2000000',networkFeeLamports:'5000'}};
  const lostDeposit={...closes,solChangeLamports:'2995000'};
  assert.equal(exitAnswer(alternateDestination,lostDeposit).verdict,'depends');
  assert.equal(scanDecision({terms:alternateDestination,simulation:lostDeposit,market:unpriced}).verdict,'depends');
});

test('margin dollars use a fresh CoinGecko SOL price and preserve the SOL amount',()=>{
  const at='2026-12-12T10:00:00.000Z',now=Date.parse(at);
  const rate={solUsdMicros:'150000000',solUsdAt:at};
  assert.equal(marginDollars(-41544n,rate,now),' (about $0.0062)');
  assert.equal(marginDollars(1n,rate,now),' (under $0.000001)');
  assert.equal(marginDollars(0n,rate,now),' (about $0.00)');
  assert.equal(marginDollars(41544n,rate,now+600001),'');
  assert.equal(marginDollars(41544n,rate,now-10001),'');
  assert.equal(marginDollars(41544n,null,now),'');
  assert.equal(exitAnswer(terms,pass,rate,now).amount,'0.000032 SOL ahead of burning (about $0.0048).');
  assert.equal(exitAnswer(terms,failed,rate,now).amount,'The difference is unknown.');
});

test('the batch ranks scoped CoinGecko discrepancies before ordinary SOL routes',()=>{
  const base={mint:'M',amount:'50',decimals:0,status:'sellable' as const,transfer:{kind:'ok'},pools:{kind:'live'},trades:{kind:'recent'},purchase:{kind:'unknown'},costMicros:null};
  const row=(address:string,price:string|null,reserve:string|null,markUsd:string|null,bidUsd:string|null,route=true)=>({...base,address,quote:route?{kind:'unknown',outLamports:'10000'}:{kind:'no_route'},
    marketComparison:{...scanComparison,sourceAccount:address,amountRaw:'50',market:{...scanComparison.market,priceUsd:price,indexedPoolReservesUsd:reserve},markUsd,bidUsd}});
  const ordinary=row('ordinary','1','800','1','1');
  const thin=row('thin','1','4.2e2','1','1');
  const gap=row('gap','1','800','1','0.49');
  const missing=row('missing',null,'800',null,'1');
  const noRoute=row('no route','1',null,'2',null,false);
  const tinyNoRoute=row('tiny','1',null,'0.09',null,false);
  const unscoped={...missing,address:'unscoped'};
  const outage={...missing,address:'outage',marketComparison:{...missing.marketComparison,sourceAccount:'outage',market:{...missing.marketComparison.market,available:false}}};
  assert.deepEqual(rankBatchCandidates([ordinary,thin,gap,missing,tinyNoRoute,unscoped,outage,noRoute]).map(r=>r.address),
    ['no route','missing','gap','thin','ordinary','unscoped','outage']);
  assert.equal(scanDecision(undefined,noRoute,true).verdict,'no_route');
  assert.equal(scanDecision(undefined,noRoute,true).cannotSellMark,'2');
  assert.equal(scanDecision(undefined,noRoute).cannotSellMark,null);
  assert.equal(scanDecision({terms,simulation:failed,market:down},gap).cannotSellMark,'1');
});

// The recorded example: a stored read-only capture. Every number on its screen comes from this file.
const recording=JSON.parse(readFileSync(new URL('../ui/recorded-check.json',import.meta.url),'utf8')) as RecordedCheck;
const str=(n:number)=>String(n);
const legs=(out:number,min:number|null)=>({quote:{outLamports:str(out),minOutLamports:min===null?null:str(min),networkFeeLamports:'6000',feesComplete:true},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}});
const simPassed=(change:number)=>({status:'passed' as const,solChangeLamports:str(change)});
const sell=(key:string,change:number,min=change)=>checkItem({key,mint:key+'mint',name:key,priceUsd:null,check:{terms:legs(change+6000,min+6000),simulation:simPassed(change)}});

test('the recorded total is the exact sum of its clear sells, and uncertain rows add nothing',()=>{
  const items=recordedItems(recording),s=summarizeChecks(items);
  assert.equal(s.checked,recording.rows.length);
  assert.ok(s.clear.length>0&&s.notAhead.length>0);
  assert.equal(s.clear.length+s.uncertain.length+s.notAhead.length,s.checked);
  assert.equal(s.total,s.clear.reduce((t,i)=>t+i.lamports!,0n));
  // Independent of the helpers: the simulated wallet change, less the account deposit when the swap closed the account
  // (the burn would return it too), less the close fee, plus the burn fee, and also ahead at the minimum output.
  const byHand=recording.rows.filter(r=>{const {terms:t,simulation:m}=r.preview;
    const gain=BigInt(m.saleSolChangeLamports??m.solChangeLamports!)-(m.sourceClosed?BigInt(t.accountDepositLamports):0n)-BigInt(t.closeFeeLamports)+BigInt(t.burnAlternative.feeLamports);
    const atMinimum=BigInt(t.quote.minOutLamports!)-BigInt(t.quote.networkFeeLamports)-BigInt(t.closeFeeLamports)+BigInt(t.burnAlternative.feeLamports);
    return gain>0n&&atMinimum>0n;})
    .reduce((t,r)=>{const m=r.preview.simulation;return t+BigInt(m.saleSolChangeLamports??m.solChangeLamports!)-(m.sourceClosed?BigInt(r.preview.terms.accountDepositLamports):0n);},0n);
  assert.equal(s.total,byHand);
  for(const row of s.uncertain)assert.equal(row.clear,false);
  assert.equal(summarizeChecks(s.uncertain).total,0n);
  assert.equal(summarizeChecks(s.clear).total,s.total);
});

test('the recorded capture keeps its observed figures',()=>{
  const s=summarizeChecks(recordedItems(recording));
  assert.equal(s.unpriced,7);
  assert.equal(s.clear.length,4);
  assert.equal(s.total,11497297n);
  assert.equal(s.uncertain.length,0);
  assert.equal(s.notAhead.length,3);
  assert.equal(s.leader?.lamports,10070373n);
  assert.equal(s.leader?.mint,'7kNdUNKF2Biq5Bb7Kcan61sk74uGCczJK5qwSrrJpump');
  assert.equal(shareText(s.shareTenths!),'87.6%');
  assert.equal(recording.accountsLoaded,8);
  assert.equal(recording.readOnly,true);
});

test('the leading row is the largest clear sell, not the largest uncertain advantage',()=>{
  const small=sell('small',200),big=sell('big',900),floorless=sell('floorless',5000,-1),unpricedFail=checkItem({key:'f',mint:'f',check:{terms:legs(9000,9000),simulation:{status:'failed',reason:'x'}}});
  assert.equal(floorless.verdict,'depends');
  assert.equal(floorless.clear,false);
  const s=summarizeChecks([small,floorless,big,unpricedFail]);
  assert.equal(s.leader?.key,'big');
  assert.deepEqual(s.clear.map(i=>i.key),['big','small']);
  assert.deepEqual(s.others.map(i=>i.key),['small']);
  assert.equal(s.total,1100n);
  assert.equal(s.shareTenths,818n);
  assert.deepEqual(s.uncertain.map(i=>i.key),['floorless']);
  assert.deepEqual(s.notAhead.map(i=>i.key),['f']);
  const none=summarizeChecks([floorless,unpricedFail]);
  assert.equal(none.leader,null);
  assert.equal(none.shareTenths,null);
  assert.equal(none.total,0n);
  assert.equal(summarizeChecks([]).leader,null);
  const tie=summarizeChecks([sell('a',500),sell('b',500)]);
  assert.equal(tie.leader?.key,'a');
  assert.equal(shareText(tie.shareTenths!),'50.0%');
});

test('a burn-ahead, failed, missing-buyer or unchecked balance is never a clear sell',()=>{
  const burn=checkItem({key:'b',mint:'b',priceUsd:null,check:{terms:legs(7000,7000),simulation:simPassed(-1000)}});
  const noBuyer=checkItem({key:'n',mint:'n',state:'no_route'}),unchecked=checkItem({key:'u',mint:'u'});
  const unknown=checkItem({key:'k',mint:'k',check:{terms:{...legs(9000,9000),quote:{...legs(9000,9000).quote,feesComplete:false}},simulation:simPassed(3000)}});
  assert.deepEqual([burn.verdict,noBuyer.verdict,unchecked.verdict,unknown.verdict],['burn','no_route','unchecked','unknown']);
  for(const item of [burn,noBuyer,unchecked,unknown])assert.equal(item.clear,false);
  assert.equal(summarizeChecks([burn,noBuyer,unchecked,unknown]).total,0n);
  // Definite outcomes are not uncertain; only no clear answer, an unchecked balance and a fill-dependent one are.
  const parts=summarizeChecks([burn,noBuyer,unchecked,unknown]);
  assert.deepEqual(parts.notAhead.map(i=>i.key),['b','n']);
  assert.deepEqual(parts.uncertain.map(i=>i.key),['u','k']);
  assert.equal(noBuyer.lamports,null);
  assert.equal(unchecked.lamports,null);
});

test('labels and reasons use consumer wording',()=>{
  assert.equal(checkLabel.depends,'The final price could change the answer');
  assert.equal(checkLabel.no_route,'Couldn\'t find a buyer');
  assert.equal(checkLabel.burn,'Burning came out ahead');
  assert.equal(checkReason(sell('x',1000)),'CoinGecko had no reported token price. A buyer was available for the whole balance. The sale was simulated without signing and passed.');
  const priced=checkItem({key:'p',mint:'p',priceUsd:'0.5',check:{terms:legs(7000,7000),simulation:simPassed(1000)}});
  assert.equal(checkReason(priced),'A buyer was available for the whole balance. The sale was simulated without signing and passed.');
  const unknownPrice=checkItem({key:'q',mint:'q',check:{terms:legs(7000,7000),simulation:simPassed(1000)}});
  assert.equal(unknownPrice.priced,null);
  assert.doesNotMatch(checkReason(unknownPrice),/no reported token price/);
  for(const text of [...Object.values(checkLabel),...recordedItems(recording).map(checkReason)])assert.doesNotMatch(text,/worthless|fill-dependent|no route|lamport/i);
  assert.equal(plural(1,'balance was','balances were'),'1 balance was');
  assert.equal(plural(4,'balance was','balances were'),'4 balances were');
  assert.equal(checkDate('2026-12-13T11:30:47.096Z'),'13 December 2026');
  assert.equal(checkDate('nonsense'),'date unknown');
  const teaser=recordedTeaser(recording);
  assert.equal(teaser.text,'Recorded check \u00b7 13 December 2026: 7 tokens had no reported price. 4 still showed a clear benefit from selling.');
  assert.equal(teaser.date,'13 December 2026');
});

test('dollars come only from the stored rate and exact lamports',()=>{
  const rate=recording.solUsd.micros;
  assert.equal(rate,'57350000');
  assert.equal(rateDollars(10686603n,rate),'+$0.61');
  assert.equal(rateDollars(14173145n,rate,false),'$0.81');
  assert.equal(rateDollars(1000000000n,rate,false),'$57.35');
  assert.equal(rateDollars(0n,rate),'$0.00');
  assert.equal(rateDollars(1n,rate),'+<$0.01');
  assert.equal(rateDollars(1n,rate,false),'<$0.01');
  assert.equal(rateDollars(-1n,rate),'-<$0.01');
  assert.equal(rateDollars(-6144n,rate),'-<$0.01');
  assert.equal(rateDollars(-10686603n,rate),'-$0.61');
  assert.equal(rateDollars(1234567890123n,'57350000',false),'$70,802.47');
  // A different rate changes the figure; a missing or unusable one gives no dollars rather than a guess.
  assert.equal(rateDollars(10686603n,'100000000'),'+$1.07');
  for(const bad of [null,undefined,'','0','1.5','abc'])assert.equal(rateDollars(10686603n,bad),'');
  // marginDollars refuses an old rate; the recording's own rate is old and still works through rateDollars.
  assert.equal(marginDollars(10686603n,{solUsdMicros:rate,solUsdAt:recording.solUsd.at},Date.parse(recording.solUsd.at)+24*3600*1000),'');
  const clear=summarizeChecks(recordedItems(recording)).clear;
  const dollars=clear.map(i=>rateDollars(i.lamports!,rate));
  assert.deepEqual(dollars,['+$0.58','+$0.05','+$0.03','+$0.01']);
});

test('sourceClosed subtracts the account deposit, and the stored rows show the verdict the model computes',()=>{
  const terms={...legs(1200000,1190000),accountDepositLamports:'1000000'};
  // The swap returned the deposit inside the wallet change. Counting it again would turn a loss into a win.
  assert.equal(simulatedAdvantage(terms,{status:'passed',solChangeLamports:'1100000',sourceClosed:true}),100000n);
  assert.equal(simulatedAdvantage(terms,{status:'passed',solChangeLamports:'900000',sourceClosed:true}),-100000n);
  assert.equal(simulatedAdvantage(terms,{status:'passed',solChangeLamports:'900000'}),900000n);
  const closed=checkItem({key:'c',mint:'c',check:{terms,simulation:{status:'passed',solChangeLamports:'900000',sourceClosed:true}}});
  const open=checkItem({key:'o',mint:'o',check:{terms,simulation:{status:'passed',solChangeLamports:'900000'}}});
  assert.equal(closed.verdict,'burn');
  assert.equal(closed.lamports,-100000n);
  assert.equal(open.lamports,900000n);
  for(const row of recording.rows){
    // The stored preview is the API response, unchanged, so the model reads every field it reads on the live page.
    assert.ok(row.preview.simulation.status);
    const item=recordedItems({...recording,rows:[row]})[0];
    assert.equal(item.verdict,shownVerdict(row.preview.terms,row.preview.simulation));
    assert.equal(item.lamports,item.verdict==='unknown'||item.verdict==='failed'?null:simulatedAdvantage(row.preview.terms,row.preview.simulation));
  }
  const items=recordedItems(recording);
  assert.deepEqual(items.map(i=>i.verdict),recording.rows.map(r=>shownVerdict(r.preview.terms,r.preview.simulation)));
});

test('the data source named is the one the market read used',()=>{
  assert.equal(providerLabel('geckoterminal'),'GeckoTerminal');
  assert.equal(providerLabel('coingecko'),'CoinGecko');
  const g=checkItem({key:'g',mint:'g',priceUsd:null,provider:'geckoterminal',check:{terms:legs(7000,7000),simulation:simPassed(1000)}});
  assert.match(checkReason(g),/^GeckoTerminal had no reported token price./);
  assert.doesNotMatch(checkReason(g),/CoinGecko/);
  assert.equal(recordedItems(recording).every(i=>i.provider==='CoinGecko'),true);
});

test('provider text loses direction marks, zero-width characters and control characters',()=>{
  assert.equal(cleanName('A\u061cB\u200bC\u200eD\u200fE\ufeffF\u202eG\u0007H'),'ABCDEFGH');
  assert.equal(cleanName('\u200b\u200f'),null);
  assert.equal(cleanName(null),null);
  assert.equal(cleanName('x'.repeat(60))?.length,40);
});

test('the sale figure leaves out other accounts\' refunds and deposits, and uses the wallet change only when no other account moved',()=>{
  const terms=legs(1100000,1000000);
  const base={status:'passed' as const,solChangeLamports:'1500000'};
  assert.equal(simulatedAdvantage(terms,base),1500000n-5000n+5000n);
  assert.equal(simulatedAdvantage(terms,{...base,saleSolChangeLamports:'150000'}),150000n);
  assert.deepEqual(simulationExtras(base),[]);
  const lines=simulationExtras({...base,otherAccountsRefundLamports:'1350000',otherAccountsDepositLamports:'2090000'});
  assert.equal(lines.length,2);
  assert.match(lines[0],/refund 0\.00135 SOL from a separate account in your name.*isn't counted/);
  assert.doesNotMatch(lines[0],/pump/);
  assert.match(lines[1],/put 0\.00209 SOL into a new account in your name that you can close later.*isn't counted as a cost/);
  assert.match(simulationExtras({...base,otherAccountsRefundLamports:'1350000',otherAccountsRefundPump:true})[0],/from your pump\.fun volume account/);
});

// Market questions (build K2). The fixtures below are scan rows with only the fields the questions read.
const qBase={mint:'M',amount:'50',decimals:0,status:'sellable' as const,transfer:{kind:'ok'},pools:{kind:'live'},trades:{kind:'recent'},purchase:{kind:'unknown'},costMicros:null};
function qRow(address:string,price:string|null,reserve:string|null,markUsd:string|null,bidUsd:string|null,{bid='10000',mint='M',purchase={kind:'unknown'},available=true}:{bid?:string|null;mint?:string;purchase?:{kind:string};available?:boolean}={}):Row{
  return {...qBase,address,mint,purchase,quote:bid===null?{kind:'no_route'}:{kind:'unknown',outLamports:bid},
    marketComparison:{...scanComparison,sourceAccount:address,mint,amountRaw:'50',market:{...scanComparison.market,available,priceUsd:price,indexedPoolReservesUsd:reserve},markUsd,bidUsd}} as unknown as Row;
}
const rates=(at:string,micros='57350000')=>({solUsdMicros:micros,solUsdAt:at});

test('the recorded no-price and small-market questions give the right subsets, order and totals',()=>{
  const chips=recordedChips(recording);
  assert.deepEqual(chips.map(c=>[c.scope,c.count]),[['all',7],['no_price',7],['small',2]]);
  const all=summarizeChecks(recordedItems(recording));
  const noPrice=recordedItems(recording,'no_price'),small=recordedItems(recording,'small');
  assert.equal(noPrice.length,7);
  // Independent of the helpers: the stored reserves.
  const reserve=(r:typeof recording.rows[number])=>Number((r.row.marketComparison as MarketComparison).market.indexedPoolReservesUsd);
  const byHand=recording.rows.filter(r=>reserve(r)<500).map(r=>r.row.address).sort();
  assert.equal(byHand.length,2);
  assert.deepEqual(small.map(i=>i.key).sort(),byHand);
  assert.equal(summarizeChecks(noPrice).total,all.total);
  assert.equal(summarizeChecks(noPrice).clear.length,4);
  const s=summarizeChecks(small);
  assert.equal(s.checked,2);assert.equal(s.clear.length,1);assert.equal(s.notAhead.length,1);
  assert.equal(s.total,s.clear[0].lamports);
  assert.ok(s.total<all.total);
  // The question changes the order of the rows, highest bid first, not the stored order.
  assert.notDeepEqual(noPrice.map(i=>i.key),recordedItems(recording).map(i=>i.key));
  const bidOf=(key:string)=>BigInt(recording.rows.find(r=>r.row.address===key)!.preview.terms.quote.outLamports);
  assert.deepEqual(noPrice.map(i=>i.key),[...noPrice.map(i=>i.key)].sort((x,y)=>bidOf(x)>bidOf(y)?-1:bidOf(x)<bidOf(y)?1:0));
  assert.equal(resultHeadline('small',s.checked,s.clear.length),'Of 2 balances with under $500 in pools, 1 was worth a second look.');
  assert.equal(resultHeadline('no_price',7,4),'Of 7 balances with no reported price, 4 were worth a second look.');
  assert.equal(resultHeadline('small',2,0),'None of the 2 balances with under $500 in pools showed a clear benefit from selling.');
  assert.equal(resultHeadline('all',7,4),'4 balances were worth a second look.');
  // Every recorded row says why it is there, and the two facts stay separate.
  assert.match(checkReason(small.find(i=>i.clear)!),/no reported token price\. CoinGecko showed under \$500 in pools\./);
});

test('chip counts overlap and are never unique balances; each question needs evidence',()=>{
  const both=qRow('both',null,'100',null,'1'),priceOnly=qRow('price-only',null,'900',null,'1'),smallOnly=qRow('small-only','1','100','1','1'),
    wide=qRow('wide','1','900','1','2.5'),narrow=qRow('narrow','1','900','1','0.5'),near=qRow('near','1','900','1','1.99'),bought=qRow('bought','1','900','1','1',{mint:'B'}),
    noBuyer=qRow('no-buyer',null,'100',null,null,{bid:null}),outage=qRow('outage',null,'100',null,'1',{available:false});
  const rows=[both,priceOnly,smallOnly,wide,narrow,near,bought,noBuyer,outage];
  const info=new Map([['B',{latestAt:'2026-12-01T00:00:00Z'}]]);
  const chips=marketChips(rows,info);
  const count=(scope:string)=>chips.find(c=>c.scope===scope)?.count;
  assert.equal(count('no_price'),2);       // both, price-only. Not the outage, which is unknown. Not the balance without a buyer.
  assert.equal(count('small'),2);          // both, small-only
  assert.equal(count('differs'),2);        // wide (2.5x), narrow (0.5x). 1.99x is not enough.
  assert.equal(count('bought'),1);
  assert.ok(count('no_price')!+count('small')!>new Set(rows.filter(r=>rowReasons(r).some(x=>x==='no_price'||x==='small')&&r.quote.outLamports).map(r=>r.address)).size,'overlap is visible');
  assert.deepEqual(marketChips([smallOnly]).map(c=>c.scope),['all','small']);
  assert.deepEqual(marketChips([outage,noBuyer]).map(c=>c.scope),['all']);
  assert.equal(marketChips([]).length,1);
  // The question selects and orders: bids high to low, then address. "differs" leads with the widest gap.
  assert.deepEqual(rankBatchCandidates(rows,'no_price').map(r=>r.address),['both','price-only']);
  assert.deepEqual(rankBatchCandidates(rows,'differs',info).map(r=>r.address),['wide','narrow']);
  assert.deepEqual(rankBatchCandidates(rows,'small').map(r=>r.address),['both','small-only']);
  assert.deepEqual(rankBatchCandidates(rows,'bought',info).map(r=>r.address),['bought']);
  assert.deepEqual(rankBatchCandidates(rows,'bought').map(r=>r.address),[]);
  assert.notDeepEqual(rankBatchCandidates(rows,'all').map(r=>r.address),rankBatchCandidates(rows,'differs').map(r=>r.address));
});

test('a CoinGecko timeout is market unknown, never no price',()=>{
  const outage=qRow('o',null,null,null,'1',{available:false}),noPrice=qRow('p',null,'900',null,'1'),noRecord=qRow('n',null,'900',null,'1');
  assert.deepEqual(rowReasons(outage),['market_unknown']);
  assert.deepEqual(rowReasons(noPrice),['no_price']);
  // A response for another account or balance is not this account's market read.
  assert.deepEqual(rowReasons({...noRecord,amount:'51'}),['market_unknown']);
  assert.deepEqual(exitMarketReasons({...unpriced,available:false}),['market_unknown']);
  assert.deepEqual(exitMarketReasons(unpriced),['no_price']);
  assert.deepEqual(exitMarketReasons({...unpriced,reserveUsd:'499.99'}),['no_price','small']);
  assert.deepEqual(exitMarketReasons({...priced,reserveUsd:'499.99',markMicros:'1000000',bidMicros:'400000'}),['small','differs']);
  assert.deepEqual(exitMarketReasons({...priced,markMicros:'1000000',bidMicros:'1999999'}),[]);
  assert.deepEqual(exitMarketReasons({...priced,markMicros:'1000000',bidMicros:'2000000'}),['differs']);
  const down=scanDecision({terms,simulation:pass,market:{...unpriced,available:false}},outage);
  assert.deepEqual(down.reasons,['market_unknown']);
  assert.equal(down.reasons.includes('no_price'),false);
  const item=checkItem({key:'o',mint:'o',priceUsd:undefined,check:{terms:{...legs(7000,7000)},simulation:simPassed(1000)},reasons:down.reasons});
  assert.equal(item.priced,null);
  assert.equal(summarizeChecks([item]).unpriced,0);
  assert.match(checkReason(item),/could not be read, so the market comparison is unknown/);
  assert.doesNotMatch(checkReason(item),/no reported token price/);
  // The five "nothing known" cases read differently.
  const texts=[marketReasonText.no_price,marketReasonText.market_unknown,marketReasonText.small,marketReasonText.no_route,marketReasonText.differs];
  assert.equal(new Set(texts).size,5);
  assert.deepEqual(rowReasons(qRow('r','1','900','1',null,{bid:null})),['no_route']);
});

test('a stale or missing SOL/USD rate turns the dollar thresholds off and keeps the SOL figures',()=>{
  const now=Date.parse('2026-12-13T13:00:00Z');
  const fresh=rates('2026-12-13T12:56:00Z'),stale=rates('2026-12-13T12:40:00Z'),future=rates('2026-12-13T13:05:00Z');
  const state=(r:ReturnType<typeof rates>|null)=>minDifferenceOptions(r,now).map(o=>o.id+':'+(o.disabled?'off':'on'));
  assert.deepEqual(state(fresh),['any:on','0.10:on','0.50:on','1:on']);
  for(const bad of [stale,future,null,rates('2026-12-13T12:56:00Z','0'),{solUsdMicros:null,solUsdAt:null}])assert.deepEqual(state(bad),['any:on','0.10:off','0.50:off','1:off']);
  for(const id of ['0.10','0.50','1'] as const)assert.equal(minDifferenceLamports(id,stale,now),null);
  assert.equal(minDifferenceLamports('any',stale,now),null);
  // Exact lamports: ceil(micro-dollars x 1e9 / micro-dollars per SOL).
  assert.equal(minDifferenceLamports('0.10',fresh,now),(100000n*1000000000n+57349999n)/57350000n);
  assert.equal(minDifferenceLamports('0.10',fresh,now),1743679n+1n);
  assert.equal(minDifferenceLamports('1',fresh,now),17436792n);
  // The SOL amounts are untouched whatever the rate.
  const items=[sell('a',1000),sell('b',5000)];
  assert.equal(summarizeChecks(items,minDifferenceLamports('1',stale,now)).total,6000n);
  assert.equal(summarizeChecks(items).total,6000n);
});

test('the personal threshold hides only clear sells below it, by exact lamports, and keeps uncertain and not-ahead groups',()=>{
  const items=[sell('low',1743679),sell('edge',1743680),sell('high',9000000),
    sell('depends',5000000,-1),checkItem({key:'burn',mint:'b',priceUsd:null,check:{terms:legs(7000,7000),simulation:simPassed(-1000)}}),checkItem({key:'nb',mint:'n',state:'no_route'})];
  const none=summarizeChecks(items);
  assert.deepEqual(none.clear.map(i=>i.key),['high','edge','low']);
  assert.equal(none.belowThreshold.length,0);
  const min=minDifferenceLamports('0.10',rates('2026-12-13T12:56:00Z'),Date.parse('2026-12-13T13:00:00Z'))!;
  assert.equal(min,1743680n);
  const s=summarizeChecks(items,min);
  assert.deepEqual(s.clear.map(i=>i.key),['high','edge']);
  assert.deepEqual(s.belowThreshold.map(i=>i.key),['low']);
  assert.equal(s.total,9000000n+1743680n);
  assert.equal(s.checked,6);
  assert.deepEqual(s.uncertain.map(i=>i.key),['depends']);
  assert.deepEqual(s.notAhead.map(i=>i.key).sort(),['burn','nb']);
  // Nothing is lost: every item is in exactly one group.
  assert.equal(s.clear.length+s.belowThreshold.length+s.uncertain.length+s.notAhead.length,items.length);
  // A threshold above every clear result hides them all but still shows the uncertain item.
  const high=summarizeChecks(items,10n**9n);
  assert.equal(high.clear.length,0);assert.equal(high.belowThreshold.length,3);assert.equal(high.total,0n);assert.equal(high.leader,null);assert.deepEqual(high.uncertain.map(i=>i.key),['depends']);
});

test('the recorded example under the $0.10, $0.50 and $1 thresholds',()=>{
  const asOf=Date.parse(recording.solUsd.at),r=rates(recording.solUsd.at,recording.solUsd.micros);
  const run=(id:'any'|'0.10'|'0.50'|'1')=>summarizeChecks(recordedItems(recording),minDifferenceLamports(id,r,asOf));
  assert.deepEqual([run('any'),run('0.10'),run('0.50'),run('1')].map(s=>[s.clear.length,s.belowThreshold.length]),[[4,0],[1,3],[1,3],[0,4]]);
  // The stored leader is worth about $0.58 at the stored rate, so $0.50 keeps one and $1 keeps none.
  assert.equal(run('0.50').leader?.lamports,10070373n);
  assert.equal(rateDollars(10070373n,recording.solUsd.micros),'+$0.58');
  assert.equal(run('1').uncertain.length+run('1').notAhead.length,3);
});

test('a positive quote with a non-positive minimum is "the final price could change the answer"',()=>{
  const t={...legs(46000,1000)},sim=simPassed(40000);
  const answer=exitAnswer(t,sim);
  assert.equal(answer.verdict,'depends');
  assert.equal(answer.headline,'The final price could change the answer.');
  const item=checkItem({key:'d',mint:'d',priceUsd:null,check:{terms:t,simulation:sim}});
  assert.equal(item.verdict,'depends');assert.equal(item.clear,false);
  const s=summarizeChecks([item],1n);
  assert.deepEqual(s.uncertain.map(i=>i.key),['d']);assert.equal(s.total,0n);
  assert.equal(checkLabel.depends,'The final price could change the answer');
});

test('a failed simulation is never a clear sell, whatever the quote or the threshold',()=>{
  const item=checkItem({key:'f',mint:'f',priceUsd:null,check:{terms:legs(900000,900000),simulation:{status:'failed' as const}}});
  assert.equal(item.verdict,'failed');assert.equal(item.clear,false);assert.equal(item.lamports,null);
  for(const min of [null,0n,1n])assert.deepEqual(summarizeChecks([item],min).notAhead.map(i=>i.key),['f']);
  assert.equal(summarizeChecks([item]).total,0n);
  assert.equal(scanDecision({terms:legs(900000,900000) as never,simulation:{status:'failed'},market:unpriced}).verdict,'failed');
});

test('a changed balance, account or mint invalidates the earlier comparison',()=>{
  const row={address:'A',mint:'M',amount:'50'};
  assert.equal(comparisonCurrent(row,{source:'A',mint:'M',amount:'50'}),true);
  assert.equal(comparisonCurrent(row,{source:'A',mint:'M',amount:'51'}),false);
  assert.equal(comparisonCurrent(row,{source:'B',mint:'M',amount:'50'}),false);
  assert.equal(comparisonCurrent(row,{source:'A',mint:'N',amount:'50'}),false);
  assert.equal(comparisonCurrent(row,undefined),false);
  assert.equal(comparisonCurrent(undefined,{source:'A',mint:'M',amount:'50'}),false);
});

test('purchase history without account reconciliation makes no exact-account claim',()=>{
  const info=new Map([['M',{latestAt:'2026-12-01T00:00:00Z'}]]);
  const row=qRow('A','1','900','1','1'),confirmed=qRow('A','1','900','1','1',{purchase:{kind:'purchased'}});
  assert.equal(boughtKind(row,info),'mint');
  assert.equal(boughtKind(row,null),null);
  assert.equal(boughtKind(confirmed,null),'confirmed');
  assert.match(boughtText('mint'),/not confirmed/);
  assert.doesNotMatch(boughtText('mint'),/exact account/);
  assert.match(boughtText('confirmed'),/exact account was confirmed/);
  const item=checkItem({key:'A',mint:'M',priceUsd:'1',check:{terms:legs(7000,7000),simulation:simPassed(1000)},reasons:rowReasons(row,info),bought:boughtKind(row,info)});
  assert.match(checkReason(item),/This account's purchase is not confirmed\./);
  assert.doesNotMatch(checkReason(item),/exact account was confirmed/);
  const d=readDiscovery({wallet:'W',tokenAccounts:6280,rows:[row],discovery:{kind:'purchased',purchasedMints:[{mint:'M',latestAt:'2026-12-01T00:00:00Z',trades:1}],accountsMatched:1,accountsReturned:1,windowDays:90,historyComplete:true,unavailable:null,reconciledAccounts:[]}},'W')!;
  assert.deepEqual([...d.mints.keys()],['M']);
  assert.match(discoveryNote(d),/No account's purchase was confirmed/);
  assert.match(discoveryNote({...d,reconciledAccounts:['A']}),/1 account has a confirmed purchase/);
  assert.equal(readDiscovery({wallet:'W',rows:[],discovery:null},'W'),null);
  assert.equal(readDiscovery({wallet:'X',rows:[],discovery:{kind:'purchased',purchasedMints:[]}},'W'),null);
  assert.match(discoveryNote({...d,unavailable:'Purchase history is not enabled on this server.'}),/^Purchase history is unknown: /);
});

test('a wallet with more than eight accounts never reads as fully covered',()=>{
  assert.equal(coverageLine(8,6280),'8 of 6,280 accounts loaded');
  assert.equal(coverageLine(8,8),'All 8 accounts loaded');
  assert.equal(coverageLine(3,null),'3 accounts loaded');
  assert.doesNotMatch(coverageLine(8,6280),/\ball\b|whole|every/i);
  const d=readDiscovery({wallet:'W',tokenAccounts:6280,rows:[],discovery:{kind:'purchased',purchasedMints:[],accountsMatched:12,accountsReturned:8,windowDays:90,historyComplete:false,unavailable:null,reconciledAccounts:[]}},'W')!;
  const note=discoveryNote(d);
  assert.match(note,/The 8 most recently bought of 12 matching accounts were loaded/);
  assert.match(note,/last 90 days, which may be incomplete/);
  assert.match(note,/of 6,280 token accounts, not at every account in the wallet/);
});
import * as ui from '../ui/model.ts';
test('a minimum that hides clear sells is named in the headline instead of claiming nothing was ahead',()=>{
  assert.equal(ui.resultHeadline('all',2,0,'$0.50',1),'No balance met your $0.50 minimum.');
  assert.equal(ui.resultHeadline('small',2,0,'$0.50',1),'Of 2 balances with under $500 in pools, none met your $0.50 minimum.');
  assert.equal(ui.resultHeadline('all',3,1,'$0.10',2),'1 balance was worth a second look at your $0.10 minimum.');
  // Nothing hidden, or no minimum: the plain wording stays.
  assert.equal(ui.resultHeadline('all',2,0,'$0.50',0),'No balance showed a clear benefit from selling.');
  assert.equal(ui.resultHeadline('all',2,0,null,0),'No balance showed a clear benefit from selling.');
});
test('no-route and unchecked results keep their market and purchase reasons',()=>{
  const noRoute=ui.checkItem({key:'a',mint:'M',priceUsd:null,provider:'coingecko',state:'no_route',reasons:['no_route','no_price'],bought:'mint'});
  assert.match(ui.checkReason(noRoute),/^CoinGecko had no reported token price\. .*purchase is not confirmed\. No buyer was found for the whole balance\.$/);
  const unchecked=ui.checkItem({key:'b',mint:'M',priceUsd:undefined,state:'unchecked',reasons:['market_unknown']});
  assert.match(ui.checkReason(unchecked),/could not be read, so the market comparison is unknown\. This balance could not be checked\.$/);
});
test('the default chip only says "with a buyer" when every listed balance has one',()=>{
  const row=(id:string,out:string|null,kind='quoted'):Row=>({address:id,mint:id,amount:'1',decimals:6,quote:{kind,outLamports:out},
    marketComparison:{sourceAccount:id,mint:id,amountRaw:'1',market:{source:'coingecko',at:marketAt,available:true,priceUsd:'1',indexedPoolReservesUsd:'900',volume24hUsd:null,lastTradeAt:null},
      bid:{kind,outLamports:out,at:bidAt},solUsd:null,observationGapMs:0,markUsd:'5',bidUsd:null,agreement:'unknown',relation:null}}) as unknown as Row;
  assert.equal(ui.marketChips([row('a','1000')])[0].label,'All with a buyer');
  const mixed=ui.marketChips([row('a','1000'),row('b',null,'no_route')])[0];
  assert.equal(mixed.label,'All worth a look');
  assert.equal(mixed.count,2);
});
test('result rows show a separate refund the sale would trigger, and only then',()=>{
  const items=recordedItems(recording),buad=items.find(i=>i.mint.startsWith('Dw4Soe'))!;
  assert.deepEqual(buad.extras,['Selling would also trigger a 0.0013462 SOL refund from your pump.fun volume account. You can claim that refund without selling, so it isn\'t counted as this token\'s value.']);
  assert.equal(buad.verdict,'burn');
  const other=checkItem({key:'o',mint:'o',check:{terms:legs(9000,9000),simulation:{...simPassed(2000),otherAccountsRefundLamports:'682375',otherAccountsRefundPump:false}}});
  assert.match(other.extras[0],/^This sale would also refund 0\.000682375 SOL from a separate account in your name\./);
  assert.deepEqual(checkItem({key:'n',mint:'n',check:{terms:legs(9000,9000),simulation:simPassed(2000)}}).extras,[]);
  assert.deepEqual(checkItem({key:'f',mint:'f',check:{terms:legs(9000,9000),simulation:{status:'failed',reason:'x',otherAccountsRefundLamports:'1'} as never}}).extras,[]);
});
