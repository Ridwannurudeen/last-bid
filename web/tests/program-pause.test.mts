import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {Connection,Keypair,PublicKey,SystemProgram,Transaction} from '@solana/web3.js';
import {runPause} from '../../scripts/prepare-program-pause.ts';
import {CONFIG_INITIALIZATION_SLOT_OFFSET,CONFIG_PAUSED_OFFSET,CONFIG_SIZE,CONFIG_VERSION_OFFSET} from '../../src/chain-layout.ts';
import {discriminator,pda} from '../lib/server/abi.ts';
import {GENESIS} from '../lib/server/devnet.ts';
import {pauseConnection} from '../lib/server/program-pause.ts';
import {signatureId} from '../ui/wallet.ts';

const loader='BPFLoaderUpgradeab1e11111111111111111111111';
const addr=()=>Keypair.generate().publicKey;
const wrongNetwork='unexpected-genesis';

function fixture(){
  const payer=Keypair.generate(),program=addr(),configAddress=pda(program,'config'),blockhash=addr().toBase58();
  const identity=['mainnet-beta',program.toBase58(),payer.publicKey.toBase58()];
  const env={LAST_BID_MAINNET_PROGRAM_ID:identity[1],LAST_BID_MAINNET_RPC_URL:'https://rpc.example.test'};
  const config=Buffer.alloc(CONFIG_SIZE);
  discriminator('account:Config').copy(config);
  payer.publicKey.toBuffer().copy(config,8);
  addr().toBuffer().copy(config,40);
  config.writeBigUInt64LE(42n,72);
  config.writeBigUInt64LE(31n,CONFIG_VERSION_OFFSET);
  config.writeBigUInt64LE(50n,CONFIG_INITIALIZATION_SLOT_OFFSET);
  const account=(owner:string,bytes:Buffer,lamports:number,executable=false)=>
    ({owner,lamports,executable,data:[bytes.toString('base64'),'base64'],rentEpoch:0});
  const state={genesis:GENESIS['mainnet-beta'],slot:100,feeSlot:101,simSlot:102,height:170,minValidity:200,fee:5000,
    balance:8000,verifiedBlockhash:true,programOwner:loader,configOwner:identity[1],
    simulationEdit:(_data:Buffer)=>{},finalized:null as ReturnType<typeof finalizedRecord>|null};
  const calls:string[]=[];
  const connection=new Connection(env.LAST_BID_MAINNET_RPC_URL,{fetch:async(_url,init)=>{
    assert.equal(typeof init?.body,'string');
    const request=JSON.parse(String(init?.body)) as {id:string;method:string;params:unknown[]};
    const {id,method,params}=request;
    const res=(result:unknown)=>Response.json({jsonrpc:'2.0',id,result});
    const ctx=(slot:number,value:unknown)=>({context:{slot},value});
    calls.push(method);
    if(method==='getGenesisHash')return res(state.genesis);
    if(method==='getMultipleAccounts'){
      const read=params[1] as {minContextSlot?:number;commitment:string};
      assert.equal(read.commitment,'finalized');
      const addresses=params[0];
      assert.deepEqual(addresses,[identity[1],configAddress.toBase58(),...(read.minContextSlot===undefined?[identity[2]]:[])]);
      if(read.minContextSlot!==undefined)assert.equal(read.minContextSlot,state.finalized?.slot);
      return res(ctx(state.slot,[account(state.programOwner,Buffer.alloc(36),2000,true),
        account(state.configOwner,config,10000),
        ...(read.minContextSlot===undefined?[account(SystemProgram.programId.toBase58(),Buffer.alloc(0),state.balance)]:[])]));
    }
    if(method==='getLatestBlockhash'){
      assert.deepEqual(params,[{commitment:'finalized',minContextSlot:state.slot}]);
      return res(ctx(101,{blockhash,lastValidBlockHeight:state.minValidity}));
    }
    if(method==='getFeeForMessage'){
      assert.equal((params[1] as {commitment:string}).commitment,'finalized');
      return res(ctx(state.feeSlot,state.fee));
    }
    if(method==='simulateTransaction'){
      assert.deepEqual(params[1],{commitment:'finalized',minContextSlot:101,sigVerify:false,
        replaceRecentBlockhash:false,accounts:{encoding:'base64',addresses:[configAddress.toBase58()]},encoding:'base64'});
      const tx=Transaction.from(Buffer.from(String(params[0]),'base64'));
      assert.equal(tx.signature,null);
      assert.equal(tx.instructions.length,1);
      const ix=tx.instructions[0];
      assert.equal(ix.programId.toBase58(),identity[1]);
      const resume=ix.data.length===16;
      assert.equal(ix.data.toString('hex'),resume?'01a633aa7f208dce'+config.subarray(CONFIG_VERSION_OFFSET,CONFIG_VERSION_OFFSET+8).toString('hex'):'5b3c7dc0b0e1a6da01');
      assert.deepEqual(ix.keys.map(k=>[k.pubkey.toBase58(),k.isSigner,k.isWritable]),[[configAddress.toBase58(),false,true],[identity[2],true,true]]);
      const after=Buffer.from(config);
      after[CONFIG_PAUSED_OFFSET]=resume?0:1;
      after.writeBigUInt64LE(config.readBigUInt64LE(CONFIG_VERSION_OFFSET)+1n,CONFIG_VERSION_OFFSET);
      state.simulationEdit(after);
      return res(ctx(state.simSlot,{err:null,logs:[],accounts:[account(state.configOwner,after,10000)]}));
    }
    if(method==='getBlockHeight'){
      assert.deepEqual(params,[{commitment:'confirmed',minContextSlot:Math.max(state.feeSlot,state.simSlot)}]);
      return res(state.height);
    }
    if(method==='isBlockhashValid'){
      assert.deepEqual(params,[blockhash,{commitment:'confirmed',minContextSlot:Math.max(state.feeSlot,state.simSlot)}]);
      return res(ctx(103,state.verifiedBlockhash));
    }
    if(method==='getTransaction'){
      assert.deepEqual(params[1],{commitment:'finalized',maxSupportedTransactionVersion:0});
      return res(state.finalized);
    }
    assert.fail('Unexpected RPC method '+method);
  }});
  function prepare(){return runPause(['--prepare',...identity],env,()=>connection);}
  function prepareResume(version='32'){return runPause(['--prepare-resume',...identity,version],env,()=>connection);}
  function prepareRepause(version='32'){return runPause(['--prepare-repause',...identity,version],env,()=>connection);}
  function verifyResume(signature:string,digest:string,prior='32'){
    return runPause(['--verify-resume',...identity,signature,digest,prior],env,()=>connection);
  }
  function verify(signature:string,digest:string,prior='31'){
    return runPause(['--verify',...identity,signature,digest,prior],env,()=>connection);
  }
  function paused(version=32n){
    config[CONFIG_PAUSED_OFFSET]=1;
    config.writeBigUInt64LE(version,CONFIG_VERSION_OFFSET);
  }
  return {payer,state,calls,identity,env,prepare,verify,prepareResume,prepareRepause,verifyResume,paused,config,configAddress};
}

