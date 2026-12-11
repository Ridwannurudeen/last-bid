import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Net} from '../../src/providers.ts';
import {inspectUpstreamBudget,upstreamBudget,upstreamPolicyConfigured} from '../lib/server/upstream-budget.ts';
import {isolatedRedis} from './redis-fixture.mts';

const env={NODE_ENV:'production',LAST_BID_KV_REST_URL:'https://upstream-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token',
  LAST_BID_MAINNET_RPC_PREVIEW_RPM:'2',LAST_BID_MAINNET_RPC_SALE_RPM:'3',LAST_BID_JUPITER_PREVIEW_RPM:'2',
  LAST_BID_JUPITER_SALE_RPM:'1',LAST_BID_DEVNET_RPC_RPM:'2'};
const rpc='https://rpc.example.test/mainnet',jup='https://api.jup.ag/swap/v2/order';

test('hosted policy rejects missing lanes, unsafe caps and unconfigured storage',async()=>{
  const signal=AbortSignal.timeout(1000);
  const noCall=async()=>assert.fail('provider budget transport called');
  assert(upstreamPolicyConfigured('mainnet-beta',env));
  assert(upstreamPolicyConfigured('devnet',env));
  for(const settings of [{LAST_BID_JUPITER_PREVIEW_RPM:'30'},{LAST_BID_MAINNET_RPC_SALE_RPM:'01'},{LAST_BID_KV_REST_URL:''},{JUPITER_API_KEY:'  '}]){
    const invalid={...env,...settings};
    assert(!upstreamPolicyConfigured('mainnet-beta',invalid));
    assert.equal(await upstreamBudget('mainnet-beta','preview',invalid,noCall)('rpc',signal,rpc),false);
  }
  assert.equal(await upstreamBudget('devnet','preview',{},noCall)('rpc',signal,rpc),true);
  assert.equal(await upstreamBudget('devnet','preview',{LAST_BID_ENABLE_MAINNET:'true'},noCall)('rpc',signal,rpc),false);
  for(const result of ['limited','unavailable',1]){
    assert.equal(await upstreamBudget('mainnet-beta','sale',env,async()=>Response.json({result}))('rpc',signal,rpc),false);
  }
  const guarded=upstreamBudget('mainnet-beta','sale',env,noCall);
  assert.equal(await guarded('rpc',signal,'http://rpc.example.test'),false);
  assert.equal(await guarded('rpc',signal,'https://user:pass@rpc.example.test'),false);
  assert.equal(await guarded('jupiter',signal,'https://redirect.example.test'),false);
});

test('network denies outbound calls before fetch and preserves other provider lanes',async()=>{
  const pro='https://pro-api.coingecko.com/api/v3/simple/price';
  const upstream:string[]=[],sent:string[]=[];
  const net=new Net({RPC_URL:rpc},async(url,init)=>{
    sent.push(String(url));assert.equal(init?.redirect,'error');return Response.json({});
  },undefined,async()=>true,async kind=>{upstream.push(kind);return kind==='rpc';});
  assert.equal((await net.json(jup)).status,429);
  assert.equal((await net.json(rpc)).status,200);
  assert.equal((await net.json(pro)).status,200);
  assert.deepEqual(upstream,['jupiter','rpc']);
  assert.deepEqual(sent,[rpc,pro]);
});

