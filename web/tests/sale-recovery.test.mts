import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EXIT_KEY} from '../ui/journey.ts';
import {connectChain} from '../ui/wallet.ts';
import {rpcProxy} from '../lib/server/rpc-proxy.ts';

const page=readFileSync(new URL('../ui/workbench.tsx',import.meta.url),'utf8');
const wallet='A'.repeat(44),signature='S'.repeat(88),other='B'.repeat(44);
const swap={wallet,swapSignature:signature},receipt={...swap,receiptSignature:'R'.repeat(88)};
const native={kind:'sale' as const,wallet,cluster:'devnet' as const,signature,lastValidBlockHeight:123,
  items:[{row:{address:other,mint:wallet,amount:'1',decimals:0},summary:{priceLamports:'100',feeLamports:'1',rentRefundLamports:'2',networkFeeLamports:'3'},evidenceHash:'a'.repeat(64)}],remaining:[]};

function browser(){
  const data=new Map<string,string>();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>data.set(key,value),removeItem:(key:string)=>data.delete(key)
  }});
  Object.defineProperty(globalThis,'window',{configurable:true,value:new EventTarget()});
  return data;
}

test('concurrent tabs reserve once before relay and a stale tab cannot replace or clear a receipt',async()=>{
  assert.match(page,/await updateSale\(null,recoveryRecord[\s\S]*?await sendReviewed/);
  const {updateSale}=await import('../ui/sale-recovery.ts');
  const data=browser();
  const results=await Promise.allSettled([swap,native].map(x=>updateSale(null,JSON.stringify(x))));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.deepEqual(JSON.parse(data.get(EXIT_KEY)!),swap);
  await assert.rejects(updateSale({...swap,wallet:other},null));
  await assert.rejects(updateSale({...swap,swapSignature:receipt.receiptSignature},null));
  await updateSale(swap,JSON.stringify(receipt));
  await assert.rejects(updateSale(swap,null));
  await assert.rejects(updateSale(swap,JSON.stringify({...receipt,receiptSignature:signature})));
  assert.deepEqual(JSON.parse(data.get(EXIT_KEY)!),receipt);
  await updateSale(receipt,null);
  await updateSale(null,JSON.stringify({...swap,wallet:other}));
  await assert.rejects(updateSale(swap,null));
  assert.equal(JSON.parse(data.get(EXIT_KEY)!).wallet,other);
});

test('native relay uncertainty survives navigation, resume checks only status and clears only the matching record',async()=>{
  assert.match(page,/await updateSale\(null,JSON.stringify\(next\)\)[\s\S]*?await sendReviewed\(rpc,encoded,signature\)/);
  const {updateSale,readNativeSale}=await import('../ui/sale-recovery.ts');
  const data=browser();
  await updateSale(null,JSON.stringify(native));
  assert.deepEqual(readNativeSale(),native);
  assert.equal(readNativeSale({address:other,cluster:native.cluster}),null);
  assert.equal(readNativeSale({address:wallet,cluster:'mainnet-beta'}),null);
  assert.deepEqual(readNativeSale({address:wallet,cluster:native.cluster}),native);
  await assert.rejects(updateSale({...native,cluster:'mainnet-beta'},null));
  await assert.rejects(updateSale({...native,wallet:other},null));
  await assert.rejects(updateSale(null,JSON.stringify(swap)));
  assert.deepEqual(readNativeSale(),native);
  const status=page.slice(page.indexOf('async function recheck()'),page.indexOf('async function loadVault'));
  assert.match(status,/getSignatureStatuses/);
  assert.doesNotMatch(status,/sendReviewed|signTransaction|signVersionedTransaction/);
  assert.match(page,/await updateSale\(p,null\)/);
  assert.match(page,/readNativeSale\(\)\?\.cluster/);
  await updateSale(native,null);
  assert.equal(data.has(EXIT_KEY),false);
});

test('mainnet expiry releases the matching sale after two missing statuses and allows another sale',async t=>{
  const {updateSale,readNativeSale}=await import('../ui/sale-recovery.ts');
  const data=browser(),origin='https://last-bid.test';
  Object.defineProperty(globalThis,'location',{configurable:true,value:{origin}});
  t.after(()=>{Reflect.deleteProperty(globalThis,'location');});
  const sale={...native,cluster:'mainnet-beta' as const};
  await updateSale(null,JSON.stringify(sale));
  const pending=readNativeSale({address:wallet,cluster:sale.cluster});
  assert.ok(pending);
  const next=JSON.stringify({...swap,wallet:other});
  await assert.rejects(updateSale(null,next));
  const calls:string[]=[];
  const upstream:typeof fetch=async(_url,init)=>{
    const {id,method,params}=JSON.parse(String(init?.body));
    calls.push(method);
    assert.deepEqual(readNativeSale(),sale);
    if(method==='getBlockHeight'){
      assert.deepEqual(params,[{commitment:'finalized'}]);
      return Response.json({jsonrpc:'2.0',id,result:sale.lastValidBlockHeight+1});
    }
    assert.deepEqual(params,[[signature],{searchTransactionHistory:true}]);
    return Response.json({jsonrpc:'2.0',id,result:{context:{slot:150},value:[null]}});
  };
  const rpc=connectChain(pending.cluster,async(url,init)=>{
    assert.equal(String(url),origin+'/api/rpc');
    const req=new Request(url,init);
    req.headers.set('origin',origin);
    return rpcProxy(req,'https://rpc.example',upstream,origin,{});
  });
  const read=async()=>(await rpc.getSignatureStatuses([pending.signature],{searchTransactionHistory:true})).value[0];
  assert.equal(await read(),null);
  assert.ok(await rpc.getBlockHeight('finalized')>pending.lastValidBlockHeight);
  assert.equal(await read(),null);
  assert.deepEqual(calls,['getSignatureStatuses','getBlockHeight','getSignatureStatuses']);
  await assert.rejects(updateSale({...pending,signature:receipt.receiptSignature},null));
  await updateSale(pending,null);
  assert.equal(data.has(EXIT_KEY),false);
  await updateSale(null,next);
  assert.equal(data.get(EXIT_KEY),next);
});
