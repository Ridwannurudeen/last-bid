import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PublicKey} from '@solana/web3.js';
import {TOKEN} from '../../src/core.ts';
import {discoverWalletYearRecords,MEMO_PROGRAM} from '../lib/server/exit.ts';

const address=(name:string)=>new PublicKey(createHash('sha256').update('discovery '+name).digest()).toBase58();
const wallet=address('wallet'),other=address('other'),source=address('source'),mint=address('mint');
const evidenceHash='ab'.repeat(32);
const timestamp=(iso:string)=>Date.parse(iso)/1000;
const endOf2026=timestamp('2026-12-31T23:59:59Z');
const startOf2027=timestamp('2027-01-01T00:00:00Z');
const earlier=timestamp('2025-12-31T00:00:00Z');
const sig=(prefix:string)=>prefix.repeat(88);
const saleSig=sig('3'),receiptSig=sig('4'),burnSig=sig('5');
const saleMemo=(sale:string)=>`last-bid:exit:v1:${evidenceHash}:${sale}`;
const burnMemo=`last-bid:burn:v1:${evidenceHash}:${source}`;
const signedKey=(pubkey:string)=>({pubkey,signer:true});
const sourceKey={pubkey:source,signer:false};
const closeInstruction=(owner:string)=>({programId:TOKEN,parsed:{type:'closeAccount',info:{account:source,destination:owner,owner}}});
const memoInstruction=(parsed:string)=>({programId:MEMO_PROGRAM,parsed});
const balance=(owner:string)=>({accountIndex:1,mint,owner,uiTokenAmount:{amount:'1000',decimals:3}});

function swap(blockTime:number|null,owner=wallet){
  return {slot:12,blockTime,meta:{err:null,fee:5000,preBalances:[1_000_000,2_039_280],postBalances:[1_035_000,2_039_280],
    preTokenBalances:[balance(owner)],postTokenBalances:[],innerInstructions:[]},
  transaction:{message:{accountKeys:[signedKey(owner),sourceKey],instructions:[]}}};
}

function close(blockTime:number|null,sale=saleSig,owner=wallet){
  return {slot:13,blockTime,meta:{err:null,fee:5000,preBalances:[1_035_000,2_039_280],postBalances:[3_069_280,0],innerInstructions:[]},
    transaction:{message:{accountKeys:[signedKey(owner),sourceKey],instructions:[closeInstruction(owner),memoInstruction(saleMemo(sale))]}}};
}

function burn(blockTime:number|null,owner=wallet){
  return {slot:14,blockTime,meta:{err:null,fee:5000,preBalances:[1_000_000,2_039_280],postBalances:[3_034_280,0],
    preTokenBalances:[balance(owner)],postTokenBalances:[],innerInstructions:[]},
  transaction:{message:{accountKeys:[signedKey(owner),sourceKey],instructions:[
    {programId:TOKEN,parsed:{type:'burn',info:{account:source,mint,authority:owner,amount:'1000'}}},
    closeInstruction(owner),memoInstruction(burnMemo),
  ]}}};
}

function historyRow(signature:string,blockTime:number|null,memo:string|null=null){
  return {signature,blockTime,memo:memo===null?null:`[${memo.length}] ${memo}`,err:null};
}

function finalizedHistory(pages: (ReturnType<typeof historyRow>[]|Error)[], transactions:Map<string,unknown>){
  const calls: {method:string;params:unknown[]}[]=[];
  let page=0;
  return {calls,deps:{rpc:async(method:string,params:unknown[])=>{
    calls.push({method,params});
    if(method==='getSignaturesForAddress'){
      assert.equal(params[0],wallet);
      const next=pages[page++]??[];
      if(next instanceof Error)throw next;
      return next;
    }
    assert.equal(method,'getTransaction');
    assert.equal((params[1] as {commitment:string}).commitment,'finalized');
    assert.equal(typeof params[0],'string');
    const transaction=transactions.get(params[0] as string);
    if(transaction instanceof Error)throw transaction;
    return transaction??null;
  }}};
}

