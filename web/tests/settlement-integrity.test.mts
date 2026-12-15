import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {PublicKey} from '@solana/web3.js';
import {hash,SOL,stable,TOKEN} from '../../src/core.ts';
import {exitRecord,MEMO_PROGRAM} from '../lib/server/exit.ts';
import {reportHandler} from '../lib/server/report-handler.ts';
import {MarketSources} from '../lib/server/report-sources.ts';
import {receiptBreakdown,receiptFile,receiptLines} from '../ui/journey.ts';

const pk=(label:string)=>new PublicKey(createHash('sha256').update('settlement '+label).digest()).toBase58();
const wallet=pk('holder'),source=pk('source'),mint=pk('mint'),vault=pk('input vault'),outputVault=pk('output vault'),aux=pk('aux'),wrapped=pk('wrapped'),unrelated=pk('unrelated');
const saleSignature='5'.repeat(88),receiptSignature='4'.repeat(88);
const router='DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH';
const system='11111111111111111111111111111111';
const order={schema:'last-bid-exit/1',mode:'mainnet-readonly',wallet,source,mint,amount:'1000',quote:{venue:'jupiter'}};
const key=(pubkey:string)=>({pubkey,signer:pubkey===wallet,writable:true,source:'transaction'});
const token=(type:string,info:Record<string,unknown>)=>({programId:TOKEN,parsed:{type,info}});
const closeAccount=(account:string,destination=wallet)=>token('closeAccount',{account,destination,owner:wallet});
const transfer=(sender:string,destination:string,lamports:number)=>({programId:system,parsed:{type:'transfer',info:{source:sender,destination,lamports}}});
const createAccount=(account:string,lamports:number)=>({programId:system,parsed:{type:'createAccount',info:{source:wallet,newAccount:account,lamports,space:165,owner:TOKEN}}});
const tokenBalance={accountIndex:1,mint,owner:wallet,programId:TOKEN,uiTokenAmount:{amount:'1000',decimals:3}};

function fixture(options:{closed?:boolean;refund?:boolean;deposit?:boolean;wsol?:boolean;wrappedExisting?:boolean;receiptEvidence?:object}={}){
  const {closed=false,refund=false,deposit=false,wsol=false,wrappedExisting=false,receiptEvidence=order}=options;
  const input=token('transfer',{source,destination:vault,authority:wallet,amount:'1000'});
  const output=wsol?token('transferChecked',{source:outputVault,destination:wrapped,mint:SOL,tokenAmount:{amount:'40000',decimals:9}}):transfer(outputVault,wallet,40_000);
  const instructions:object[]=[{programId:router,accounts:[source,vault,outputVault,wallet],data:'1'}];
  const saleWalletChange=40_000-5_029+(closed?2_039_280:0)+(refund?14_000:0)-(deposit?60_000:0)+(wrappedExisting?2_039_280:0);
  const swap={slot:10,blockTime:1765454390,meta:{err:null,fee:5029,
    preBalances:[10_000_000,2_039_280,10_000_000,refund?14_000:0,0,wrappedExisting?2_039_280:0,10_000_000],
    postBalances:[10_000_000+saleWalletChange,closed?0:2_039_280,10_000_000,0,deposit?60_000:0,0,9_960_000],
    preTokenBalances:[tokenBalance],postTokenBalances:closed?[]:[{...tokenBalance,uiTokenAmount:{amount:'0',decimals:3}}],
    innerInstructions:[{index:0,instructions:[input,output]}] as {index:number;instructions:object[]}[]|null},
    transaction:{message:{accountKeys:[wallet,source,vault,unrelated,aux,wrapped,outputVault].map(key),instructions}}};
  if(wsol){
    if(wrappedExisting)swap.meta.preTokenBalances.push({accountIndex:5,mint:SOL,owner:wallet,programId:TOKEN,uiTokenAmount:{amount:'0',decimals:9}});
    else{
      instructions.unshift({programId:'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',accounts:[wallet,wrapped,SOL],data:'1'});
      swap.meta.innerInstructions![0].index=1;
      swap.meta.innerInstructions!.unshift({index:0,instructions:[createAccount(wrapped,2_039_280),token('initializeAccount3',{account:wrapped,mint:SOL,owner:wallet})]});
    }
    instructions.push(closeAccount(wrapped));
  }
  if(closed)instructions.push(closeAccount(source));
  if(refund)instructions.push(closeAccount(unrelated));
  if(deposit)instructions.push(createAccount(aux,60_000),token('initializeAccount3',{account:aux,mint,owner:wallet}));
  const receipt={slot:11,blockTime:1765454400,meta:{err:null,fee:5000,preBalances:[10_000_000,closed?0:2_039_280],
    postBalances:[9_995_000+(closed?0:2_039_280),0]},transaction:{message:{accountKeys:[wallet,source].map(key),instructions:[
      ...(closed?[]:[closeAccount(source)]),{programId:MEMO_PROGRAM,parsed:`last-bid:exit:${closed?'v2':'v1'}:${hash(receiptEvidence)}:${saleSignature}${closed?':'+source:''}`},
    ]}}};
  const deps={rpc:async(method:string,[signature,request]:unknown[])=>{
    assert.equal(method,'getTransaction');assert.equal((request as {commitment:string}).commitment,'finalized');
    assert.ok(signature===saleSignature||signature===receiptSignature);
    return signature===saleSignature?swap:receipt;
  },fetchJson:async()=>{throw Error('Unexpected provider request.');},now:()=> '2025-12-11T12:00:00.000Z'};
  return {swap,receipt,deps};
}

