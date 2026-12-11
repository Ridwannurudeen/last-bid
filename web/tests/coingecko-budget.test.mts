import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isolatedRedis} from './redis-fixture.mts';
import {Net} from '../../src/providers.ts';
import {coingeckoBudget,inspectCoingeckoBudget} from '../lib/server/coingecko-budget.ts';

const env={LAST_BID_KV_REST_URL:'https://quota-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token'};
const pro='https://pro-api.coingecko.com/api/v3/simple/price';
test('hosted workers share the preview budget without using sale capacity',async()=>{
  const counts=new Map<string,number>();
  const redis=async (url:string|URL|Request,init?:RequestInit)=>{
    assert.equal(url,env.LAST_BID_KV_REST_URL);
    assert.equal(init?.redirect,'error');
    const [command,script,numKeys,key,credits,capacity,ttl,limit]=JSON.parse(String(init?.body));
    assert.equal(command,'EVAL');
    assert.match(script,/SET.*PX/);
    assert.equal(numKeys,'2');
    assert.equal(credits,'{'+key+'}:credits');
    assert.equal(limit,'200000');
    assert.equal(ttl,'60000');
    const before=counts.get(key)??0;
    if(before>=Number(capacity))return Response.json({result:'limited'});
    counts.set(key,before+1);
    return Response.json({result:'allowed'});
  };
  const a=coingeckoBudget('preview',env,redis),b=coingeckoBudget('preview',env,redis);
  assert.equal((await Promise.all(Array.from({length:110},(_,i)=>(i%2?a:b)(AbortSignal.timeout(1000))))).filter(Boolean).length,100);
  assert(await coingeckoBudget('sale',env,redis)(AbortSignal.timeout(1000)));
  assert.deepEqual([...counts.values()],[100,1]);
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('real Redis reserves both limits atomically and retires only expired days',{timeout:15000},async t=>{
  const {cli,redis}=await isolatedRedis(t);
  const preview=coingeckoBudget('preview',env,redis),sale=coingeckoBudget('sale',env,redis);
  const minute='last-bid:v1:coingecko:preview',credits='{'+minute+'}:credits';
  const today=Math.floor(Number(cli('TIME').split('\n')[0])/86400);
  const signal=AbortSignal.timeout(10000);
  cli('HSET',credits,String(today-32),'100',String(today-31),'199999');
  assert(await preview(signal));
  assert.equal(cli('HGET',credits,String(today)),'1');
  assert.equal(cli('HLEN',credits),'2');
  assert(Number(cli('TTL',credits))>31*86400);
  assert.equal(await preview(signal),false);
  assert.equal(cli('GET',minute),'1');
  assert(await sale(signal));
  cli('DEL',minute);
  assert.equal(await preview(signal),false);
  cli('HDEL',credits,String(today-31));
  cli('SET',minute,'100','PX','60000');
  assert.equal(await preview(signal),false);
  assert.equal(cli('HGET',credits,String(today)),'1');
  cli('DEL',minute);
  cli('HSET',credits,String(today),'-1');
  assert.equal(await preview(signal),false);
  cli('DEL',credits);
  cli('HSET',credits,'-1','1');
  assert.equal(await preview(signal),false);
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('read-only provider counters distinguish quiet expiry, a full lane and broken TTL',{timeout:15000},async t=>{
  const {cli,redis}=await isolatedRedis(t);
  const signal=AbortSignal.timeout(10000);
  const inspect=()=>inspectCoingeckoBudget(signal,env,redis);
  const quiet=await inspect();
  assert.equal(quiet.sale.creditsObserved,false);
  assert.equal(quiet.sale.windowResetMs,null);
  const window='last-bid:v1:coingecko:preview',credits='{'+window+'}:credits';
  const today=Math.floor(Number(cli('TIME').split('\n')[0])/86400);
  cli('HSET',credits,String(today-32),'400',String(today-31),'200000');
  cli('EXPIRE',credits,'2764800');
  cli('SET',window,'100','PX','60000');
  const {preview,sale}=await inspect();
  assert.equal(preview.windowUsed,100);
  assert.equal(preview.creditsUsed,200000);
  assert.equal(preview.creditsObserved,true);
  assert(preview.windowResetMs!==null&&preview.windowResetMs>0);
  assert.deepEqual(sale,quiet.sale);
  assert.equal(cli('HLEN',credits),'2','inspection does not prune expired days');
  cli('PERSIST',window);
  await assert.rejects(inspect(),/inspection is unavailable/);
  cli('EXPIRE',window,'60');
  cli('DEL',credits);
  await assert.rejects(inspect(),/inspection is unavailable/);
});

test('hosted quota errors or expiry block credentialed requests before fetch',async()=>{
  for(const body of [{result:'limited'},{error:'script failed'},{result:1}]){
    const budget=coingeckoBudget('preview',env,async()=>Response.json(body));
    const net=new Net({COINGECKO_API_KEY:'fixture'},async()=>assert.fail('provider called'),undefined,budget);
    assert.equal((await net.json(pro)).status,429);
  }
  const hosted=coingeckoBudget('preview',{VERCEL:'1'},async()=>assert.fail('redis called without config'));
  assert.equal(await hosted(AbortSignal.timeout(1000)),false);
  assert.equal(await coingeckoBudget('preview',{NODE_ENV:'production'})(AbortSignal.timeout(1000)),false);
  const timeout=AbortSignal.abort();
  assert.equal(await coingeckoBudget('preview',env,async()=>assert.fail('redis called for aborted request'))(timeout),false);
  assert.equal(await coingeckoBudget('preview',{})(AbortSignal.timeout(1000)),true);
});

test('inspection rejects impossible provider counters returned by the envelope',async()=>{
  for(const result of [[1,60001,1,1000],[1,40,0,-2],[0,-2,1,2764800001],[9,1,2,9000]]){
    await assert.rejects(inspectCoingeckoBudget(AbortSignal.timeout(1000),env,async()=>Response.json({result})),/inspection is unavailable/);
  }
});

test('provider quota preserves ordinary RPC and uses a no-redirect credential boundary',async()=>{
  const calls:string[]=[];
  let allowed=0;
  const net=new Net({},async (url,init)=>{
    calls.push(String(url));
    if(url===pro)assert.equal(init?.redirect,'error');
    return Response.json({data:[]});
  },undefined,async()=>{allowed++;return true;});
  const rpc='https://api.mainnet-beta.solana.com';
  assert.equal((await net.json(rpc)).status,200);
  assert.equal((await net.json(pro,{redirect:'follow'})).status,200);
  assert.deepEqual(calls,[rpc,pro]);
  assert.equal(allowed,1);
});