test('upstream inspection refuses invalid limits, aborted reads and malformed rolling counters',async()=>{
  const signal=AbortSignal.timeout(2000);
  let calls=0;
  const noRead=async()=>{calls++;return Response.json({result:[0,-2]});};
  await assert.rejects(inspectUpstreamBudget(AbortSignal.abort(),env,noRead));
  await assert.rejects(inspectUpstreamBudget(signal,{...env,LAST_BID_JUPITER_SALE_RPM:'0'},noRead));
  assert.equal(calls,0);
  const controller=new AbortController();
  await assert.rejects(inspectUpstreamBudget(controller.signal,env,async()=>{
    controller.abort();return Response.json({result:[0,-2]});
  }));
  for(const result of ['unavailable',{},[0],[0,-2,0],[1,-2],[0,-1],[0,-3],[0,61001],[-1,500],[1.5,500],['1',500],[10000,500]]){
    await assert.rejects(inspectUpstreamBudget(signal,env,async()=>Response.json({result})),/inspection is unavailable/);
  }
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('inspection counts only the rolling interval without pruning, admitting or extending any lane',{timeout:15000},async t=>{
  const {cli,command,redis}=await isolatedRedis(t);
  const signal=AbortSignal.timeout(10000);
  const quiet=await inspectUpstreamBudget(signal,env,redis);
  assert.equal(cli('DBSIZE'),'0');
  assert.deepEqual(quiet.rpc.preview,{windowUsed:0,windowLimit:2,windowMs:61000});
  assert.deepEqual(quiet.jupiter.sale,{windowUsed:0,windowLimit:1,windowMs:61000});
  let now=1796947199000;
  const transport:typeof fetch=async (_url,init)=>{
    const args=JSON.parse(String(init?.body)) as string[];
    const clock='tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)';
    assert(args[1].includes(clock));
    args[1]=args[1].replace(clock,String(now));
    return Response.json({result:command(...args)});
  };
  const inspect=()=>inspectUpstreamBudget(signal,env,transport);
  const preview=upstreamBudget('mainnet-beta','preview',env,transport),sale=upstreamBudget('mainnet-beta','sale',env,transport);
  assert(await preview('rpc',signal,rpc));assert(await sale('jupiter',signal,jup));
  now++;
  assert(await preview('rpc',signal,rpc));assert(await sale('rpc',signal,rpc));assert(await preview('jupiter',signal,jup));
  const lowered=await inspectUpstreamBudget(signal,{...env,LAST_BID_MAINNET_RPC_PREVIEW_RPM:'1'},transport);
  assert.deepEqual(lowered.rpc.preview,{windowUsed:2,windowLimit:1,windowMs:61000});
  assert.deepEqual(lowered.jupiter.sale,{windowUsed:1,windowLimit:1,windowMs:61000});
  const key='last-bid:v1:upstream:mainnet-beta:rpc:preview';
  const entries=cli('ZRANGE',key,'0','-1','WITHSCORES');
  cli('PEXPIRE',key,'30000');
  const expires=cli('PEXPIRETIME',key);
  now+=60999;
  const usage=await inspect();
  assert.deepEqual(usage.rpc.preview,{windowUsed:1,windowLimit:2,windowMs:61000});
  assert.deepEqual(usage.rpc.sale,{windowUsed:1,windowLimit:3,windowMs:61000});
  assert.deepEqual(usage.jupiter.preview,{windowUsed:1,windowLimit:2,windowMs:61000});
  assert.deepEqual(usage.jupiter.sale,quiet.jupiter.sale);
  assert.equal(cli('ZRANGE',key,'0','-1','WITHSCORES'),entries);
  assert.equal(cli('PEXPIRETIME',key),expires);
  now++;
  assert.deepEqual(await inspect(),quiet);
  assert.equal(cli('DBSIZE'),'4');
  cli('ZADD',key,String(now+1),'future');
  await assert.rejects(inspect(),/inspection is unavailable/);
  cli('ZREM',key,'future');
  cli('PERSIST',key);
  await assert.rejects(inspect(),/inspection is unavailable/);
  cli('PEXPIRE',key,'90000');
  await assert.rejects(inspect(),/inspection is unavailable/);
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('real Redis enforces lane isolation and an exact rolling buffer',{timeout:15000},async t=>{
  const {cli,command}=await isolatedRedis(t);
  const signal=AbortSignal.timeout(10000);
  let time=1796947199000;
  const transport:typeof fetch=async (_url,init)=>{
    const args=JSON.parse(String(init?.body)) as string[];
    const clock='tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)';
    assert(args[1].includes(clock));
    args[1]=args[1].replace(clock,String(time));
    return Response.json({result:command(...args)});
  };
  const preview=upstreamBudget('mainnet-beta','preview',env,transport),sale=upstreamBudget('mainnet-beta','sale',env,transport);
  assert.equal((await Promise.all(Array.from({length:8},()=>preview('jupiter',signal,jup)))).filter(Boolean).length,2);
  assert.equal(await sale('jupiter',signal,jup),true);
  assert.equal(await sale('jupiter',signal,jup),false);
  assert.equal(await preview('rpc',signal,rpc),true);
  time+=60000;
  assert.equal(await preview('jupiter',signal,jup),false);
  time+=1000;
  assert.equal(await preview('jupiter',signal,jup),true);
  const devPreview=upstreamBudget('devnet','preview',env,transport),devSale=upstreamBudget('devnet','sale',env,transport);
  assert.equal(await devPreview('rpc',signal,rpc),true);
  assert.equal(await devSale('rpc',signal,rpc),true);
  assert.equal(await devPreview('rpc',signal,rpc),false);
  cli('PERSIST','last-bid:v1:upstream:devnet:rpc');
  time+=61000;
  assert.equal(await devSale('rpc',signal,rpc),false,'a nonexpiring counter is unexpected shared state');
});