for(const [label,options] of [
  ['ordinary swap and receipt',{}],
  ['deposit returned during the swap',{closed:true}],
  ['separate refund',{refund:true}],
  ['holder-funded recoverable deposit',{deposit:true}],
  ['wrapped SOL paid through a temporary account',{wsol:true}],
  ['wrapped SOL paid through an existing account and unwrapped',{wsol:true,wrappedExisting:true}],
  ['all components together',{closed:true,refund:true,deposit:true,wsol:true}],
] as const)test(`finalized settlement reconciles ${label}`,async()=>{
  const r=await exitRecord(receiptSignature,fixture(options).deps);
  assert.equal(r.kind,'jupiter-exit');
  const b=receiptBreakdown(r);
  assert.equal(b.received,40_000n);
  assert.equal(b.depositReturned,2_039_280n);
  assert.equal(b.otherRefund,'refund' in options?14_000n:'wrappedExisting' in options?2_039_280n:0n);
  assert.equal(b.otherDeposit,'deposit' in options?60_000n:0n);
  assert.equal(b.received+b.depositReturned+b.otherRefund!-b.otherDeposit!-b.fees,b.total);
  if('deposit' in options){
    assert.ok(receiptLines(b).some(l=>l.label==='Deposit paid into another account'));
    assert.equal(receiptFile(r,b).lamports.otherDeposit,'60000');
  }
});

test('historical evidence keeps observed wallet changes and the separately proved close when the route trace is missing',async()=>{
  const {swap,deps}=fixture();
  swap.meta.innerInstructions=null;
  const r=await exitRecord(receiptSignature,deps);
  assert.equal(r.kind,'jupiter-exit');
  const b=receiptBreakdown(r);
  assert.equal(r.swap.solChangeLamports,'34971');
  assert.equal(b.received,null);
  assert.equal(b.otherRefund,null);
  assert.equal(b.otherDeposit,null);
  assert.equal(b.depositReturned,2_039_280n);
  assert.equal(b.total,2_069_251n);
  assert.match(b.note,/proceeds.*could not/i);
});

// The shape of the 14 Dec 2026 mainnet sale: the router paid wrapped SOL into the wallet's temporary
// account, took its route fee from that account, then a second router instruction unwrapped the rest.
function routeFeeFixture(fee:object){
  const f=fixture({wsol:true}),{swap}=f,feeAccount=pk('route fee');
  swap.transaction.message.accountKeys.push(key(feeAccount));
  swap.meta.preBalances.push(2_039_280);swap.meta.postBalances.push(2_039_320);
  swap.meta.postBalances[0]-=40;
  swap.meta.innerInstructions![1].instructions.push(fee);
  const unwrap=swap.transaction.message.instructions.pop()!;
  swap.transaction.message.instructions.push({programId:router,accounts:[wallet,wrapped],data:'2'});
  swap.meta.innerInstructions!.push({index:2,instructions:[unwrap]});
  return {...f,feeAccount};
}
const routeFee=(info:Record<string,unknown>={})=>token('transfer',{source:wrapped,destination:pk('route fee'),authority:wallet,amount:'40',...info});

test('a route fee taken from the temporary wrapped account leaves the unwrapped amount as sale proceeds',async()=>{
  const r=await exitRecord(receiptSignature,routeFeeFixture(routeFee()).deps);
  assert.equal(r.kind,'jupiter-exit');
  assert.equal(r.swap.proceedsLamports,'39960');
  assert.equal(r.swap.routerProgram,router);
  const b=receiptBreakdown(r);
  assert.equal(b.received,39_960n);
  assert.equal(b.unattributed,0n);
  assert.equal(b.received+b.depositReturned!+b.otherRefund!-b.otherDeposit!-b.fees,b.total);
});

