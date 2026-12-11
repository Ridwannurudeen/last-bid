import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SOL,USDC,TOKEN,TOKEN22} from '../src/core.ts';
import {Net} from '../src/providers.ts';
import * as history from '../src/history.ts';

const wallet='1'.repeat(31)+'3';
const account={address:'1'.repeat(31)+'4',mint:'1'.repeat(31)+'5',program:TOKEN,decimals:6,amount:'9000000'};
const signature=(i:number)=>'1'.repeat(63)+String(i+2);
const trade={tx_hash:signature(0),block_number:90,block_timestamp:'2026-01-01T00:00:00Z',tx_from_address:wallet,
  from_token_address:SOL,from_token_amount:'0.3',to_token_address:account.mint,to_token_amount:'1.25',
  volume_in_usd:'25.1',is_anomalous:false};
const purchase={signature:trade.tx_hash,slot:90,blockTime:1767225600,amount:'1250000',usdMicros:'25100000',paidMint:SOL};
function candidates(...trades:unknown[]){
  return history.indexedRows({trades,complete:true,pnl:'',sources:[],coverage:[],pnlSource:''},wallet,account).candidates;
}
const balance=(amount:string,accountIndex=1)=>({accountIndex,mint:account.mint,owner:wallet,programId:account.program,uiTokenAmount:{amount,decimals:6}});
function transaction(){
  return {slot:90,blockTime:purchase.blockTime,transaction:{signatures:[purchase.signature],message:{
    accountKeys:[{pubkey:wallet,signer:true,writable:true},{pubkey:account.address,signer:false,writable:true},{pubkey:USDC,signer:false,writable:true}],
    instructions:[{programId:'11111111111111111111111111111112'}]}},
    meta:{err:null,preBalances:[10_000_000,2039280,2039280],postBalances:[9_995_000,2039280,2039280],
      preTokenBalances:[balance('250000')],postTokenBalances:[balance('1500000')]}};
}
function provider(reply:(id:string)=>unknown){
  const calls:{method:string;params:unknown[]}[]=[];
  const net=new Net({},async (_url,req)=>{
    const call=JSON.parse(String(req?.body));
    calls.push(call);
    return Response.json({result:reply(call.params[0])});
  });
  return {calls,net};
}

test('indexed candidates require exact quantities, canonical signature, paid asset, positive value and safe chain coordinates',()=>{
  assert.deepEqual(candidates(trade),[purchase]);
  assert.deepEqual(candidates({...trade,from_token_address:USDC}),[{...purchase,paidMint:USDC}]);
  for(const patch of [{tx_hash:'2'.repeat(64)},{block_number:'90'},{block_number:0},{block_number:2**53},
    {block_timestamp:'bad'},{block_timestamp:'2026-01-01T00:00:00.150Z'},{tx_from_address:USDC},
    {is_anomalous:true},{to_token_amount:'0'},{to_token_amount:'0.0000001'},{from_token_address:TOKEN},
    {from_token_amount:'0'},{from_token_amount:'0.0000000001'},{from_token_address:USDC,from_token_amount:'0.0000001'},
    {volume_in_usd:'0'},{volume_in_usd:null}])assert.deepEqual(candidates({...trade,...patch}),[],JSON.stringify(patch));
});

test('a different venue can corroborate an exact source increase, including a newly funded token account',async()=>{
  for(const fresh of [false,true]){
    const tx=transaction();
    if(fresh){tx.meta.preTokenBalances=[];tx.meta.preBalances[1]=0;tx.meta.postTokenBalances=[balance(purchase.amount)];}
    const {calls,net}=provider(()=>tx);
    assert.equal(await history.confirmIndexedPurchase(net,wallet,account,[purchase]),purchase.signature);
    assert.deepEqual(calls.map(({method,params})=>[method,params]),[['getTransaction',[purchase.signature,
      {encoding:'jsonParsed',maxSupportedTransactionVersion:1,commitment:'finalized'}]]]);
  }
});

test('unchanged same-mint balances do not disqualify an independently verified Token-2022 increase',async()=>{
  const tx=transaction();
  for(const rows of [tx.meta.preTokenBalances,tx.meta.postTokenBalances]){
    rows.push(balance('9000',2));
    for(const row of rows)row.programId=TOKEN22;
  }
  const {net}=provider(()=>tx);
  assert.equal(await history.confirmIndexedPurchase(net,wallet,{...account,program:TOKEN22},[purchase]),purchase.signature);
});