// Produce a synthetic finalized RPC record with the fixture's ephemeral admin.
function finalizedRecord(tx:Transaction,payer:Keypair){
  tx.sign(payer);
  assert(tx.signature);
  const message=tx.compileMessage();
  return {version:'legacy',slot:120,transaction:{signatures:[signatureId(tx.signature)],message:{
    accountKeys:message.accountKeys.map(key=>key.toBase58()),header:message.header,
    instructions:message.instructions,recentBlockhash:message.recentBlockhash}},
  meta:{err:null as null|{InstructionError:[number,string]},fee:5000,preBalances:[8000,10000,2000],postBalances:[3000,10000,2000]}};
}

test('prepares only the exact unsigned pause with a finalized snapshot, simulation and expiry',async()=>{
  const f=fixture(),result=await f.prepare();
  assert.equal(result.status,'prepared');
  assert.equal(result.feeLamports,'5000');
  assert.equal(result.priorConfigVersion,'31');
  assert.equal(result.expectedConfigVersion,'32');
  assert.equal(result.lastValidBlockHeight,200);
  const tx=Transaction.from(Buffer.from(result.transactionBase64,'base64'));
  assert.equal(tx.signature,null);
  assert.equal(tx.feePayer?.toBase58(),f.payer.publicKey.toBase58());
  assert.equal(tx.serializeMessage().toString('base64'),result.messageBase64);
  assert.equal(createHash('sha256').update(tx.serializeMessage()).digest('hex'),result.messageSha256);
  assert.equal(f.config[CONFIG_PAUSED_OFFSET],0);
  assert.deepEqual(f.calls,['getGenesisHash','getMultipleAccounts','getLatestBlockhash','getFeeForMessage','simulateTransaction','getBlockHeight','isBlockhashValid']);
});