for(const [label,fee] of [
  ['is not authorised by the holder',routeFee({authority:pk('someone else')})],
  ['is not wrapped SOL',routeFee({mint})],
] as const)test(`a transfer out of the wrapped account that ${label} leaves sale proceeds unverified`,async()=>{
  const r=await exitRecord(receiptSignature,routeFeeFixture(fee).deps);
  assert.equal(r.kind,'jupiter-exit');
  assert.equal(r.swap.proceedsLamports,null);
  assert.equal(receiptBreakdown(r).received,null);
});

test('a transfer out of the wrapped account outside the route leaves sale proceeds unverified',async()=>{
  const {swap,deps}=routeFeeFixture(routeFee());
  const [fee]=swap.meta.innerInstructions![1].instructions.splice(-1);
  swap.transaction.message.instructions.splice(2,0,fee);
  swap.meta.innerInstructions![2].index=3;
  const r=await exitRecord(receiptSignature,deps);
  assert.equal(r.kind,'jupiter-exit');
  assert.equal(r.swap.proceedsLamports,null);
});

test('a separate wallet credit does not become sale proceeds',async()=>{
  const {swap,deps}=fixture();
  const [route]=swap.meta.innerInstructions!;
  swap.transaction.message.instructions.push(route.instructions.pop()!);
  const r=await exitRecord(receiptSignature,deps);
  assert.equal(r.kind,'jupiter-exit');
  assert.equal(receiptBreakdown(r).received,null);
});

test('an incidental wallet credit never inflates independently established sale proceeds',async()=>{
  const {swap,deps}=fixture();
  swap.transaction.message.instructions.push(transfer(outputVault,wallet,50));
  swap.meta.postBalances[0]+=50;
  swap.meta.postBalances[6]-=50;
  const r=await exitRecord(receiptSignature,deps);
  assert.equal(r.kind,'jupiter-exit');
  const b=receiptBreakdown(r);
  assert.equal(b.received,40_000n);
  assert.equal(b.unattributed,50n);
  assert.equal(b.received+b.depositReturned!-b.fees+b.unattributed,b.total);
});

for(const [kind,depositLamports,unattributedLamports,total] of [
  ['a holder-funded deposit','60000','0','2009251'],
  ['an incidental credit','0','50','2069301'],
  ['unavailable attribution',null,null,'2069251'],
] as const)test(`comprehensive exports reconcile ${kind}`,async()=>{
  const {swap,deps}=fixture({deposit:depositLamports==='60000'});
  if(unattributedLamports==='50'){
    swap.transaction.message.instructions.push(transfer(outputVault,wallet,50));
    swap.meta.postBalances[0]+=50;
    swap.meta.postBalances[6]-=50;
  }
  if(depositLamports===null)swap.meta.innerInstructions=null;
  const handle=reportHandler({getEvidence:async()=>null,exits:{read:s=>exitRecord(s,deps),durable:()=>false},
    newMarket:()=>Object.assign(new MarketSources(),{settle:async(at:number)=>({
      at:new Date(at).toISOString(),priceMicros:'200000000',url:'https://pro-api.coingecko.com/api/v3/coins/solana/market_chart/range',
    })})});
  const response=await handle(new Request('https://lastbid.example/api/report',{
    method:'POST',body:JSON.stringify({cluster:'mainnet-beta',signatures:[receiptSignature],includeDownloads:true}),
  }));
  assert.equal(response.status,200);
  const {records:[record],totals,downloads}=await response.json();
  const {proceeds,deposit,otherRefund,otherDeposit,fees,unattributed}=record.fiat.values;
  assert.equal(record.netSolChangeLamports,total);
  assert.deepEqual([otherDeposit?.lamports,unattributed?.lamports],[depositLamports,unattributedLamports]);
  assert.equal(totals.otherDeposit.lamports,depositLamports);
  assert.equal(totals.unattributed.lamports,unattributedLamports);
  if(depositLamports!==null){
    assert.equal(proceeds.lamports,'40000');
    assert.equal(deposit.lamports,'2039280');
    assert.equal(otherRefund.lamports,'0');
    assert.equal(fees.lamports,'10029');
    assert.equal(BigInt(proceeds.lamports)+BigInt(deposit.lamports)+BigInt(otherRefund.lamports)
      -BigInt(otherDeposit.lamports)-BigInt(fees.lamports)+BigInt(unattributed.lamports),BigInt(total));
  }
  const [head,row]=downloads.csv.trimEnd().split('\r\n').map((line:string)=>[...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m=>m[1]));
  assert.equal(row[head.indexOf('Deposit paid into another account (lamports)')],depositLamports??'');
  assert.equal(row[head.indexOf('Unattributed wallet change (lamports)')],unattributedLamports??'');
  assert.equal(row[head.indexOf('Deposit paid into another account (USD)')],depositLamports==='60000'?'0.012000':depositLamports===null?'':'0.000000');
  assert.equal(row[head.indexOf('Unattributed wallet change (USD)')],unattributedLamports==='50'?'0.000010':unattributedLamports===null?'':'0.000000');
  const pdf=Buffer.from(downloads.pdf,'base64').toString('ascii');
  assert.ok(pdf.includes('Deposit paid into another account: '+(depositLamports===null?'unknown':depositLamports+' lamports')));
  assert.ok(pdf.includes('Unattributed wallet change: '+(unattributedLamports===null?'unknown':unattributedLamports+' lamports')));
});