test('indexed wallet-level purchases never stand in for the selected source or incomplete token metadata',async()=>{
  const changes:((tx:ReturnType<typeof transaction>)=>void)[]=[
    t=>{t.slot++;},t=>{t.blockTime++;},t=>{t.transaction.signatures=[signature(1)];},
    t=>{Object.assign(t.meta,{err:'AccountNotFound'});},t=>{Object.assign(t.meta,{status:{Err:'failed'}});},
    t=>{t.transaction.message.accountKeys[0].signer=false;},t=>{t.transaction.message.accountKeys[1].writable=false;},
    t=>{t.transaction.message.accountKeys.push(t.transaction.message.accountKeys[1]);},
    t=>{Object.assign(t.transaction.message.accountKeys[0],{source:'lookupTable'});},
    t=>{Object.assign(t.transaction.message.accountKeys[0],{source:'unknown'});},
    t=>{t.transaction.message.accountKeys[1].pubkey=SOL;},
    t=>{t.meta.preTokenBalances=[];t.meta.postTokenBalances=[balance(purchase.amount)];},
    t=>{t.meta.preTokenBalances=[];t.meta.preBalances=[];t.meta.postTokenBalances=[balance(purchase.amount)];},
    t=>{t.meta.postTokenBalances=[];},t=>{t.meta.preTokenBalances[0].owner=SOL;},t=>{t.meta.postTokenBalances[0].mint=SOL;},
    t=>{t.meta.preTokenBalances[0].programId=TOKEN22;},t=>{t.meta.postTokenBalances[0].uiTokenAmount.decimals=9;},
    t=>{t.meta.postTokenBalances.push(balance('0'));},t=>{t.meta.postTokenBalances=[balance('1499999')];},
    t=>{t.meta.preTokenBalances=[balance('250000',2)];t.meta.postTokenBalances=[balance('1500000',2)];},
    t=>{t.meta.preTokenBalances.push(balance('1250000',2));t.meta.postTokenBalances.push(balance('0',2));},
  ];
  for(const change of changes){
    const tx=transaction();change(tx);
    const {net}=provider(()=>tx);
    assert.equal(await history.confirmIndexedPurchase(net,wallet,account,[purchase]),null,String(change));
  }
});

test('corroboration excludes ambiguous repeated legs and bounds lookups to four newest distinct candidates',async()=>{
  assert.deepEqual(candidates(trade,{...trade,is_anomalous:true}),[]);
  assert.deepEqual(candidates(trade,{...trade,from_token_address:account.mint,to_token_address:SOL}),[]);
  const rows=Array.from({length:6},(_,i)=>({...purchase,signature:signature(i),slot:90+i,blockTime:purchase.blockTime+i}));
  const {net,calls}=provider(id=>id===purchase.signature?transaction():null);
  assert.equal(await history.confirmIndexedPurchase(net,wallet,account,[...rows,rows[5]]),null);
  assert.deepEqual(calls.map(c=>c.params[0]),[4,3,2,1].map(signature));
  calls.length=0;
  assert.equal(await history.confirmIndexedPurchase(net,wallet,account,rows.slice(0,2)),purchase.signature);
  assert.deepEqual(calls.map(c=>c.params[0]),[signature(1),signature(0)]);
});

test('cancellation discards in-flight evidence and stops lookups for the sale review',async()=>{
  const controller=new AbortController();
  const methods:string[]=[];
  const net=new Net({},async (_url,req)=>{
    const {method}=JSON.parse(String(req?.body));
    methods.push(method);
    controller.abort();
    return Response.json({result:transaction()});
  },controller.signal);
  const next={...purchase,signature:signature(1),slot:91};
  assert.equal(await history.confirmIndexedPurchase(net,wallet,account,[purchase,next]),null);
  assert.deepEqual(methods,['getTransaction']);
  const reconciled=await history.rpcHistory(net,wallet,account);
  assert.deepEqual(reconciled.buys,[]);
  assert.equal(reconciled.cost.costMicros,null);
  assert.deepEqual(methods,['getTransaction']);
});