test('a January receipt follows its December sale into the disposal year and a burn uses its own time',async()=>{
  const nextYearBurn=sig('6');
  const {deps}=finalizedHistory([[
    historyRow(nextYearBurn,startOf2027+2,burnMemo),
    historyRow(receiptSig,startOf2027+1,saleMemo(saleSig)),
    historyRow(saleSig,endOf2026),
    historyRow(burnSig,endOf2026-1,burnMemo),
    historyRow(sig('7'),earlier),
  ]],new Map<string,unknown>([[nextYearBurn,burn(startOf2027+2)],[receiptSig,close(startOf2027+1)],[saleSig,swap(endOf2026)],[burnSig,burn(endOf2026-1)]]));
  const result=await discoverWalletYearRecords({wallet,year:2026},deps);
  assert.deepEqual(result.records,[
    {signature:receiptSig,blockTime:endOf2026,kind:'jupiter-exit'},
    {signature:burnSig,blockTime:endOf2026-1,kind:'last-bid-burn'},
  ]);
  assert.equal(result.truncated,false);

  const nextYear=finalizedHistory([[historyRow(receiptSig,startOf2027+1,saleMemo(saleSig)),historyRow(saleSig,endOf2026)]],
    new Map<string,unknown>([[receiptSig,close(startOf2027+1)],[saleSig,swap(endOf2026)]]));
  assert.deepEqual((await discoverWalletYearRecords({wallet,year:2027},nextYear.deps)).signatures,[]);
});

test('wallet history membership cannot substitute for finalized receipt ownership or duplicate a disposal',async()=>{
  const foreignSig=sig('6'),duplicateReceipt=sig('7'),memoOnly=sig('8');
  const foreignBurn=burn(endOf2026,other);
  foreignBurn.transaction.message.accountKeys.push({pubkey:wallet,signer:false});
  foreignBurn.meta.preBalances.push(0);
  foreignBurn.meta.postBalances.push(0);
  const {deps}=finalizedHistory([[
    historyRow(foreignSig,endOf2026,burnMemo),
    historyRow(memoOnly,endOf2026-1,burnMemo),
    historyRow(receiptSig,endOf2026-2,saleMemo(saleSig)),
    historyRow(duplicateReceipt,endOf2026-3,saleMemo(saleSig)),
  ]],new Map<string,unknown>([[foreignSig,foreignBurn],[memoOnly,swap(endOf2026-1)],
    [receiptSig,close(endOf2026-2)],[duplicateReceipt,close(endOf2026-3)],[saleSig,swap(endOf2026-4)]]));
  const result=await discoverWalletYearRecords({wallet,year:2026},deps);
  assert.deepEqual(result.signatures,[receiptSig]);
  assert.equal(result.truncated,false);
});

test('a receipt date cannot replace a missing disposal date, and unreadable candidates stay visible',async()=>{
  const unreadable=sig('6'),undatedReceipt=sig('7'),knownSale=sig('8');
  const {deps}=finalizedHistory([[
    historyRow(receiptSig,endOf2026,saleMemo(saleSig)),
    historyRow(unreadable,endOf2026-1,burnMemo),
    historyRow(undatedReceipt,null,saleMemo(knownSale)),
  ]],new Map<string,unknown>([[receiptSig,close(endOf2026)],[saleSig,swap(null)],
    [unreadable,Error('fixture upstream interruption')],[undatedReceipt,close(null,knownSale)],[knownSale,swap(endOf2026-2)]]));
  const result=await discoverWalletYearRecords({wallet,year:2026},deps);
  assert.deepEqual(result.signatures,[undatedReceipt]);
  assert.deepEqual(result.unresolvedCandidates,[{signature:receiptSig,reason:'missing-disposal-time'},{signature:unreadable,reason:'unavailable'}]);
  assert.equal(result.truncated,true);
  assert.match(result.truncatedReason??'',/2 .*could not be verified/i);
});