test('resume requires an explicit exact paused version and simulation changing only pause and version',async()=>{
  const f=fixture(),never=()=>assert.fail('Invalid resume contacted RPC');
  for(const args of [[],['032'],['-1'],['1.5'],[String((1n<<64n)-1n)],['32','--execute']]){
    await assert.rejects(runPause(['--prepare-resume',...f.identity,...args],f.env,never),/Usage|version/);
  }
  await assert.rejects(f.prepareResume('31'),/paused/);
  f.paused(33n);
  await assert.rejects(f.prepareResume('32'),/version/);
  assert(!f.calls.includes('getLatestBlockhash'));
  f.paused();
  for(const edit of [(data:Buffer)=>data.writeBigUInt64LE(43n,72),(data:Buffer)=>data.writeBigUInt64LE(34n,CONFIG_VERSION_OFFSET),
    (data:Buffer)=>data.writeUInt8(1,CONFIG_PAUSED_OFFSET)]){
    f.state.simulationEdit=edit;
    await assert.rejects(f.prepareResume(),/exact resume/);
  }
  const version=0xfedcba9876543210n;
  f.state.simulationEdit=()=>{};f.paused(version);
  const prepared=await f.prepareResume(String(version));
  assert.equal(prepared.status,'prepared');
  assert.equal(prepared.schema,'last-bid-program-resume/1');
  assert.equal(prepared.priorConfigVersion,String(version));
  assert.equal(prepared.expectedConfigVersion,String(version+1n));
  const tx=Transaction.from(Buffer.from(prepared.transactionBase64,'base64'));
  assert.equal(tx.signature,null);
  assert.equal(tx.instructions[0].data.toString('hex'),'01a633aa7f208dce1032547698badcfe');
  assert.equal(createHash('sha256').update(tx.serializeMessage()).digest('hex'),prepared.messageSha256);
  assert.equal(f.config[CONFIG_PAUSED_OFFSET],1);
});

