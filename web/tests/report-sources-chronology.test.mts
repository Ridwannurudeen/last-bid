import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SOL,TOKEN,USDC} from '../../src/core.ts';
import type {ChainReceipt,DisposalReceipt} from '../../src/report.ts';
import {estimatedBasis} from '../lib/server/exit-fiat.ts';
import {MarketSources,selectPrice} from '../lib/server/report-sources.ts';

const wallet='11111111111111111111111111111111';
const soldAt='2024-12-31T23:59:00.000Z';
const receipt:DisposalReceipt={kind:'jupiter-exit',cluster:'mainnet-beta',signature:'5'.repeat(88),swapSignature:'6'.repeat(88),
  wallet,source:TOKEN,mint:USDC,amount:'1000',decimals:3,evidenceHash:'a'.repeat(64),
  swap:{at:soldAt,feeLamports:'5000',solChangeLamports:'100000'},
  close:{at:'2025-01-01T00:01:00.000Z',feeLamports:'5000',solChangeLamports:'2034280'},netSolChangeLamports:'2134280'};
const priorBuy={tx_hash:'7'.repeat(88),tx_from_address:wallet,from_token_address:SOL,to_token_address:USDC,
  from_token_amount:'0.01',to_token_amount:'1',block_timestamp:'2024-12-01T10:00:00.000Z',block_number:100,
  is_anomalous:false,volume_in_usd:'2'};
const priorEstimate={usdMicros:'2000000',acquiredAt:'2024-12-01',allocations:[{signature:priorBuy.tx_hash,amount:'1000'}]};

function marketHistory(trades:typeof priorBuy[],requests:string[]=[]){
  return new MarketSources('fixture-key',async url=>{
    requests.push(url);
    const u=new URL(url);
    if(u.pathname.endsWith('/trades')){
      const from=Number(u.searchParams.get('from'))*1000,to=Number(u.searchParams.get('to'))*1000+999;
      const rows=trades.filter(x=>{const at=Date.parse(x.block_timestamp);return at>=from&&at<=to;});
      return Response.json({data:rows.map(attributes=>({attributes})),meta:{next_cursor:null}});
    }
    return Response.json({});
  },async()=>true);
}

test('wallet estimates query history ending at the disposal and exclude subsequent purchases',async()=>{
  const requests:string[]=[];
  const laterBuy={...priorBuy,tx_hash:'8'.repeat(88),block_timestamp:'2025-01-01T00:00:00.000Z',volume_in_usd:'90'};
  const market=marketHistory([priorBuy,laterBuy],requests);
  assert.deepEqual(await market.walletEstimate(receipt,3,'usd'),priorEstimate);
  const ranges=requests.filter(url=>url.includes('/trades')).map(url=>new URL(url));
  assert.equal(ranges.length,3);
  assert.equal(Math.max(...ranges.map(url=>Number(url.searchParams.get('to')))),Date.parse(soldAt)/1000);
});

test('equivalent provider timestamps keep the same intervening disposal and replacement purchase',async()=>{
  for(const suffix of ['.000Z','+00:00','.000000Z']){
    const sale={...priorBuy,tx_hash:'8'.repeat(88),from_token_address:USDC,to_token_address:SOL,
      from_token_amount:'1',to_token_amount:'0.01',block_timestamp:'2024-12-10T10:00:00'+suffix,block_number:200};
    const replacement={...priorBuy,tx_hash:'9'.repeat(88),block_timestamp:'2024-12-20T10:00:00'+suffix,
      volume_in_usd:'9',block_number:300};
    assert.deepEqual(await marketHistory([priorBuy,sale,replacement]).walletEstimate(receipt,3,'usd'),
      {usdMicros:'9000000',acquiredAt:'2024-12-20',allocations:[{signature:replacement.tx_hash,amount:'1000'}]},suffix);
  }
});

test('trades with an impossible date, missing offset or sub-millisecond precision make the basis unknown',async()=>{
  for(const block_timestamp of ['2024-11-31T11:00:00.000Z','2024-12-10T11:00:00','2024-12-10T11:00:00.000001Z']){
    const undatableTrade={...priorBuy,tx_hash:'8'.repeat(88),block_timestamp};
    assert.equal(await marketHistory([priorBuy,undatableTrade]).walletEstimate(receipt,3,'usd'),null,block_timestamp);
  }
});

test('wallet estimate histories are scoped independently for disposals of the same wallet',async()=>{
  const requests:string[]=[];
  const market=marketHistory([priorBuy],requests);
  assert.ok(await market.walletEstimate(receipt,3,'usd'));
  const earlier={...receipt,swap:{...receipt.swap,at:'2024-11-30T12:00:00.000Z'}};
  assert.equal(await market.walletEstimate(earlier,3,'usd'),null);
  assert.equal(requests.filter(url=>url.includes('/trades')).length,6);
});

