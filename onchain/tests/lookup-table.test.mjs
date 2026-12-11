import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LiteSVM} from 'litesvm';
import {getBase58Decoder,getTransactionDecoder} from '@solana/kit';
import {AddressLookupTableProgram,Keypair,PublicKey,SYSVAR_SLOT_HASHES_PUBKEY,SystemProgram} from '@solana/web3.js';
import {staticSaleAddresses} from '../../web/lib/static-lookup.ts';
import {run} from '../scripts/operator.mjs';

const approved={LAST_BID_CONFIRM_DEVNET_WRITE:'OWNER_APPROVED_DEVNET_ONLY'};
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'last-bid-alt-'));
  t.after(()=>rm(dir,{recursive:true}));
  const svm=new LiteSVM(),payer=Keypair.generate(),program=Keypair.generate().publicKey;
  const authority=payer.publicKey.toBase58();
  svm.airdrop(authority,100_000_000n);
  svm.warpToSlot(svm.getClock().slot+1n);
  const calls={keys:0,sends:0};
  const rpc={
    async getGenesisHash(){return 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';},
    async getAccountInfo(key,commitment){
      assert.equal(commitment,'finalized');
      if(key.equals(program))return {owner:new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'),executable:true};
      assert(key.equals(SYSVAR_SLOT_HASHES_PUBKEY));
      return {data:Buffer.from(svm.getAccount(key.toBase58()).data)};
    },
    async getAccountInfoAndContext(key,{commitment,minContextSlot}){
      assert.equal(commitment,'finalized');
      const slot=Number(svm.getClock().slot);
      assert(slot>=minContextSlot);
      const record=svm.getAccount(key.toBase58());
      const value=record.exists?{owner:new PublicKey(record.programAddress),data:Buffer.from(record.data),executable:record.executable}:null;
      return {context:{slot},value};
    },
    async getLatestBlockhash(){return {blockhash:svm.latestBlockhash(),lastValidBlockHeight:500};},
    async getMinimumBalanceForRentExemption(size){return Number(svm.minimumBalanceForRentExemption(BigInt(size)));},
    async getFeeForMessage(message){assert.equal(message.instructions.length,3);return {value:5000};},
    async sendRawTransaction(wire,options){
      calls.sends++;
      assert.deepEqual(options,{skipPreflight:false,preflightCommitment:'finalized'});
      const result=svm.sendTransaction(getTransactionDecoder().decode(wire));
      assert.equal(typeof result.err,'undefined',result.meta?.().logs().join('\n'));
      return getBase58Decoder().decode(result.signature());
    },
    async confirmTransaction({signature,abortSignal},commitment){
      assert(abortSignal instanceof AbortSignal);
      assert.equal(commitment,'finalized');assert(signature);
      const slot=svm.getClock().slot;
      svm.warpToSlot(slot+1n);
      return {context:{slot:Number(slot)},value:{err:null}};
    },
  };
  const deps={connection:async(cluster,noRetries)=>{assert.equal(cluster,'devnet');assert(noRetries);return rpc;},
    keyFromFile:async()=>{calls.keys++;return payer;}};
  const argv=['lookup-table','--program',program.toBase58(),'--authority',authority,'--journal-dir',dir];
  const plan=await run(argv,{},deps);
  assert.equal(plan.state,'DRY_RUN_ONLY');
  assert.deepEqual(plan.addresses,staticSaleAddresses(program).map(key=>key.toBase58()));
  assert.deepEqual(await readdir(dir),[]);
  assert.deepEqual(calls,{keys:0,sends:0});
  const execute=[...argv,'--recent-slot',String(plan.recentSlot),'--table',plan.table,'--max-fund-lamports',plan.totalLamports,'--execute','DEVNET'];
  return {dir,argv,plan,execute,deps,svm,rpc,calls,authority};
}

test('one emulator transaction funds, extends and permanently freezes the exact table, then only reads',async t=>{
  const {argv,execute,plan,deps,calls,svm,authority,dir}=await fixture(t);
  const before=svm.getBalance(authority);
  const result=await run(execute,approved,deps);
  assert.equal(result.state,'VERIFIED_FROZEN_DEVNET');
  assert.equal(result.table,plan.table);
  assert.equal(before-svm.getBalance(authority),BigInt(plan.totalLamports));
  const [name]=await readdir(dir);
  const journal=JSON.parse(await readFile(join(dir,name),'utf8'));
  assert.equal(journal.signature,result.signature);
  assert.equal(journal.table,result.table);
  assert.equal((await run(argv,{},deps)).table,plan.table);
  assert.equal((await run(execute,approved,deps)).state,'VERIFIED_FROZEN_DEVNET');
  assert.deepEqual(calls,{keys:1,sends:1});
});

test('concurrent attempts and ambiguous send responses leave one journal and one submission',async t=>{
  for(const response of ['lost','mismatched']){
    const {argv,execute,deps,calls,rpc,dir}=await fixture(t);
    rpc.sendRawTransaction=async()=>{
      calls.sends++;
      assert.equal((await readdir(dir)).length,1);
      if(response==='lost')throw Error('lost response');
      return '1'.repeat(64);
    };
    const attempts=await Promise.allSettled([run(execute,approved,deps),run(execute,approved,deps)]);
    assert(attempts.every(r=>r.status==='rejected'));
    assert.equal(attempts.filter(r=>/Do not resend/.test(r.reason.message)).length,1);
    const opened=calls.keys;
    await assert.rejects(run(execute,approved,deps),/already journaled/);
    await assert.rejects(run(argv,{},deps),/already journaled/);
    assert.deepEqual(calls,{keys:opened,sends:1});
  }
});

test('a finalized table is recovered after a lost response without signing again',async t=>{
  const {argv,execute,deps,calls,rpc,svm,plan}=await fixture(t);
  const submit=rpc.sendRawTransaction;
  rpc.sendRawTransaction=async(...args)=>{
    await submit(...args);
    throw Error('acknowledgement lost after execution');
  };
  await assert.rejects(run(execute,approved,deps),/Do not resend/);
  await assert.rejects(run(argv,{},deps),/warmed up/);
  svm.warpToSlot(svm.getClock().slot+1n);
  const recovered=await run(argv,{},deps);
  assert.equal(recovered.table,plan.table);
  assert.equal(recovered.state,'VERIFIED_FROZEN_DEVNET');
  assert.deepEqual(calls,{keys:1,sends:1});
});

test('a finalized table seen in its extension slot warms up on a later read without another send',async t=>{
  const {execute,deps,rpc,svm,calls,plan}=await fixture(t);
  rpc.confirmTransaction=async()=>({context:{slot:Number(svm.getClock().slot)},value:{err:null}});
  const read=rpc.getAccountInfoAndContext;
  let presentReads=0;
  rpc.getAccountInfoAndContext=async(...args)=>{
    const result=await read(...args);
    if(result.value&&++presentReads===1)svm.warpToSlot(svm.getClock().slot+1n);
    return result;
  };
  const result=await run(execute,approved,deps);
  assert.equal(result.table,plan.table);assert.equal(result.state,'VERIFIED_FROZEN_DEVNET');
  assert.equal(presentReads,2);assert.deepEqual(calls,{keys:1,sends:1});
});

test('lookup approval pins cost, network, authority, address and exact finalized account state',async t=>{
  const {argv,execute,deps,plan,calls,rpc}=await fixture(t);
  await assert.rejects(run(execute,{},deps),/not authorized/);
  await assert.rejects(run([...execute,'--cluster','mainnet-beta'],approved,deps),/No mainnet writes/);
  await assert.rejects(run([...argv,'--execute','DEVNET'],approved,deps),/Pin the reviewed/);
  await assert.rejects(run(execute.map(x=>x===plan.totalLamports?'1':x),approved,deps),/exceeds/);
  await assert.rejects(run(execute.map(x=>x===plan.table?plan.authority:x),approved,deps),/differs/);
  await assert.rejects(run([...argv,'--recent-slot',String(plan.recentSlot-1)],{},deps),/expired/);
  await assert.rejects(run(execute,approved,{...deps,keyFromFile:async()=>Keypair.generate()}),/does not match/);
  for(const kind of ['owner','mutable','reordered','extra','deactivated','not-warm']){
    const addresses=plan.addresses.slice();
    if(kind==='reordered')addresses.reverse();
    if(kind==='extra')addresses.push(plan.authority);
    const data=Buffer.alloc(56+addresses.length*32);
    data.writeUInt32LE(1);data.writeBigUInt64LE(kind==='deactivated'?1n:2n**64n-1n,4);
    data.writeBigUInt64LE(BigInt(plan.recentSlot+(kind==='not-warm'?1:0)),12);
    if(kind==='mutable'){data[21]=1;new PublicKey(plan.authority).toBuffer().copy(data,22);}
    addresses.forEach((key,i)=>new PublicKey(key).toBuffer().copy(data,56+32*i));
    rpc.getAccountInfoAndContext=async()=>({context:{slot:plan.recentSlot+1},value:{data,
      owner:kind==='owner'?SystemProgram.programId:AddressLookupTableProgram.programId,executable:false}});
    await assert.rejects(run(execute,approved,deps),/owner|frozen/,kind);
  }
  assert.deepEqual(calls,{keys:0,sends:0});
});

test('journaled lookup recovers from finalized slot lag and a temporarily absent table in a cold run',async t=>{
  const {execute,argv,deps,rpc,svm,calls,plan}=await fixture(t);
  const send=rpc.sendRawTransaction;
  rpc.sendRawTransaction=async(...args)=>{await send(...args);throw Error('response lost');};
  await assert.rejects(run(execute,approved,deps),/Do not resend/);
  svm.warpToSlot(svm.getClock().slot+1n);
  const read=rpc.getAccountInfoAndContext;
  let attempts=0;
  const cold={...rpc,getAccountInfoAndContext:async(...args)=>{
    attempts++;
    if(attempts===1)throw Object.assign(Error('Minimum context slot has not been reached'),{code:-32016});
    const result=await read(...args);
    return attempts===2?{...result,value:null}:result;
  }};
  const result=await run(argv,{},{
    connection:async()=>cold,keyFromFile:async()=>assert.fail('Signer read during finalized recovery')
  });
  assert.equal(result.state,'VERIFIED_FROZEN_DEVNET');assert.equal(result.table,plan.table);
  assert.equal(attempts,3);assert.deepEqual(calls,{keys:1,sends:1});
});
