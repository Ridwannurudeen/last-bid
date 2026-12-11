import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PublicKey,Transaction} from '@solana/web3.js';
import {exitOrder,exitReceipt,MEMO_PROGRAM} from '../lib/server/exit.ts';
import {archiveEvidence,getEvidence} from '../lib/server/evidence-store.ts';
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
  assert.equal(r.evidence.mode,'mainnet-readonly');
  assert.equal(r.evidence.burnAlternative.proceedsLamports,'0');
  assert.match(calls.find(c=>c.startsWith('https://api.jup.ag'))!,new RegExp('taker='+wallet));
  assert.match(calls.find(c=>c.startsWith('https://api.jup.ag'))!,/excludeRouters=jupiterz/);
  for(const [label,src] of [['owner',account({owner:other})],['frozen',account({state:'frozen'})],['delegate',account({delegate:other})],
    ['empty',account({tokenAmount:{amount:'0'}})],['close authority',account({closeAuthority:other})]] as const)
    await assert.rejects(exitOrder({wallet,source},deps({source:src}).deps),Error,label);
  for(const bad of [{inAmount:'999'},{outputMint:mint},{taker:other},{transaction:null},{outAmount:'-1'},{signatureFeePayer:other}])
    await assert.rejects(exitOrder({wallet,source},deps({quote:order(bad)}).deps));
  await assert.rejects(exitOrder({wallet,source},deps({quote:{status:200,payload:{errorCode:'NO_ROUTES_FOUND'}}}).deps),/No sale route/);
  await assert.rejects(exitOrder({wallet:'bad',source},ok),/address/);
});

test('the receipt closes the emptied account and anchors the evidence only after the holder\'s swap sold that exact balance',async()=>{
  const {deps:o}=deps();
  const {evidence}=await exitOrder({wallet,source},o);
  const evidenceHash=hash(evidence);
  const tb=(amount:string,index=2)=>({accountIndex:index,mint,owner:wallet,uiTokenAmount:{amount}});
  const landed=(extra:Record<string,unknown>={})=>({meta:{err:null,loadedAddresses:{writable:[source],readonly:[]},preTokenBalances:[tb('1000')],postTokenBalances:[tb('0')],...extra},transaction:{message:{accountKeys:[wallet,other]}}});
  const empty=account({tokenAmount:{amount:'0'}});
  const run=(tx:unknown,src=empty,ev:unknown=evidence)=>exitReceipt({wallet,source,evidence:ev,swapSignature},deps({tx,source:src}).deps);
  const r=await run(landed());
  const tx=Transaction.from(Buffer.from(r.base64,'base64'));
  assert.equal(r.evidenceHash,evidenceHash);
  assert.equal(tx.feePayer?.toBase58(),wallet);
  assert.equal(tx.recentBlockhash,blockhash);
  assert.equal(tx.instructions.length,2);
  const [close,memo]=tx.instructions;
  assert.equal(close.programId.toBase58(),TOKEN);
  assert.deepEqual([...close.data],[9]);
  assert.deepEqual(close.keys.map(k=>k.pubkey.toBase58()),[source,wallet,wallet]);
  assert.equal(memo.programId.toBase58(),MEMO_PROGRAM);
  assert.equal(memo.data.toString('utf8'),'last-bid:exit:v1:'+evidenceHash+':'+swapSignature);
  await assert.rejects(run(null),/not found/);
  await assert.rejects(run(landed({err:{x:1}})),/failed/);
  await assert.rejects(run({...landed(),transaction:{message:{accountKeys:[other]}}}),/signed/);
  await assert.rejects(run(landed({preTokenBalances:[tb('999')]})),/exact balance/);
  await assert.rejects(run(landed({postTokenBalances:[tb('1')]})),/exact balance/);
  await assert.rejects(run(landed({preTokenBalances:[]})),/exact balance/);
  await assert.rejects(run(landed(),account()),/still holds/);
  await assert.rejects(run(landed(),empty,{...evidence,source:other}),/evidence/);
  await assert.rejects(run(landed(),empty,{...evidence,schema:'other'}),/evidence/);
});

test('exit evidence archives to the durable store so its anchored hash can be read back',async()=>{
  const {evidence}=await exitOrder({wallet,source},deps().deps);
  const store=new Map<string,string>();
  const redis=(async (_:unknown,init:{body:string})=>{
    const [cmd,key,value]=JSON.parse(init.body);
    if(cmd==='SET'){store.set(key,value);return Response.json({result:'OK'});}
    return Response.json({result:store.get(key)??null});
  }) as unknown as typeof fetch;
  const env={LAST_BID_KV_REST_URL:'https://exit-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token'};
  const id=await archiveEvidence(evidence,'mainnet-beta',env,redis);
  assert.equal(id,hash(evidence));
  assert.deepEqual(await getEvidence(id,env,redis),evidence);
});