test('an unknown disposal timestamp cannot produce an estimate or query wallet history',async()=>{
  const requests:string[]=[];
  const market=marketHistory([priorBuy],requests);
  assert.equal(await market.walletEstimate({...receipt,swap:{...receipt.swap,at:null}},3,'usd'),null);
  assert.deepEqual(requests,[]);
});

test('an independently observed same-mint trade at disposal time has unknown ordering',async()=>{
  for(const block_timestamp of [soldAt,'2024-12-31T23:59:00+00:00','2024-12-31T23:59:00.000000Z','2025-01-01T00:59:00+01:00']){
    const purchase={...priorBuy,tx_hash:'8'.repeat(88),block_timestamp,block_number:999};
    assert.equal(await marketHistory([priorBuy,purchase]).walletEstimate(receipt,3,'usd'),null,block_timestamp);
  }
  const purchase={...priorBuy,block_timestamp:soldAt,block_number:999};
  const knownDisposal={...purchase,tx_hash:receipt.swapSignature,from_token_address:USDC,to_token_address:SOL};
  assert.deepEqual(await marketHistory([priorBuy,knownDisposal]).walletEstimate(receipt,3,'usd'),
    priorEstimate);
});

test('provider trades after the cutoff in the same queried second are excluded',async()=>{
  const purchase={...priorBuy,tx_hash:'8'.repeat(88),block_timestamp:'2025-01-01T00:59:00.001000+01:00',block_number:999};
  assert.deepEqual(await marketHistory([priorBuy,purchase]).walletEstimate(receipt,3,'usd'),
    priorEstimate);
});

test('stored lotDates cannot hide subsequent purchases behind an earlier acquisition summary',()=>{
  for(const lotDates of [['2025-01-01T00:00:00.000Z'],[soldAt],['invalid'],[null]]){
    const order={costBasis:{walletEstimate:{amount:'1000',costMicros:'2000000',acquisitionDate:'2024-12-01',lotDates}}};
    assert.equal(estimatedBasis(receipt,order),null);
  }
});

test('stored estimate lot collections reject malformed entries even with a valid summary date',()=>{
  for(const lots of [[null],[false],['invalid'],[[]]]){
    const order={costBasis:{walletEstimate:{amount:'1000',costMicros:'2000000',acquisitionDate:'2024-12-01',lots}}};
    assert.equal(estimatedBasis(receipt,order),null);
  }
});

test('stored estimates reject impossible dates, later lots and missing disposal chronology',()=>{
  const order=(walletEstimate:Record<string,unknown>)=>({costBasis:{walletEstimate:{amount:'1000',costMicros:'2000000',...walletEstimate}}});
  assert.equal(estimatedBasis(receipt,order({acquisitionDate:'2024-02-30'})),null);
  assert.equal(estimatedBasis(receipt,order({acquisitionDate:'2025-01-01'})),null);
  assert.equal(estimatedBasis(receipt,order({acquisitionDate:'2024-12-01',lots:[{acquiredAt:'2025-01-01T00:00:00.000Z'}]})),null);
  assert.equal(estimatedBasis({...receipt,swap:{...receipt.swap,at:null}},order({acquisitionDate:'2024-12-01'})),null);
  assert.equal(estimatedBasis(receipt,order({})),null);
  assert.deepEqual(estimatedBasis(receipt,order({acquisitionDate:'2024-12-01'})),{usdMicros:'2000000',acquiredAt:'2024-12-01'});
});

test('stored fully dated lots preserve an unknown aggregate acquisition date',()=>{
  const order={costBasis:{walletEstimate:{amount:'1000',costMicros:'2000000',lots:[
    {acquiredAt:'2024-11-01T00:00:00.000Z'},{acquiredAt:'2024-12-01T00:00:00.000Z'},
  ]}}};
  assert.deepEqual(estimatedBasis(receipt,order),{usdMicros:'2000000',acquiredAt:null});
});

test('historical references accept the 90-minute boundary and reject older or future observations',()=>{
  const at=Date.parse(soldAt),url='https://pro-api.coingecko.com/api/v3/coins/solana/market_chart/range';
  assert.equal(selectPrice({prices:[[at-90*60_000,200]]},url,at)?.priceMicros,'200000000');
  assert.equal(selectPrice({prices:[[at-90*60_000-1,200],[at+1,300]]},url,at),null);
});

test('pool history remains unavailable when the disposal timestamp is unknown',async()=>{
  let calls=0;
  const market=new MarketSources('fixture-key',async()=>{calls++;return Response.json({});},async()=>true);
  const chain={soldAt:null,mint:USDC} as unknown as ChainReceipt;
  const result=await market.pool(chain,{pools:{observed:[{address:TOKEN}]}},[]);
  assert.equal(result.status,'unavailable');
  assert.equal(calls,0);
});