test('resume verifies only the signed version-bound message and exact finalized successor',async()=>{
  const f=fixture();f.paused();
  const prepared=await f.prepareResume();
  assert.equal(prepared.status,'prepared');
  const tx=Transaction.from(Buffer.from(prepared.transactionBase64,'base64'));
  const finalized=finalizedRecord(tx,f.payer),[signature]=finalized.transaction.signatures;
  assert.equal((await f.verifyResume(signature,prepared.messageSha256)).status,'awaiting-finality');
  f.state.finalized=finalized;f.state.slot=121;
  f.paused(33n);
  await assert.rejects(f.verifyResume(signature,prepared.messageSha256),/resumed/);
  f.config[CONFIG_PAUSED_OFFSET]=0;
  for(const version of [32n,34n,35n]){
    f.config.writeBigUInt64LE(version,CONFIG_VERSION_OFFSET);
    await assert.rejects(f.verifyResume(signature,prepared.messageSha256),/resumed/);
  }
  f.config.writeBigUInt64LE(33n,CONFIG_VERSION_OFFSET);
  await assert.rejects(f.verifyResume(signature,prepared.messageSha256,'31'),/differs/);
  await assert.rejects(f.verifyResume(signature,'ab'.repeat(32)),/differs/);
  await assert.rejects(f.verify(signature,prepared.messageSha256),/differs/);
  const result=await f.verifyResume(signature,prepared.messageSha256);
  assert.equal(result.status,'finalized-resumed');
  assert.equal(result.schema,'last-bid-program-resume/1');
  assert.equal(result.expectedConfigVersion,'33');
  assert.equal(result.observedConfigVersion,'33');
  assert.equal(result.transactionSlot,120);
  assert.equal(result.observedSlot,121);
  tx.instructions[0].data=Buffer.from('5b3c7dc0b0e1a6da00','hex');
  const legacy=finalizedRecord(tx,f.payer);
  f.state.finalized=legacy;
  await assert.rejects(f.verifyResume(legacy.transaction.signatures[0],createHash('sha256').update(tx.serializeMessage()).digest('hex')),/differs/);
});

test('only explicit repause reviews another pause of the same incident and verifies via the pause mode',async()=>{
  const f=fixture();
  await assert.rejects(f.prepareRepause('31'),/paused/);
  f.paused();
  await assert.rejects(f.prepareRepause('31'),/version/);
  assert.equal((await f.prepare()).status,'already-paused');
  assert(!f.calls.includes('getLatestBlockhash'));
  f.state.simulationEdit=data=>data.writeUInt8(0,CONFIG_PAUSED_OFFSET);
  await assert.rejects(f.prepareRepause(),/exact pause/);
  f.state.simulationEdit=()=>{};
  const prepared=await f.prepareRepause();
  assert.equal(prepared.status,'prepared');
  assert.equal(prepared.schema,'last-bid-program-pause/1');
  assert.equal(prepared.priorConfigVersion,'32');
  assert.equal(prepared.expectedConfigVersion,'33');
  const tx=Transaction.from(Buffer.from(prepared.transactionBase64,'base64'));
  assert.equal(tx.signature,null);
  assert.equal(tx.instructions[0].data.toString('hex'),'5b3c7dc0b0e1a6da01');
  const finalized=finalizedRecord(tx,f.payer),[signature]=finalized.transaction.signatures;
  f.state.finalized=finalized;f.state.slot=121;f.paused(33n);
  assert.equal((await f.verify(signature,prepared.messageSha256,'32')).status,'finalized-paused');
  await assert.rejects(f.prepareResume('32'),/version/);
});

test('already paused returns the finalized observation and prepares no duplicate message',async()=>{
  const f=fixture();f.paused();f.state.balance=0;
  const result=await f.prepare();
  assert.equal(result.status,'already-paused');
  assert.equal(result.priorConfigVersion,'32');
  assert(!('transactionBase64' in result));
  assert.deepEqual(f.calls,['getGenesisHash','getMultipleAccounts']);
});

test('refuses another network, loader, admin, invalid config layout and unapproved target before quoting',async()=>{
  const f=fixture();f.state.genesis=wrongNetwork;
  await assert.rejects(f.prepare(),/genesis/);
  assert.deepEqual(f.calls,['getGenesisHash']);
  f.state.genesis=GENESIS['mainnet-beta'];f.state.programOwner=SystemProgram.programId.toBase58();
  await assert.rejects(f.prepare(),/unexpected owner/);
  f.state.programOwner=loader;
  addr().toBuffer().copy(f.config,8);
  await assert.rejects(f.prepare(),/admin or initialization/);
  f.payer.publicKey.toBuffer().copy(f.config,8);f.config[CONFIG_PAUSED_OFFSET]=2;
  await assert.rejects(f.prepare(),/supported layout/);
  const never=()=>assert.fail('Target setup contacted RPC');
  await assert.rejects(runPause(['--prepare',...f.identity],{},never),/approved Last Bid program/);
  await assert.rejects(runPause(['--prepare',...f.identity],{...f.env,LAST_BID_DEVNET_PROGRAM_ID:f.identity[1]},never),/separately approved/);
  await assert.rejects(runPause(['--prepare',...f.identity,'--execute'],f.env,never),/Usage/);
  assert.throws(()=>pauseConnection('mainnet-beta',{LAST_BID_MAINNET_RPC_URL:'http://rpc.example.test'},AbortSignal.timeout(100)),/trusted HTTPS RPC/);
  assert(!f.calls.includes('getLatestBlockhash'));
});