test('a failed later page retains proven records and discloses the incomplete search',async()=>{
  const fullPage=[historyRow(burnSig,endOf2026,burnMemo),...Array.from({length:999},()=>historyRow(sig('6'),endOf2026-1))];
  const {deps,calls}=finalizedHistory([fullPage,Error('fixture provider interruption')],new Map([[burnSig,burn(endOf2026)]]));
  const result=await discoverWalletYearRecords({wallet,year:2026},deps);
  assert.deepEqual(result.signatures,[burnSig]);
  assert.equal(result.scannedSignatures,1000);
  assert.equal(result.pagesScanned,1);
  assert.equal(result.truncated,true);
  assert.match(result.truncatedReason??'',/history.*unavailable/i);
  assert.equal(calls.filter(call=>call.method==='getSignaturesForAddress').length,2);
});

test('a provider returning a repeated page cursor cannot make a bounded scan look complete',async()=>{
  const fullPage=Array.from({length:1000},()=>historyRow(sig('6'),endOf2026));
  const {deps,calls}=finalizedHistory([fullPage,fullPage],new Map());
  const result=await discoverWalletYearRecords({wallet,year:2026},deps);
  assert.deepEqual(result.signatures,[]);
  assert.equal(result.truncated,true);
  assert.match(result.truncatedReason??'',/history.*cursor/i);
  assert.equal(calls.length,2);
});

test('the scan reports its page limit when available history does not reach the requested year',async()=>{
  const pages=Array.from({length:10},(_,page)=>[
    ...Array.from({length:999},()=>historyRow(sig('6'),startOf2027)),
    historyRow(address(`page ${page}`).repeat(2),startOf2027),
  ]);
  const {deps,calls}=finalizedHistory(pages,new Map());
  const result=await discoverWalletYearRecords({wallet,year:2026},deps);
  assert.deepEqual(result.signatures,[]);
  assert.equal(result.scannedSignatures,10_000);
  assert.equal(result.pagesScanned,10);
  assert.equal(result.truncated,true);
  assert.match(result.truncatedReason??'',/10 wallet history pages/i);
  assert.equal(calls.length,10);
});

test('upstream verification work is capped even when memo candidates do not qualify for the packet',async()=>{
  const candidateRows=Array.from({length:100},(_,n)=>historyRow(address(`candidate ${n}`).repeat(2),endOf2026-n-1,burnMemo));
  const transactions=new Map<string,unknown>(candidateRows.map(row=>[row.signature,swap(row.blockTime)]));
  transactions.set(burnSig,burn(endOf2026));
  const {deps,calls}=finalizedHistory([[historyRow(burnSig,endOf2026,burnMemo),...candidateRows]],transactions);
  const result=await discoverWalletYearRecords({wallet,year:2026},deps);
  assert.deepEqual(result.signatures,[burnSig]);
  assert.equal(result.truncated,true);
  assert.match(result.truncatedReason??'',/100 receipt candidates/i);
  assert.equal(calls.filter(call=>call.method==='getTransaction').length,100);
});

test('the wallet-year route cancels in-flight RPC and returns the verified part of the scan',async(t)=>{
  const {GET}=await import('../app/api/receipts/route.ts');
  const request=new AbortController();
  const fullPage=[historyRow(burnSig,endOf2026,burnMemo),...Array.from({length:999},()=>historyRow(sig('6'),endOf2026-1))];
  let page=0,providerAborted=false;
  t.mock.method(globalThis,'fetch',async(_:RequestInfo|URL,init?:RequestInit)=>{
    const body=JSON.parse(String(init?.body));
    if(body.method==='getTransaction')return Response.json({result:burn(endOf2026)});
    assert.equal(body.method,'getSignaturesForAddress');
    if(page++===0)return Response.json({result:fullPage});
    request.abort();
    providerAborted=init?.signal?.aborted===true;
    throw Error('fixture interrupted request');
  });
  const response=await GET(new Request(`http://localhost/api/receipts?wallet=${wallet}&year=2026`,{signal:request.signal}));
  assert.equal(providerAborted,true);
  assert.equal(response.status,200);
  const result=await response.json();
  assert.deepEqual(result.signatures,[burnSig]);
  assert.equal(result.truncated,true);
  assert.match(result.truncatedReason,/interrupted/i);
});
