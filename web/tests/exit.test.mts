import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PublicKey,Transaction} from '@solana/web3.js';
import {exitOrder,exitReceipt,MEMO_PROGRAM} from '../lib/server/exit.ts';
import {hash,SOL,TOKEN} from '../../src/core.ts';

// Synthetic addresses only; nothing is signed or sent.
const pk=(s:string)=>new PublicKey(createHash('sha256').update('exit '+s).digest()).toBase58();
const wallet=pk('wallet'),source=pk('source'),mint=pk('mint'),other=pk('other');
const blockhash=pk('blockhash'),swapSignature='5'.repeat(88);
const account=(info:Record<string,unknown>={})=>({value:{owner:TOKEN,lamports:2039280,data:{parsed:{info:{mint,owner:wallet,state:'initialized',tokenAmount:{amount:'1000'},...info}}}}});
const order=(extra:Record<string,unknown>={})=>({status:200,payload:{inputMint:mint,outputMint:SOL,inAmount:'1000',outAmount:'40000',taker:wallet,
  transaction:'AQID',requestId:'r-1',lastValidBlockHeight:'99',signatureFeeLamports:5000,prioritizationFeeLamports:29,rentFeeLamports:0,router:'metis',...extra}});
function deps({source:src=account(),quote=order(),tx=null as unknown,after=account({tokenAmount:{amount:'0'}})}={}){
  const calls:string[]=[];let reads=0;
  return {calls,deps:{
    rpc:async(method:string,params:unknown[])=>{
      calls.push(method);
      if(method==='getAccountInfo')return reads++===0?src:after;
      if(method==='getTransaction')return tx;
      if(method==='getLatestBlockhash')return {value:{blockhash,lastValidBlockHeight:500}};
      throw Error('unexpected '+method+JSON.stringify(params));
    },
    fetchJson:async(url:string)=>{calls.push(url);return quote;},
    now:()=>'2026-12-11T12:00:00.000Z',
  }};
}

test('an exit order is only offered for the holder\'s own transferable account and an exact taker quote',async()=>{
  const {deps:ok,calls}=deps();
  const r=await exitOrder({wallet,source},ok);
  assert.equal(r.transaction,'AQID');
  assert.equal(r.outLamports,'40000');
  assert.equal(r.networkFeeLamports,'5029');
  assert.equal(r.evidenceHash,hash(r.evidence));
  assert.equal(r.evidence.schema,'last-bid-exit/1');
  assert.equal(r.evidence.burnAlternative.proceedsLamports,'0');
  assert.match(calls.find(c=>c.startsWith('https://api.jup.ag'))!,new RegExp('taker='+wallet));
  for(const [label,src] of [['owner',account({owner:other})],['frozen',account({state:'frozen'})],['delegate',account({delegate:other})],
    ['empty',account({tokenAmount:{amount:'0'}})],['close authority',account({closeAuthority:other})]] as const)
    await assert.rejects(exitOrder({wallet,source},deps({source:src}).deps),Error,label);
  for(const bad of [{inAmount:'999'},{outputMint:mint},{taker:other},{transaction:null},{outAmount:'-1'}])
    await assert.rejects(exitOrder({wallet,source},deps({quote:order(bad)}).deps));
  await assert.rejects(exitOrder({wallet,source},deps({quote:{status:200,payload:{errorCode:'NO_ROUTES_FOUND'}}}).deps),/No sale route/);
  await assert.rejects(exitOrder({wallet:'bad',source},ok),/address/);
});

test('the receipt closes the emptied account and anchors the evidence hash only after the holder\'s swap landed',async()=>{
  const evidenceHash='ab'.repeat(32);
  const landed={meta:{err:null},transaction:{message:{accountKeys:[wallet,source]}}};
  const r=await exitReceipt({wallet,source,evidenceHash,swapSignature},deps({tx:landed,source:account({tokenAmount:{amount:'0'}})}).deps);
  const tx=Transaction.from(Buffer.from(r.base64,'base64'));
  assert.equal(tx.feePayer?.toBase58(),wallet);
  assert.equal(tx.recentBlockhash,blockhash);
  assert.equal(tx.instructions.length,2);
  const [close,memo]=tx.instructions;
  assert.equal(close.programId.toBase58(),TOKEN);
  assert.deepEqual([...close.data],[9]);
  assert.deepEqual(close.keys.map(k=>k.pubkey.toBase58()),[source,wallet,wallet]);
  assert.equal(memo.programId.toBase58(),MEMO_PROGRAM);
  assert.equal(memo.data.toString('utf8'),'last-bid:exit:v1:'+evidenceHash+':'+swapSignature);
  const empty=account({tokenAmount:{amount:'0'}});
  await assert.rejects(exitReceipt({wallet,source,evidenceHash,swapSignature},deps({tx:null,source:empty}).deps),/not found/);
  await assert.rejects(exitReceipt({wallet,source,evidenceHash,swapSignature},deps({tx:{...landed,meta:{err:{x:1}}},source:empty}).deps),/failed/);
  await assert.rejects(exitReceipt({wallet,source,evidenceHash,swapSignature},deps({tx:{...landed,transaction:{message:{accountKeys:[other]}}},source:empty}).deps),/signed/);
  await assert.rejects(exitReceipt({wallet,source,evidenceHash,swapSignature},deps({tx:landed,source:account()}).deps),/still holds/);
  await assert.rejects(exitReceipt({wallet,source,evidenceHash:'xyz',swapSignature},deps({tx:landed,source:empty}).deps),/evidence/);
});