test('fails closed on fee, stale simulation, unexpected writes, overflow and blockhash expiry',async()=>{
  const f=fixture();
  f.state.balance=4999;
  await assert.rejects(f.prepare(),/fee within the admin wallet balance/);
  f.state.balance=8000;f.state.simSlot=100;
  await assert.rejects(f.prepare(),/Unsigned simulation/);
  f.state.simSlot=102;f.state.simulationEdit=data=>data.writeBigUInt64LE(43n,72);
  await assert.rejects(f.prepare(),/exact pause/);
  f.state.simulationEdit=()=>{};f.state.height=181;
  await assert.rejects(f.prepare(),/too little remaining validity/);
  f.state.height=170;f.state.verifiedBlockhash=false;
  await assert.rejects(f.prepare(),/expired/);
  f.config.writeBigUInt64LE((1n<<64n)-1n,CONFIG_VERSION_OFFSET);
  await assert.rejects(f.prepare(),/cannot be incremented/);
});

test('reads exact finalized signed bytes, reports latest paused state and separates unobserved finality',async()=>{
  const f=fixture(),prepared=await f.prepare();
  assert.equal(prepared.status,'prepared');
  const tx=Transaction.from(Buffer.from(prepared.transactionBase64,'base64'));
  const finalized=finalizedRecord(tx,f.payer),[signature]=finalized.transaction.signatures;
  const result=await f.verify(signature,prepared.messageSha256);
  assert.equal(result.status,'awaiting-finality');
  f.state.finalized=finalized;f.state.slot=121;f.paused(33n);
  const observed=await f.verify(signature,prepared.messageSha256);
  assert.equal(observed.status,'finalized-paused');
  assert.equal(observed.transactionSlot,120);
  assert.equal(observed.observedSlot,121);
  assert.equal(observed.expectedConfigVersion,'32');
  assert.equal(observed.observedConfigVersion,'33');
  assert.equal(observed.feeLamports,'5000');
});

test('rejects altered hash or signature, failed transactions, stale finalized context and unpaused readback',async()=>{
  const f=fixture(),prepared=await f.prepare();
  assert.equal(prepared.status,'prepared');
  const tx=Transaction.from(Buffer.from(prepared.transactionBase64,'base64'));
  const finalized=finalizedRecord(tx,f.payer),[signature]=finalized.transaction.signatures;
  f.state.finalized=finalized;f.state.slot=121;
  await assert.rejects(f.verify(signature,'ab'.repeat(32)),/differs from the original review/);
  await assert.rejects(f.verify(signature,prepared.messageSha256),/remains paused/);
  f.paused();f.state.slot=119;
  await assert.rejects(f.verify(signature,prepared.messageSha256),/context is stale/);
  f.state.slot=121;finalized.meta.err={InstructionError:[0,'InvalidInstructionData']};
  await assert.rejects(f.verify(signature,prepared.messageSha256),/not a successful/);
  finalized.meta.err=null;
  const badSignature=signatureId(Buffer.alloc(64,2));
  finalized.transaction.signatures=[badSignature];
  await assert.rejects(f.verify(badSignature,prepared.messageSha256),/differs from the original review/);
});