test('an open source without a finalized post-token row cannot prove sale proceeds',async()=>{
  const {swap,deps}=fixture();
  swap.meta.postTokenBalances=[];
  const r=await exitRecord(receiptSignature,deps);
  assert.equal(r.kind,'jupiter-exit');
  assert.equal(receiptBreakdown(r).received,null);
  assert.equal(receiptBreakdown(r).depositReturned,2_039_280n);
});

test('multiple native wallet credits in one router invocation do not identify a unique sale payment',async()=>{
  const {swap,deps}=fixture();
  swap.meta.innerInstructions![0].instructions.push(transfer(vault,wallet,50));
  swap.meta.postBalances[0]+=50;
  swap.meta.postBalances[2]-=50;
  const r=await exitRecord(receiptSignature,deps);
  assert.equal(r.kind,'jupiter-exit');
  assert.equal(receiptBreakdown(r).received,null);
});

test('a close-and-memo receipt refuses instructions outside that operation',async()=>{
  const {receipt,deps}=fixture();
  receipt.transaction.message.instructions.push(transfer(wallet,vault,10) as never);
  await assert.rejects(exitRecord(receiptSignature,deps),/receipt close format/);
});

test('the requested transaction must supply a valid network fee to support an accounting record',async()=>{
  const {swap,deps}=fixture();
  Reflect.deleteProperty(swap.meta,'fee');
  await assert.rejects(exitRecord(receiptSignature,deps),/transaction fee could not be read/i);
});

test('an out-of-range historic timestamp remains unknown without discarding supported amounts',async()=>{
  const {swap,deps}=fixture();
  swap.blockTime=Number.MAX_SAFE_INTEGER;
  const r=await exitRecord(receiptSignature,deps);
  assert.equal(r.kind,'jupiter-exit');
  assert.equal(r.swap.at,null);
  assert.equal(receiptBreakdown(r).received,40000n);
});

const archiveUrl='https://archive-fixture.upstash.io';
const archiveEnv={LAST_BID_KV_REST_URL:archiveUrl,LAST_BID_KV_REST_TOKEN:'test'};
for(const [label,env,archiveResult,evidenceState] of [
  ['incomplete configuration',{LAST_BID_KV_REST_URL:archiveUrl},undefined,'unavailable'],
  ['provider outage',archiveEnv,undefined,'unavailable'],
  ['invalid stored copy',archiveEnv,'invalid','unavailable'],
  ['missing stored copy',archiveEnv,null,'not-found'],
  ['archive disabled',{},undefined,'not-archived'],
  ['matching stored copy',archiveEnv,stable(order),'matched'],
] as const)test(`the single-receipt route keeps finalized accounting with ${label}`,async t=>{
  const {GET}=await import('../app/api/receipt/route.ts');
  const {deps}=fixture();
  t.mock.property(process,'env',env);
  t.mock.method(globalThis,'fetch',async(url:RequestInfo|URL,init?:RequestInit)=>{
    const body=JSON.parse(String(init?.body));
    if(url===archiveUrl){
      assert.deepEqual(body,['GET','last-bid:v1:evidence:'+hash(order)]);
      return archiveResult===undefined?new Response(null,{status:503}):Response.json({result:archiveResult});
    }
    return Response.json({result:await deps.rpc(body.method,body.params)});
  });
  const response=await GET(new Request(`https://lastbid.example/api/receipt?cluster=mainnet-beta&signature=${receiptSignature}`));
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.evidenceState,evidenceState);
  assert.deepEqual(body.evidence,evidenceState==='matched'?order:null);
  assert.equal(body.orderMessageState,'unbound');
  assert.equal(body.swap.proceedsLamports,'40000');
  assert.equal(body.netSolChangeLamports,'2069251');
});

test('the exit route abandons a cancelled request before provider work',async t=>{
  const {POST}=await import('../app/api/exit/route.ts');
  const request=new Request('https://lastbid.example/api/exit',{
    method:'POST',body:JSON.stringify({step:'preview',wallet,source}),signal:AbortSignal.abort(),
  });
  const fetch=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected provider request.');});
  const response=await POST(request);
  assert.equal(response.status,503);
  assert.equal(fetch.mock.callCount(),0);
});
