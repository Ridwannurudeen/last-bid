import assert from 'node:assert/strict';
import {test} from 'node:test';
import {TOKEN,TOKEN22,USDC} from '../../src/core.ts';
import {previewAllowance} from '../lib/server/preview-budget.ts';

test('wallet and IP each admit a burst of eight, then refill one admission after four seconds',t=>{
  let now=40_000;
  t.mock.method(Date,'now',()=>now);
  const wallet='wallet-a',ip='192.0.2.1',otherIp='2001:db8::1';
  for(let i=0;i<8;i++)assert.equal(previewAllowance(wallet,ip),true);
  assert.equal(previewAllowance(wallet,otherIp),false,'changing IP does not bypass the wallet budget');
  assert.equal(previewAllowance('wallet-b',ip),false,'changing wallet does not bypass the IP budget');
  now+=3999;
  assert.equal(previewAllowance(wallet,ip),false);
  now++;
  assert.equal(previewAllowance(wallet,ip),true);
  assert.equal(previewAllowance(wallet,ip),false);
  for(let i=0;i<8;i++)assert.equal(previewAllowance('wallet-b',otherIp),true,'refusals do not charge either budget');
  assert.equal(previewAllowance('wallet-b',otherIp),false);
});

test('a missing or invalid proxy IP shares a bounded fallback across wallets',t=>{
  t.mock.method(Date,'now',()=>100_000);
  for(let i=0;i<8;i++)assert.equal(previewAllowance('fallback-'+i,i%2===0?null:'invalid-'+i),true);
  assert.equal(previewAllowance('fallback-new',null),false);
  assert.equal(previewAllowance('fallback-new','192.0.2.2, 192.0.2.3'),false);
  assert.equal(previewAllowance('fallback-new','192.0.2.4'),true);
});

test('the exit endpoint meters real preview requests separately from order admission and identifies no route',async t=>{
  t.mock.method(Date,'now',()=>200_000);
  const env=process.env;
  process.env={};
  t.after(()=>{process.env=env;});
  const wallet='11111111111111111111111111111111',source=TOKEN22;
  let quotes=0;
  const transport:typeof fetch=async (input,init)=>{
    const url=new URL(String(input));
    if(url.hostname==='api.jup.ag'){
      assert.equal(url.searchParams.get('taker'),wallet);
      quotes++;
      return Response.json({errorCode:'NO_ROUTES_FOUND'},{status:400});
    }
    assert.equal(JSON.parse(String(init?.body)).method,'getAccountInfo');
    return Response.json({result:{value:{owner:TOKEN,lamports:2039280,data:{parsed:{info:{owner:wallet,mint:USDC,state:'initialized',tokenAmount:{amount:'1000',decimals:3}}}}}}});
  };
  t.mock.method(globalThis,'fetch',transport);
  const {POST}=await import('../app/api/exit/route.ts');
  const request=(step:string,target=wallet)=>POST(new Request('https://last-bid.test/api/exit',{
    method:'POST',headers:{'x-real-ip':'192.0.2.5'},body:JSON.stringify({step,wallet:target,source}),
  }));
  assert.equal((await request('preview','invalid-wallet')).status,400);
  const message='No sale route was returned for this full balance.';
  for(let i=0;i<8;i++){
    const response=await request('preview');
    assert.equal(response.status,409);
    assert.deepEqual(await response.json(),{error:message,code:'NO_SALE_ROUTE'});
  }
  assert.equal((await request('preview')).status,429);
  const order=await request('order');
  assert.equal(order.status,409);
  assert.deepEqual(await order.json(),{error:message});
  assert.equal((await request('order')).status,429);
  assert.equal(quotes,9);
});

test('Jupiter throttling reaches auto-check as HTTP 429 even with a non-JSON response',async t=>{
  const env=process.env;
  process.env={};
  t.after(()=>{process.env=env;});
  const wallet=TOKEN22,source=USDC;
  let quotes=0;
  t.mock.method(globalThis,'fetch',async(input:RequestInfo|URL)=>{
    if(new URL(String(input)).hostname==='api.jup.ag'){
      quotes++;
      return new Response('slow down',{status:429});
    }
    return Response.json({result:{value:{owner:TOKEN,lamports:2039280,data:{parsed:{info:{owner:wallet,mint:USDC,state:'initialized',tokenAmount:{amount:'1000',decimals:3}}}}}}});
  });
  const {POST}=await import('../app/api/exit/route.ts');
  const response=await POST(new Request('https://last-bid.test/api/exit',{
    method:'POST',headers:{'x-real-ip':'192.0.2.6'},body:JSON.stringify({step:'preview',wallet,source}),
  }));
  assert.equal(quotes,1);
  assert.equal(response.status,429);
  assert.match((await response.json()).error,/Jupiter/);
});
