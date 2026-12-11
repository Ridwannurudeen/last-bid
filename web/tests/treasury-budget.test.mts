import assert from 'node:assert/strict';
import {test} from 'node:test';
import {changeTreasuryPolicy,initializeTreasuryLedger,inspectTreasuryLedger,reserveTreasury,treasuryLimits} from '../lib/server/treasury-budget.ts';
import {isolatedRedis} from './redis-fixture.mts';

const program='Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt';
const env={LAST_BID_KV_REST_URL:'https://treasury-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token',
  LAST_BID_MAX_SALE_PRICE_LAMPORTS:'5000',LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS:'50000',LAST_BID_DAILY_NEW_MINTS:'4'};
const offer={program,price:2000n,lamports:5500n,newMints:1,expiry:1796900000n};
const proposed={price:4000n,debit:11000n,mints:2n};
const key='last-bid:v1:mainnet-budget:'+program;
function clockTransport(command:(...args:string[])=>unknown,now:()=>number):typeof fetch{
  return async (_url,init)=>{
    const args=JSON.parse(String(init?.body)) as string[];
    // Keep the reservation script intact except for its clock input.
    const redisClock="redis.call('TIME')[1]";
    assert(args[1].includes(redisClock));
    args[1]=args[1].replace(redisClock,String(now()));
    return Response.json({result:command(...args)});
  };
}
test('treasury reservation passes only canonical terms to the program ledger',async()=>{
  assert.deepEqual(treasuryLimits(env),{price:5000n,debit:50000n,mints:4n});
  const admit=await reserveTreasury(offer,AbortSignal.timeout(1000),env,async(url,init)=>{
    assert.equal(url,env.LAST_BID_KV_REST_URL);
    assert.equal(init?.redirect,'error');
    const [command,script,...args]=JSON.parse(String(init?.body));
    assert.equal(command,'EVAL');
    assert.match(script,/redis.call\('TIME'\)/);
    assert.deepEqual(args,['1','last-bid:v1:mainnet-budget:'+program,'5000','50000','4','2000','5500','1','1796900000']);
    return Response.json({result:'reserved'});
  });
  assert.equal(admit,'reserved');
});

test('malformed operator limits, slippage of the request deadline and over-budget offers cannot reserve',async()=>{
  const noCall=async()=>assert.fail('redis was contacted');
  for(const price of ['', '0','01','-1','1e3','9007199254740992','50001']){
    const context={...env,LAST_BID_MAX_SALE_PRICE_LAMPORTS:price};
    assert.equal(treasuryLimits(context),null);
    assert.equal(await reserveTreasury(offer,AbortSignal.timeout(1000),context,noCall),'unavailable');
  }
  for(const x of [{price:5001n},{lamports:50001n},{newMints:5}]){
    assert.equal(await reserveTreasury({...offer,...x},AbortSignal.timeout(1000),env,noCall),'limited');
  }
  assert.equal(await reserveTreasury(offer,AbortSignal.abort(),env,noCall),'unavailable');
  const abort=new AbortController();
  assert.equal(await reserveTreasury(offer,abort.signal,env,async()=>{
    abort.abort();
    return Response.json({result:'reserved'});
  }),'unavailable');
});

test('Redis errors and ambiguous responses fail closed',async()=>{
  for(const response of [{result:'limited'},{result:'unavailable'},{result:'OK'},{error:'script failed'}]){
    const result=await reserveTreasury(offer,AbortSignal.timeout(1000),env,async()=>Response.json(response));
    assert.equal(result,'result' in response&&response.result==='limited'?'limited':'unavailable');
  }
  const result=await reserveTreasury(offer,AbortSignal.timeout(1000),env,async()=>Response.json({result:'reserved'},{status:503}));
  assert.equal(result,'unavailable');
});

test('inspection rejects reservations that could not come from the ledger',async()=>{
  for(const result of [[1,0,1,0,0],[1,1,0,2,0],[1,1,1,0,1],[0,0,0,0,0],[1,50001,0,0,0],[1,100,5,0,0]]){
    await assert.rejects(inspectTreasuryLedger(program,AbortSignal.timeout(1000),env,async()=>Response.json({result})),/inspection is unavailable/);
  }
});

