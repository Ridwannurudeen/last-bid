import assert from 'node:assert/strict';
import {test} from 'node:test';
import {hash,SOL,TOKEN,USDC} from '../../src/core.ts';
import {GET} from '../app/api/feed/mint/[mint]/route.ts';
import {projectMintObservation,recordMintObservation} from '../lib/server/mint-feed.ts';

const now=Date.parse('2026-12-11T09:00:00.000Z');
const owner='1'.repeat(31)+'7';
const source='SysvarC1ock11111111111111111111111111111111';
const origin='https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/'+USDC;
const poolUrl=origin+'/pools?page=1';
const activityUrl=origin+'/trades?trading_period=7d&include_anomalous=true';
const call=(mint:string,headers?:HeadersInit)=>GET(new Request('http://localhost/api/feed/mint/'+mint,{headers}),{params:Promise.resolve({mint})});

function evidence(when=now,amount='42'){
  const at=new Date(when).toISOString();
  return {schema:'last-bid-evidence/1',mode:'mainnet-readonly',wallet:owner,source,mint:USDC,amount,decimals:6,tokenProgram:TOKEN,checkedAt:at,
    transfer:{kind:'ok'},quote:{kind:'no_route',status:400,at,url:`https://api.jup.ag/swap/v2/order?inputMint=${USDC}&outputMint=${SOL}&amount=${amount}`},
    pools:{kind:'low',at,sources:[poolUrl],observed:[]},trades:{kind:'stale',at,sources:[activityUrl],latest:null},
    purchase:{source:'rpc_derived',signatures:['fixture-purchase']},providerPayload:{private:'fixture-provider-payload'}};
}

test('projects one scoped market observation without linking to the private evidence record',()=>{
  const original=evidence();
  const snapshot=projectMintObservation(original);
  assert(snapshot);
  const {observationHash,...body}=snapshot;
  assert.equal(observationHash,hash(body));
  assert.equal(body.balance.amountRaw,'42');
  assert.equal(body.balance.tokenProgram,TOKEN);
  assert.equal(body.route.verdict,'no_route');
  assert.equal(body.pools.verdict,'low');
  assert.equal(body.activity.verdict,'stale');
  assert.deepEqual(body.sourceUrls,[original.quote.url,poolUrl,activityUrl]);
  const serialized=JSON.stringify(snapshot);
  for(const secret of [owner,source,'fixture-purchase','fixture-provider-payload',hash(original)])assert.equal(serialized.includes(secret),false);
});

test('keeps malformed or unobserved evidence unknown and refuses fixture mode',()=>{
  const scoped=evidence();
  assert.equal(projectMintObservation({...scoped,mode:'devnet-fixture'}),null);
  assert.equal(projectMintObservation({...scoped,amount:'0'}),null);
  const malformed=projectMintObservation({...scoped,quote:{...scoped.quote,url:scoped.quote.url+'&unexpected=hidden'},
    pools:{...scoped.pools,at:null},trades:{kind:'stale',at:scoped.checkedAt,sources:[]}});
  assert(malformed);
  assert.equal(malformed.route.verdict,'unknown');
  assert.equal(malformed.pools.verdict,'unknown');
  assert.equal(malformed.activity.verdict,'unknown');
  assert.deepEqual(malformed.sourceUrls,[]);
  const zero=projectMintObservation({...scoped,quote:{...scoped.quote,kind:'dust',status:200,outLamports:'0',outMicros:'0'}});
  assert.equal(zero?.route.verdict,'unknown');
});

test('requires a valid reserve and terminal pool page before publishing stale activity',()=>{
  const scoped=evidence();
  const partial=projectMintObservation({...scoped,pools:{...scoped.pools,observed:[{address:source,reserveMicros:'1'}]}});
  assert.equal(partial?.pools.verdict,'unknown');
  assert.equal(partial?.activity.verdict,'unknown');
  const malformed=projectMintObservation({...scoped,pools:{...scoped.pools,observed:undefined}});
  assert.equal(malformed?.activity.verdict,'unknown');
  const shallow=projectMintObservation({...scoped,pools:{...scoped.pools,kind:'live',observed:[{address:source,reserveMicros:'1'}]}});
  assert.equal(shallow?.pools.verdict,'unknown');
  const reserve=projectMintObservation({...scoped,pools:{...scoped.pools,kind:'live',observed:[{address:source,reserveMicros:'100000000'}]}});
  assert.equal(reserve?.pools.verdict,'live');
});

test('prices positive SOL routes exactly, including rounded micros and the one-cent boundary',()=>{
  const scoped=evidence();
  const price={url:'https://pro-api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true',
    at:scoped.checkedAt,micros:'100000000'};
  const quote={...scoped.quote,status:200,price};
  const observe=(kind:string,outLamports:string,outMicros:string)=>
    projectMintObservation({...scoped,quote:{...quote,kind,outLamports,outMicros}});
  assert.equal(observe('dust','1','0')?.route.verdict,'sub_cent_route');
  assert.equal(observe('sellable','100000','10000')?.route.verdict,'sellable');
  assert.equal(observe('dust','100000','10000')?.route.verdict,'unknown');
  assert.equal(observe('sellable','100000','10001')?.route.verdict,'unknown');
});

test('GET returns the newest scoped observation, expires it, and limits the public process budget',async t=>{
  let timestamp=now;
  t.mock.method(Date,'now',()=>timestamp);
  assert.equal((await call('invalid-mint')).status,400);
  assert.equal((await call(USDC)).status,404);
  recordMintObservation(evidence(now-1_000));
  recordMintObservation(evidence(now-500,'43'));
  recordMintObservation(evidence(now-2_000,'99'));
  const response=await call(USDC);
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control')??'',/no-store/);
  assert.equal((await response.json()).balance.amountRaw,'43');
  timestamp+=11*60_000;
  assert.equal((await call(USDC)).status,404);
  for(let i=0;i<59;i++)assert.equal((await call(USDC)).status,404);
  const refusal=await call(USDC,{'x-forwarded-for':'192.0.2.1'});
  assert.equal(refusal.status,429);
  assert.equal(refusal.headers.get('retry-after'),'60');
});
