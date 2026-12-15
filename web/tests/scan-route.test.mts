import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {SOL,TOKEN,TOKEN22,USDC} from '../../src/core.ts';
import {scanQuery} from '../lib/server/scan-query.ts';
import {recordedItems,summarizeChecks,type RecordedCheck} from '../ui/model.ts';
import recording from '../ui/recorded-check.json' with {type:'json'};

const wallet='Be24Gbf5KisDk1LcWWZsBn8dvB816By7YzYF5zWZnRR6';
const q=(query:string)=>scanQuery(new URLSearchParams(query));
test('scan query: unknown discovery modes and discovery with a cursor are rejected',()=>{
  assert.deepEqual(q('wallet='+wallet+'&discover=other'),{error:'Unknown discovery mode.'});
  assert.deepEqual(q('wallet='+wallet+'&discover=purchased&cursor='+wallet),{error:'Purchase discovery does not use a page cursor.'});
  assert.deepEqual(q('wallet='+wallet+'&cursor=nope'),{error:'Invalid wallet page cursor.'});
  assert.deepEqual(q('wallet='+wallet+'&discover='),{error:'Unknown discovery mode.'});
});
test('scan query: plain pages, cursor pages and purchase discovery pass',()=>{
  assert.deepEqual(q('wallet='+wallet),{cursor:null,discover:null});
  assert.deepEqual(q('wallet='+wallet+'&cursor='+wallet),{cursor:wallet,discover:null});
  assert.deepEqual(q('wallet='+wallet+'&discover=purchased'),{cursor:null,discover:'purchased'});
});

test('live scan and recorded example behave correctly when providers are interrupted',async t=>{
  const env=process.env;
  process.env={};
  t.after(()=>{process.env=env;});
  // The route's extensionless market import is resolved by Next during normal use.
  const hook=registerHooks({resolve(source,context,next){
    return next(source==='../../../lib/server/market'?source+'.ts':source,context);
  }});
  const {GET}=await import('../app/api/scan/route.ts').finally(()=>hook.deregister());
  const sources=[SOL,TOKEN22].sort();
  let owner=wallet,calls=0,deadline=new AbortController();
  let phase:'empty'|'inventory-timeout'|'early-timeout'|'partial-timeout'|'provider-down'='empty';
  const timeout=AbortSignal.timeout;
  t.mock.method(AbortSignal,'timeout',(ms:number)=>ms===42_000?deadline.signal:timeout(ms));
  const expire=()=>deadline.abort(new DOMException('Fixture request expired','TimeoutError'));
  const transport:typeof fetch=async (input,init)=>{
    calls++;
    const url=new URL(String(input));
    if(url.hostname==='api.geckoterminal.com'){
      if(phase==='early-timeout')expire();
      init?.signal?.throwIfAborted();
      return Response.json({},{status:503});
    }
    if(url.hostname==='api.jup.ag'){
      if(phase==='partial-timeout')expire();
      init?.signal?.throwIfAborted();
      throw new DOMException('Fixture provider expired','TimeoutError');
    }
    const {method,params}=JSON.parse(String(init?.body));
    assert.equal(method,'getTokenAccountsByOwner');
    assert.equal(params[0],owner);
    const program=params[1].programId;
    if(phase==='inventory-timeout'&&program===TOKEN22)expire();
    init?.signal?.throwIfAborted();
    const value=phase==='empty'||program!==TOKEN?[]:sources.map(pubkey=>({pubkey,account:{owner:TOKEN,
      lamports:2039280,data:{parsed:{info:{owner,mint:USDC,state:'initialized',tokenAmount:{amount:'42',decimals:0}}}}}}));
    return Response.json({result:{value}});
  };
  t.mock.method(globalThis,'fetch',transport);
  const request=(target:string,cursor?:string)=>{
    owner=target;
    deadline=new AbortController();
    const params=new URLSearchParams({wallet:target});
    if(cursor)params.set('cursor',cursor);
    return GET(new Request('https://last-bid.test/api/scan?'+params));
  };

  await t.test('empty inventory is successful after both token programs respond',async()=>{
    const response=await request(wallet);
    assert.equal(response.status,200);
    const result=await response.json();
    assert.deepEqual(result.rows,[]);
    assert.equal(result.tokenAccounts,0);
    assert.equal(result.complete,true);
    assert.equal(calls,2);
  });

  await t.test('expiry during one inventory provider request makes holdings unknown',async()=>{
    phase='inventory-timeout';
    const response=await request(USDC);
    assert.equal(response.status,503);
    const result=await response.json();
    assert.match(result.error,/try again/i);
    assert.equal(Object.hasOwn(result,'tokenAccounts'),false);
  });

  await t.test('expiry before the first row returns a retryable failure and does not cache empty holdings',async()=>{
    phase='early-timeout';
    const response=await request(TOKEN);
    assert.equal(response.status,503);
    assert.match((await response.json()).error,/try again/i);
    phase='provider-down';
    const retry=await request(TOKEN);
    assert.equal(retry.status,200);
    const result=await retry.json();
    assert.equal(result.complete,true);
    assert.equal(result.tokenAccounts,2);
    assert.deepEqual(result.rows.map((row:{amount:string;quote:{kind:string}})=>[row.amount,row.quote.kind]),[['42','unknown'],['42','unknown']]);
  });

  await t.test('partial scan keeps verified holdings, coverage, and its resume cursor',async()=>{
    phase='partial-timeout';
    const response=await request(TOKEN22);
    assert.equal(response.status,200);
    const result=await response.json();
    assert.equal(result.complete,false);
    assert.deepEqual(result.incomplete,{reason:'interrupted',retryable:true});
    assert.equal(result.scanned,1);
    assert.equal(result.tokenAccounts,2);
    assert.equal(result.nextCursor,sources[0]);
    assert.deepEqual(result.rows.map((row:{address:string;amount:string})=>[row.address,row.amount]),[[sources[0],'42']]);
    assert.ok(result.notes.some((note:string)=>/interrupted/.test(note)));

    phase='provider-down';
    const next=await request(TOKEN22,result.nextCursor);
    assert.equal(next.status,200);
    const rest=await next.json();
    assert.equal(rest.nextCursor,null);
    assert.deepEqual(rest.rows.map((row:{address:string})=>row.address),[sources[1]]);
  });

  await t.test('the shipped small-market example still shows the paired outcomes during an outage',async()=>{
    phase='early-timeout';
    assert.equal((await request(SOL)).status,503);
    const before=calls;
    const result=summarizeChecks(recordedItems(recording as RecordedCheck,'small'));
    assert.equal(result.checked,2);
    assert.deepEqual(result.clear.map(row=>row.name),['Stockcat']);
    assert.deepEqual(result.notAhead.map(row=>row.name),['people out of resources']);
    assert.equal(calls,before);
  });
});
