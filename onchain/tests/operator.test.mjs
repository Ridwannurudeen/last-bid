import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp,open,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getBase58Decoder} from '@solana/kit';
import {Keypair,PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import {MINT_SIZE,TOKEN_PROGRAM_ID} from '@solana/spl-token';
import {parse,run,initIx,strict,operatorRpc} from '../scripts/operator.mjs';
const id=new PublicKey('Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt');
async function loopbackRpc(t,reply,signal){
  const calls=[];
  const server=createServer(async(req,res)=>{
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    calls.push({method:body.method,time:performance.now(),socket:req.socket});
    const {status=200,headers={},value=100,bodyReady}=reply(body,calls.length);
    res.writeHead(status,{'content-type':'application/json',...headers});
    if(bodyReady){res.flushHeaders();await bodyReady;}
    res.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:value}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const endpoint='http://127.0.0.1:'+server.address().port;
  return {rpc:operatorRpc(endpoint,signal),endpoint,calls};
}

test('operator spaces real HTTP requests, reuses the connection and honors Retry-After on reads',async t=>{
  const {rpc,calls}=await loopbackRpc(t,(_request,attempt)=>attempt===1?{status:429,headers:{'retry-after':'1'}}:{});
  assert.deepEqual(await Promise.all([rpc.getBlockHeight('finalized'),rpc.getBlockHeight('confirmed')]),[100,100]);
  assert.equal(calls.length,3);
  assert.equal(new Set(calls.map(c=>c.socket)).size,1);
  assert(calls[1].time-calls[0].time>=975);
  assert(calls[2].time-calls[1].time>=625);
});

test('slow response bodies preserve wire spacing and a queued caller can cancel independently',async t=>{
  const first=Promise.withResolvers(),release=Promise.withResolvers();
  const {rpc,endpoint,calls}=await loopbackRpc(t,(_request,attempt)=>{
    if(attempt===1){first.resolve();return {bodyReady:release.promise};}
    return {};
  });
  const heights=Promise.all(['processed','confirmed','finalized'].map(c=>rpc.getBlockHeight(c)));
  await first.promise;
  const controller=new AbortController(),other=operatorRpc(endpoint,controller.signal);
  const cancelled=other.getBlockHeight('confirmed');
  controller.abort();
  const until=performance.now()+500;
  const abortCheck=assert.rejects(cancelled,/abort/i).then(()=>assert(performance.now()<until,'queued cancellation waited for another caller'));
  const unblock=setTimeout(release.resolve,1600);
  try{
    const [results,aborted]=await Promise.allSettled([heights,abortCheck]);
    assert.deepEqual(results,{status:'fulfilled',value:[100,100,100]});
    assert.equal(calls.length,3);
    assert(calls[2].time-calls[1].time>=625,'queued wire requests were sent back-to-back');
    if(aborted.status==='rejected')throw aborted.reason;
  }finally{clearTimeout(unblock);release.resolve();}
});

test('429 retry limits and cancellation apply to reads while a failed send has exactly one HTTP attempt',async t=>{
  const limited=await loopbackRpc(t,()=>({status:429}));
  await assert.rejects(limited.rpc.getBlockHeight('finalized'),/429/);
  assert.equal(limited.calls.length,3);
  await assert.rejects(limited.rpc.sendRawTransaction(Uint8Array.of(1),{skipPreflight:false,preflightCommitment:'finalized'}),/429/);
  assert.deepEqual(limited.calls.map(c=>c.method),['getBlockHeight','getBlockHeight','getBlockHeight','sendTransaction']);
  const controller=new AbortController();
  const aborted=await loopbackRpc(t,()=>{setTimeout(()=>controller.abort(),30);return {status:429,headers:{'retry-after':'3'}};},controller.signal);
  const settled=await Promise.allSettled([aborted.rpc.getBlockHeight('finalized'),aborted.rpc.getBlockHeight('confirmed')]);
  assert(settled.every(r=>r.status==='rejected'&&/abort/i.test(r.reason.message)));
  assert.equal(aborted.calls.length,1);
});
test('operator commands are dry-run by default and reject mainnet writes',async()=>{
  assert.equal((await run(['create-mint'])).state,'DRY_RUN_ONLY');
  assert.equal((await run(['fund-treasury','--cluster','mainnet-beta'])).state,'DRY_RUN_ONLY');
  assert.throws(()=>parse(['fund-treasury','--cluster','mainnet-beta','--execute','DEVNET']),/No mainnet writes/);
  await assert.rejects(run(['create-mint','--execute','DEVNET'],{}),/not authorized/);
  assert.throws(()=>parse(['create-mint','--cluster','devnet','--cluster','mainnet-beta']),/repeated/);
});
test('initialize instruction uses independent attestor, loader authority PDA, and exact terms',()=>{
  const signer=new PublicKey('So11111111111111111111111111111111111111112');
  const attest=new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  const tx=initIx(id,signer,25000n,100000n,30000n,attest);
  assert.equal(tx.keys.length,5);assert.equal(tx.keys[1].pubkey.toBase58(),signer.toBase58());assert.ok(tx.keys[1].isSigner);
  assert.equal(tx.keys[4].pubkey.toBase58(),SystemProgram.programId.toBase58());
  assert.equal(tx.data.readBigUInt64LE(8),25000n);assert.equal(tx.data.readBigUInt64LE(16),100000n);
  assert.equal(new PublicKey(tx.data.subarray(32,64)).toBase58(),attest.toBase58());
  assert.equal(initIx(id,signer,25000n,100000n,0n,attest).data.readBigUInt64LE(24),0n);
  assert.throws(()=>initIx(id,signer,0n,100000n,0n,attest),/Price must be positive/);
  assert.throws(()=>strict('-3'));
});

async function operation(t,command='create-mint'){
  const dir=await mkdtemp(join(tmpdir(),'last-bid-devnet-'));
  t.after(()=>rm(dir,{recursive:true}));
  const payer=Keypair.generate(),address=()=>Keypair.generate().publicKey.toBase58();
  const authority=payer.publicKey.toBase58(),program=address(),mint=address(),seller=address();
  const terms={
    'create-mint':['--token-program','token-2022'],
    initialize:['--program',program,'--price','100','--fee','40','--resale-price','0','--attestor',address()],
    'fund-treasury':['--program',program,'--fund-lamports','15','--max-fund-lamports','20'],
    'mint-fixture':['--mint',mint,'--seller',seller,'--units','250','--token-program','spl'],
  };
  const common=['--operation-id','review-01','--journal-dir',dir];
  const execute=[command,...common,'--authority',authority,...terms[command],'--operator-file','synthetic-only','--execute','DEVNET'];
  const status=['operation-status',...common];
  const env={LAST_BID_CONFIRM_DEVNET_WRITE:'OWNER_APPROVED_DEVNET_ONLY',LAST_BID_DEVNET_FIXTURE_MINTS:mint};
  const calls={keys:0,sends:0,blocks:0},journal=join(dir,'last-bid-devnet-operation-review-01.json');
  const state={lost:false,record:null,genesis:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'};
  const rpc={
    async getGenesisHash(){return state.genesis;},
    async getAccountInfo(key,commitment){
      assert.equal(commitment,'finalized');
      if(key.toBase58()===program)return {executable:true,owner:new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')};
      if(key.toBase58()===mint){
        const data=Buffer.alloc(MINT_SIZE);data.writeUInt32LE(1);payer.publicKey.toBuffer().copy(data,4);data[45]=1;
        return {owner:TOKEN_PROGRAM_ID,data};
      }
      return command==='fund-treasury'?{owner:new PublicKey(program)}:null;
    },
    async getBalance(){return 5;},
    async getMinimumBalanceForRentExemption(){return 1500000;},
    async getLatestBlockhash(){calls.blocks++;return {blockhash:address(),lastValidBlockHeight:500};},
    async sendRawTransaction(wire,options){
      calls.sends++;
      assert.deepEqual(options,{skipPreflight:false,preflightCommitment:'finalized'});
      const tx=Transaction.from(wire),message=tx.compileMessage();
      const signatures=tx.signatures.map(s=>getBase58Decoder().decode(s.signature));
      const saved=JSON.parse(await readFile(journal,'utf8'));
      assert.equal(saved.signature,signatures[0]);assert.equal(saved.authority,authority);
      assert.equal(saved.messageSha256,createHash('sha256').update(message.serialize()).digest('hex'));
      assert.equal(saved.blockhash,message.recentBlockhash);assert.equal(saved.lastValidBlockHeight,500);
      assert.deepEqual(saved.signers,tx.signatures.map(s=>s.publicKey.toBase58()));
      assert.deepEqual(saved.instructions,message.instructions);
      if(command==='create-mint')assert.equal(saved.mint,saved.signers[1]);
      assert(!JSON.stringify(saved).includes('synthetic-only'));
      assert(tx.verifySignatures());
      state.record={slot:120,version:'legacy',transaction:{signatures,message},meta:{err:null,fee:5000}};
      if(state.lost)throw Error('response lost');
      return signatures[0];
    },
    async confirmTransaction({signature,abortSignal},commitment){
      assert(abortSignal instanceof AbortSignal);
      assert.equal(commitment,'finalized');assert.equal(signature,state.record.transaction.signatures[0]);
      return {context:{slot:121},value:{err:state.record.meta.err}};
    },
    async getTransaction(signature,options){
      assert.deepEqual(options,{commitment:'finalized',maxSupportedTransactionVersion:0});
      return state.record;
    },
  };
  const deps={connection:async(cluster,disableRetry)=>{assert.equal(cluster,'devnet');assert.equal(disableRetry,true);return rpc;},
    keyFromFile:async()=>{calls.keys++;return payer;}};
  return {execute,status,env,dir,journal,calls,state,rpc,deps};
}

test('all four approved Devnet operations persist before submission and recover lost responses without signing again',async t=>{
  for(const command of ['initialize','fund-treasury','create-mint','mint-fixture']){
    const {execute,status,env,dir,journal,calls,state,rpc,deps}=await operation(t,command);
    state.lost=true;
    await assert.rejects(run(execute,env,deps),/Do not resend/);
    assert(state.record);
    assert.equal((await readdir(dir)).length,1);
    const before=await readFile(journal,'utf8'),record=state.record;
    state.record=null;
    assert.equal((await run(status,{},deps)).state,'UNRESOLVED_DEVNET');
    state.record=record;
    rpc.getAccountInfo=async()=>assert.fail('Mutable precondition read on replay');
    deps.keyFromFile=async()=>assert.fail('Signer read on replay');
    const recovered=await run(status,{},deps);
    assert.equal(recovered.state,'FINALIZED_DEVNET');
    assert.equal(recovered.signature,record.transaction.signatures[0]);
    assert.equal((await run(execute,env,deps)).signature,recovered.signature);
    assert.equal(await readFile(journal,'utf8'),before);
    assert.deepEqual(calls,{keys:1,sends:1,blocks:1});
  }
});

test('a recomputed local checksum cannot substitute different intent or displayed details for a signed transaction',async t=>{
  const other=Keypair.generate().publicKey.toBase58();
  const edits={
    'fund-treasury':[r=>{r.terms['fund-lamports']=r.lamports='14';},r=>{r.treasury=other;},r=>{r.program=other;}],
    initialize:[r=>{r.terms.price='101';},r=>{r.terms.attestor=other;},r=>{r.config=other;}],
    'create-mint':[r=>{r.rentLamports++;},r=>{r.decimals=1;},r=>{r.terms['token-program']='spl';r.tokenProgram=TOKEN_PROGRAM_ID.toBase58();}],
    'mint-fixture':[r=>{r.terms.units=r.units='251';},r=>{r.seller=other;},r=>{r.tokenAccount=other;},r=>{r.mint=other;},r=>{r.command=[r.command];}],
  };
  for(const [command,changes] of Object.entries(edits)){
    const {execute,status,env,journal,calls,deps}=await operation(t,command);
    const original=await run(execute,env,deps);
    assert.equal(original.state,'FINALIZED_DEVNET');
    const saved=JSON.parse(await readFile(journal,'utf8'));
    delete saved.recordSha256;
    for(const edit of [...changes,r=>{r.accountKeys[0]=other;},r=>{r.instructions[0].data='1';},r=>{r.terms.extra='unsupported';}]){
      const record=structuredClone(saved);edit(record);
      const recordSha256=createHash('sha256').update(JSON.stringify(record)).digest('hex');
      await writeFile(journal,JSON.stringify({...record,recordSha256}));
      await assert.rejects(run(status,{},deps),/journal|intent/i,command);
    }
    if(command==='fund-treasury'){
      assert.deepEqual(original.localChecks,{maxFundLamports:'20',priorBalanceLamports:'5'});
      assert.equal(original.terms['max-fund-lamports'],undefined);
      assert.equal(original.priorBalanceLamports,undefined);
    }
    assert.deepEqual(calls,{keys:1,sends:1,blocks:1});
  }
});

test('same-id execution races allow one signer and one submission, conflicting terms cannot reuse the journal',async t=>{
  const {execute,env,calls,deps}=await operation(t,'fund-treasury');
  const results=await Promise.allSettled([run(execute,env,deps),run(execute,env,deps)]);
  assert(results.some(r=>r.status==='fulfilled'&&r.value.state==='FINALIZED_DEVNET'));
  for(const changed of ['20','15',execute[execute.indexOf('--authority')+1]]){
    await assert.rejects(run(execute.map(x=>x===changed?'16':x),env,deps),/intent|authority/i);
  }
  assert.deepEqual(calls,{keys:1,sends:1,blocks:1});
});

test('an absent, corrupt or unwriteable operation journal and wrong authority cannot submit',async t=>{
  const {execute,status,env,dir,journal,calls,deps}=await operation(t);
  await assert.rejects(run(status,{},deps),/journal/i);
  await assert.rejects(run(execute.map(x=>x==='review-01'?'../escape':x),env,deps),/operation-id/);
  await assert.rejects(run(execute.map(x=>x===dir?join(dir,'absent'):x),env,deps));
  await writeFile(journal,'{');
  await assert.rejects(run(execute,env,deps),/journal/i);
  assert.deepEqual(calls,{keys:0,sends:0,blocks:0});
  await assert.rejects(run(execute.map(x=>x==='review-01'?'other':x),env,{...deps,keyFromFile:async()=>Keypair.generate()}),/authority/);
  assert.equal(calls.sends,0);
});

test('a failed durable flush blocks the send and leaves the operation ID read-only',async t=>{
  const {execute,env,calls,deps}=await operation(t);
  const handle=await open(new URL(import.meta.url),'r');
  const prototype=Object.getPrototypeOf(handle);
  await handle.close();
  t.mock.method(prototype,'sync',async()=>{throw Error('journal sync failed');},{times:1});
  await assert.rejects(run(execute,env,deps),/journal sync failed/);
  assert.equal((await run(execute,env,deps)).state,'UNRESOLVED_DEVNET');
  assert.deepEqual(calls,{keys:1,sends:0,blocks:1});
});

test('a mismatched send signature or contradictory confirmation is never reported as a successful submission',async t=>{
  for(const kind of ['signature','confirmation']){
    const {execute,status,env,calls,rpc,deps}=await operation(t);
    const submit=rpc.sendRawTransaction;
    if(kind==='signature')rpc.sendRawTransaction=async(...args)=>{await submit(...args);return '1'.repeat(64);};
    else rpc.confirmTransaction=async()=>({context:{slot:121},value:{err:'AccountNotFound'}});
    await assert.rejects(run(execute,env,deps),/Do not resend/);
    assert.equal((await run(status,{},deps)).state,'FINALIZED_DEVNET');
    assert.deepEqual(calls,{keys:1,sends:1,blocks:1});
  }
});

test('operation status binds the exact signed message, both mint signers, metadata and network',async t=>{
  const {execute,status,env,calls,state,deps}=await operation(t);
  assert.equal((await run(execute,env,deps)).state,'FINALIZED_DEVNET');
  const record=state.record,{message,signatures}=record.transaction;
  for(const bad of [{...record,meta:null},{...record,meta:{}},{...record,slot:0},{...record,version:0},
    {...record,meta:{fee:5000,err:' '}},{...record,meta:{fee:5000,err:null,status:{Err:'AccountNotFound'}}},
    {...record,transaction:{message,signatures:signatures.slice(0,1)}},
    {...record,transaction:{message,signatures:[signatures[0],'1'.repeat(64)]}},
    {...record,transaction:{message,signatures:[signatures[1],signatures[0]]}}]){
    state.record=bad;
    await assert.rejects(run(status,{},deps));
  }
  state.record=record;
  const previous=message.recentBlockhash;message.recentBlockhash=id.toBase58();
  await assert.rejects(run(status,{},deps));
  message.recentBlockhash=previous;
  state.record.meta.err={InstructionError:[0,'Custom']};
  assert.equal((await run(status,{},deps)).state,'FAILED_DEVNET');
  state.genesis='other-chain';
  await assert.rejects(run(status,{},deps),/network|genesis/i);
  assert.deepEqual(calls,{keys:1,sends:1,blocks:1});
});

test('cancelling while waiting for confirmation leaves the signed operation available for read-only recovery',async t=>{
  const {execute,status,env,deps,calls,rpc}=await operation(t);
  const cancellation=new AbortController();
  rpc.confirmTransaction=async({abortSignal})=>{
    setImmediate(()=>cancellation.abort());
    await once(abortSignal,'abort');
    abortSignal.throwIfAborted();
  };
  await assert.rejects(run(execute,env,{...deps,signal:cancellation.signal}),/Do not resend/);
  assert.equal(cancellation.signal.aborted,true);
  assert.equal((await run(status,{},deps)).state,'FINALIZED_DEVNET');
  assert.deepEqual(calls,{keys:1,sends:1,blocks:1});
});
