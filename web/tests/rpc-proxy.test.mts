import test from 'node:test';
import assert from 'node:assert/strict';
import {rpcProxy} from '../lib/server/rpc-proxy.ts';

test('the mainnet RPC proxy forwards only the calls the sale flow needs',async()=>{
  const sent:string[]=[];
  const upstream=(async (_:unknown,init:{body:string})=>{sent.push(JSON.parse(init.body).method);return Response.json({jsonrpc:'2.0',id:1,result:'ok'});}) as unknown as typeof fetch;
  const call=(body:unknown)=>rpcProxy(new Request('http://127.0.0.1/api/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),'https://rpc.example',upstream);
  for(const method of ['getGenesisHash','simulateTransaction','sendTransaction','getSignatureStatuses']){
    const r=await call({jsonrpc:'2.0',id:1,method,params:[]});
    assert.equal(r.status,200);
    assert.deepEqual(await r.json(),{jsonrpc:'2.0',id:1,result:'ok'});
  }
  for(const body of [{jsonrpc:'2.0',id:1,method:'getProgramAccounts',params:[]},[{jsonrpc:'2.0',id:1,method:'getGenesisHash'}],{jsonrpc:'2.0',id:1}]){
    assert.equal((await call(body)).status,400);
  }
  assert.deepEqual(sent,['getGenesisHash','simulateTransaction','sendTransaction','getSignatureStatuses']);
});
