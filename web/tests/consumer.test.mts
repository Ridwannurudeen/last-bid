import assert from 'node:assert/strict';
import test from 'node:test';
import {evidenceView,exitAnswer,marketRule,scanDecision,summarizeScanDecisions,type MarketComparison} from '../ui/model.ts';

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
  assert.deepEqual(summarizeScanDecisions(rows),{worthless:3,sell:1,margin:32000n,failedValuable:1,notChecked:2,marketUnknown:1});
  assert.deepEqual(rows[1],{market:'valuable',verdict:'failed',margin:null});
  assert.equal(rows[3].verdict,'sell');
});

test('all unavailable stays unknown, and fees, missing deltas and fill-dependent returns cannot make the total',()=>{
  assert.deepEqual(summarizeScanDecisions([scanDecision(),scanDecision({terms,simulation:unavailable,market:down})]),
    {worthless:0,sell:0,margin:null,failedValuable:0,notChecked:2,marketUnknown:1});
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