test('treasury policy changes reject invalid terms, stale replies and impossible reservations',async()=>{
  const noCall=async()=>assert.fail('redis was contacted');
  const signal=AbortSignal.timeout(1000);
  for(const delta of [{price:0n},{mints:-1n},{price:11001n},{debit:9007199254740992n}]){
    await assert.rejects(changeTreasuryPolicy(program,{...proposed,...delta},false,signal,env,noCall),/Invalid proposed/);
  }
  await assert.rejects(changeTreasuryPolicy(program,treasuryLimits(env)!,true,signal,env,noCall),/unchanged/);
  await assert.rejects(changeTreasuryPolicy(program,proposed,true,AbortSignal.abort(),env,noCall),/approved Mainnet/);
  const reply=['checked',key,'4000','11000','2',1,5500,1,0,0];
  for(const result of [null,'applied',reply.slice(0,-1),[...reply,0],['applied',...reply.slice(1)],
    ['checked','other',...reply.slice(2)],['checked',key,'5000',...reply.slice(3)],
    [...reply.slice(0,5),0,0,0,0,0],[...reply.slice(0,5),1,11001,1,0,0],[...reply.slice(0,5),1,100,1,101,0]]){
    await assert.rejects(changeTreasuryPolicy(program,proposed,false,signal,env,async()=>Response.json({result})),/could not be verified/);
  }
  const abort=new AbortController();
  await assert.rejects(changeTreasuryPolicy(program,proposed,false,abort.signal,env,async()=>{
    abort.abort();
    return Response.json({result:reply});
  }),/could not be verified/);
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('real Redis refuses a different issuer policy and never adopts an unverified ledger',{timeout:15000},async t=>{
  const {cli,redis}=await isolatedRedis(t);
  const signal=AbortSignal.timeout(10000);
  const expiry=BigInt(cli('TIME').split('\n')[0])+180n;
  const reserve=(worker:typeof env)=>reserveTreasury({...offer,expiry},signal,worker,redis);
  const initialize=(worker:typeof env)=>initializeTreasuryLedger(program,signal,worker,redis);
  const unchanged=async (worker:typeof env)=>{
    const before=cli('HGETALL',key);
    assert.equal(await reserve(worker),'unavailable');
    await assert.rejects(inspectTreasuryLedger(program,signal,worker,redis),/inspection is unavailable/);
    await assert.rejects(initialize(worker),/initialization could not be verified/);
    for(const apply of [false,true])await assert.rejects(changeTreasuryPolicy(program,proposed,apply,signal,worker,redis),/could not be verified/);
    assert.equal(cli('HGETALL',key),before);
  };
  for(const apply of [false,true])await assert.rejects(changeTreasuryPolicy(program,proposed,apply,signal,env,redis),/could not be verified/);
  assert.equal(cli('EXISTS',key),'0');
  assert.equal(await initialize(env),'initialized');
  assert.equal(await reserve(env),'reserved');
  for(const policy of [
    {LAST_BID_MAX_SALE_PRICE_LAMPORTS:'6000'},
    {LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS:'75000'},
    {LAST_BID_DAILY_NEW_MINTS:'5'},
    {LAST_BID_MAX_SALE_PRICE_LAMPORTS:'4000'},
  ])await unchanged({...env,...policy});
  assert.equal(cli('HMGET',key,'maxPrice','maxDebit','maxNew'),'5000\n50000\n4');
  assert.equal(await initialize(env),'exists');
  assert.equal(await reserve(env),'reserved');
  assert.equal(cli('HMGET',key,'debit','new'),'11000\n2');
  cli('HSET',key,'maxPrice','05000');
  await unchanged(env);
  cli('HSET',key,'maxPrice','5000','new','02');
  await unchanged(env);
  cli('HSET',key,'new','2','debit','50001');
  await unchanged(env);
  cli('HSET',key,'debit','11000','unexpected','0');
  await unchanged(env);
  cli('HDEL',key,'unexpected','maxDebit');
  await unchanged(env);
  cli('HDEL',key,'maxPrice','maxNew');
  assert.equal(cli('HLEN',key),'5');
  await unchanged(env);
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('real Redis carries an inclusive midnight reservation into the next day',{timeout:15000},async t=>{
  const {cli,command}=await isolatedRedis(t);
  const context={...env,LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS:'11000',LAST_BID_DAILY_NEW_MINTS:'2'};
  const midnight=1796947200;
  assert.equal(midnight%86400,0);
  let time=midnight-60;
  const transport=clockTransport(command,()=>time);
  const reserve=(expiry:number)=>reserveTreasury({...offer,expiry:BigInt(expiry)},AbortSignal.timeout(1000),context,transport);
  const inspect=()=>inspectTreasuryLedger(program,AbortSignal.timeout(1000),context,transport);
  assert.equal(await reserve(midnight),'unavailable','missing ledger may mean a lost reservation history');
  await assert.rejects(inspect(),/inspection is unavailable/);
  const initialize=()=>initializeTreasuryLedger(program,AbortSignal.timeout(1000),context,transport);
  assert.equal(await initialize(),'initialized');
  assert.equal(await reserve(midnight),'reserved');
  assert.equal(await initialize(),'exists','initialization cannot reset existing spend');
  assert.equal(cli('HMGET',key,'debit','nextDebit'),'5500\n5500');
  time=midnight;
  const stale={...context,LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS:'12000'};
  const before=cli('HGETALL',key);
  assert.equal(await reserveTreasury({...offer,expiry:BigInt(midnight+180)},AbortSignal.timeout(1000),stale,transport),'unavailable');
  assert.equal(cli('HGETALL',key),before,'a stale worker cannot move the day or consume the carry');
  assert.deepEqual(await inspect(),{day:midnight/86400,debit:5500,mints:1,nextDebit:0,nextMints:0});
  assert.equal(cli('HGET',key,'day'),String(midnight/86400-1));
  assert.equal(cli('HMGET',key,'debit','nextDebit'),'5500\n5500','inspection never rolls the ledger forward');
  assert.equal(await reserve(midnight+180),'reserved');
  assert.equal(await reserve(midnight+180),'limited');
  assert.equal(cli('HMGET',key,'debit','new','nextDebit','nextNew'),'11000\n2\n0\n0');
  cli('EXPIRE',key,'120');
  await assert.rejects(changeTreasuryPolicy(program,proposed,true,AbortSignal.timeout(1000),context,transport),/could not be verified/);
  await assert.rejects(initialize(),/initialization could not be verified/);
  await assert.rejects(inspect(),/inspection is unavailable/);
  assert.equal(await reserve(midnight+180),'unavailable');
  cli('DEL',key);
  cli('HSET',key,'unknown-field','1');
  await assert.rejects(initialize(),/initialization could not be verified/);
  assert.equal(cli('HGETALL',key),'unknown-field\n1');
  assert.equal(await reserve(midnight+180),'unavailable');
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('only one treasury policy change wins and a rollover preserves the live carry',{timeout:15000},async t=>{
  const {cli,command}=await isolatedRedis(t);
  const midnight=1796947200;
  let time=midnight-60;
  const transport=clockTransport(command,()=>time);
  const signal=AbortSignal.timeout(10000);
  const reserve=(expiry:number,worker=env)=>reserveTreasury({...offer,expiry:BigInt(expiry)},signal,worker,transport);
  const change=(policy:typeof proposed,apply:boolean,worker=env)=>changeTreasuryPolicy(program,policy,apply,signal,worker,transport);
  assert.equal(await initializeTreasuryLedger(program,signal,env,transport),'initialized');
  assert.equal(await reserve(midnight-1),'reserved');
  const reduced={price:3000n,debit:5500n,mints:1n};
  assert.equal((await change(reduced,false)).status,'checked');
  assert.equal(await reserve(midnight),'reserved');
  const current={day:midnight/86400-1,debit:11000,mints:2,nextDebit:5500,nextMints:1};
  const before=cli('HGETALL',key);
  await assert.rejects(change(reduced,true),/below active reservations/);
  for(const policy of [{...proposed,debit:10999n},{...proposed,mints:1n}]){
    for(const apply of [false,true])await assert.rejects(change(policy,apply),/below active reservations/);
  }
  assert.deepEqual(await change(proposed,false),{status:'checked',...current});
  assert.equal(cli('HGETALL',key),before);
  const attempts=await Promise.allSettled([change(proposed,true),change({...proposed,price:3500n},true)]);
  assert.equal(attempts.filter(x=>x.status==='rejected').length,1);
  const winner=attempts.findIndex(x=>x.status==='fulfilled');
  assert.deepEqual(attempts[winner],{status:'fulfilled',value:{status:'applied',...current}});
  const active={...env,LAST_BID_MAX_SALE_PRICE_LAMPORTS:winner===0?'4000':'3500',
    LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS:'11000',LAST_BID_DAILY_NEW_MINTS:'2'};
  assert.equal(await reserve(midnight),'unavailable');
  assert.equal(await reserve(midnight,active),'limited');
  assert.deepEqual(await inspectTreasuryLedger(program,signal,active,transport),current);
  time=midnight;
  const carried={day:midnight/86400,debit:5500,mints:1,nextDebit:0,nextMints:0};
  const priorDay=cli('HGETALL',key);
  await assert.rejects(change({...reduced,debit:5499n},true,active),/below active reservations/);
  assert.deepEqual(await change(reduced,false,active),{status:'checked',...carried});
  assert.equal(cli('HGETALL',key),priorDay);
  assert.deepEqual(await change(reduced,true,active),{status:'applied',...carried});
  assert.equal(cli('HMGET',key,'day','debit','new','nextDebit','nextNew'),[carried.day,5500,1,0,0].join('\n'));
  const updated={...env,LAST_BID_MAX_SALE_PRICE_LAMPORTS:'3000',LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS:'5500',LAST_BID_DAILY_NEW_MINTS:'1'};
  assert.deepEqual(await inspectTreasuryLedger(program,signal,updated,transport),carried);
  assert.equal(await reserve(midnight+180,updated),'limited');
  const raised=treasuryLimits(env)!;
  assert.deepEqual(await change(raised,true,updated),{status:'applied',...carried});
  assert.equal(await reserve(midnight+180),'reserved');
  assert.equal(await reserve(midnight+180,updated),'unavailable');
  time+=86400;
  assert.deepEqual(await change(reduced,true),{status:'applied',day:time/86400,debit:0,mints:0,nextDebit:0,nextMints:0});
  assert.equal(await reserve(time+180,updated),'reserved');
});
