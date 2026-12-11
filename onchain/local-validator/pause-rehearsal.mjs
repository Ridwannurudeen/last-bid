import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {Connection,Ed25519Program,Keypair,PublicKey,VersionedTransaction} from '@solana/web3.js';
import {TOKEN_2022_PROGRAM_ID as token,getAccount} from '@solana/spl-token';
import {CONFIG_PAUSED_OFFSET,CONFIG_VERSION_OFFSET} from '../src/chain-layout.ts';
import {hash} from '../src/core.ts';
import {activityPda,ata,discriminator,parseConfig,pda} from '../web/lib/server/abi.ts';
import {pauseProof,preparePause,prepareRepause,prepareResume,verifyPause,verifyResume} from '../web/lib/server/program-pause.ts';

const [run,profile]=process.argv.slice(2);
assert(process.argv.length===4&&['hold','sales-only'].includes(profile));
assert.equal(import.meta.url,'file://'+run+'/source/onchain/validator-pause-rehearsal.mjs');
const proof=run+'/proof/',load=async path=>JSON.parse(await readFile(path,'utf8'));
const fixture=await load(proof+'fixture.json');
const genesis=(await load(proof+'genesis.json')).result;
const program=new PublicKey((await readFile(proof+'program-address.txt','utf8')).trim());
const rpc=new Connection('http://127.0.0.1:24999',{commitment:'confirmed',disableRetryOnRateLimit:true});
const base='http://127.0.0.1:24888',cluster='localnet';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(await rpc.getGenesisHash(),genesis);
assert.equal(fixture.mode,cluster);
assert.equal(fixture.profile,profile);assert.equal(fixture.genesis,genesis);assert.equal(fixture.program,program.toBase58());
const fromFile=async name=>Keypair.fromSecretKey(Uint8Array.from(await load(run+'/fixture-keys/'+name+'.json')));
const admin=await fromFile('admin'),seller=await fromFile('seller');
assert.equal(seller.publicKey.toBase58(),fixture.seller);
const adminBefore=await rpc.getBalance(admin.publicKey,'finalized');
assert(Number.isSafeInteger(adminBefore));
const config=pda(program,'config'),id={cluster,program,config,admin:admin.publicKey,genesis};
const configBefore=await rpc.getAccountInfo(config,'finalized');
assert(configBefore.owner.equals(program));
const terms=parseConfig(configBefore.data);
assert(terms.admin.equals(admin.publicKey));assert.equal(terms.signer.toBase58(),fixture.attestor);
assert.equal(terms.paused,false);assert.equal(terms.finalizedSales,0n);
const mint=new PublicKey(fixture.mintAddresses[0]),source=new PublicKey(fixture.sources[0]);
const unsold=await getAccount(rpc,source,'finalized',token);
assert(unsold.mint.equals(mint)&&unsold.owner.equals(seller.publicKey));assert.equal(unsold.amount,BigInt(fixture.units[0]));
const watched=[...fixture.sources.map(s=>new PublicKey(s)),seller.publicKey,pda(program,'treasury'),...fixture.mintAddresses.flatMap(address=>{
  const key=new PublicKey(address);
  return [key,ata(pda(program,'vault'),key,token),activityPda(program,key)];
})];
async function balances(){
  const accounts=await rpc.getMultipleAccountsInfo(watched,'finalized');
  return hash(accounts.map((a,i)=>({address:watched[i].toBase58(),account:a&&{owner:a.owner.toBase58(),lamports:a.lamports,data:digest(a.data)}})));
}
const before=await balances();
const requested={cluster,wallet:fixture.seller,mint:mint.toBase58(),source:source.toBase58()};
async function quote(version){
  const response=await fetch(base+'/api/sell-tx',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify(requested),redirect:'error',signal:AbortSignal.timeout(60000)});
  const body=await response.json();
  if(version===null){
    assert.equal(response.status,409);assert.deepEqual(body,{error:'Last Bid is paused on this cluster.'});
    return response.status;
  }
  assert.equal(response.status,200);assert.equal(body.cluster,cluster);assert.equal(body.wallet,fixture.seller);
  assert.equal(body.programId,fixture.program);assert.equal(body.transactions.length,1);assert(!body.packet);
  const [offer]=body.transactions;
  assert.equal(offer.source,requested.source);assert.equal(offer.mint,requested.mint);assert.equal(offer.amount,String(unsold.amount));
  assert.equal(offer.configVersion,String(version));assert.equal(offer.simulation,'passed');
  const tx=VersionedTransaction.deserialize(Buffer.from(offer.base64,'base64'));
  assert.equal(tx.version,'legacy');assert.equal(tx.signatures.length,1);assert(tx.signatures[0].every(b=>b===0));
  const {staticAccountKeys:keys,compiledInstructions:ixs,recentBlockhash}=tx.message;
  assert(keys[0].equals(seller.publicKey));assert.equal(recentBlockhash,offer.blockhash);assert.equal(ixs.length,2);
  assert(keys[ixs[0].programIdIndex].equals(Ed25519Program.programId));assert(keys[ixs[1].programIdIndex].equals(program));
  assert(keys[ixs[1].accountKeyIndexes[4]].equals(source));assert(keys[ixs[1].accountKeyIndexes[5]].equals(mint));
  const data=Buffer.from(ixs[1].data);
  assert.equal(data.length,80);assert(data.subarray(0,8).equals(discriminator('global:sell')));
  assert.equal(data.readBigUInt64LE(8),unsold.amount);assert.equal(data.subarray(16,48).toString('hex'),offer.evidenceHash);
  assert.equal(data.readBigUInt64LE(72),version);
  const messageSha256=digest(tx.message.serialize());
  tx.sign([seller]);
  const sim=await rpc.simulateTransaction(tx,{sigVerify:true,commitment:'confirmed',replaceRecentBlockhash:false});
  assert.equal(sim.value.err,null);
  return {tx,review:{httpStatus:response.status,configVersion:offer.configVersion,messageSha256,evidenceHash:offer.evidenceHash,simulationSlot:sim.context.slot}};
}
const idl=await load(new URL('./idl/last_bid.json',import.meta.url));
const original=await quote(terms.configVersion);
async function rejectedOffer(name){
  const tx=VersionedTransaction.deserialize(original.tx.serialize());
  const blockhash=tx.message.recentBlockhash;
  const refreshed=!(await rpc.isBlockhashValid(blockhash,{commitment:'confirmed'})).value;
  if(refreshed)tx.message.recentBlockhash=(await rpc.getLatestBlockhash('confirmed')).blockhash;
  const messageSha256=digest(tx.message.serialize());
  tx.sign([seller]);
  const sim=await rpc.simulateTransaction(tx,{sigVerify:true,commitment:'confirmed',replaceRecentBlockhash:false});
  tx.message.recentBlockhash=blockhash;
  assert.equal(digest(tx.message.serialize()),original.review.messageSha256);
  const code=idl.errors.find(e=>e.name===name).code;
  assert.deepEqual(sim.value.err,{InstructionError:[1,{Custom:code}]});
  assert(sim.value.logs.some(line=>line.includes('Error Code: '+name+'.')));
  return {programError:name,code,simulationSlot:sim.context.slot,refreshedBlockhash:refreshed,messageSha256};
}

const pauseData=Buffer.concat([discriminator('global:set_paused'),Buffer.from([1])]);
async function setPaused(prepared,paused){
  assert.equal(prepared.status,'prepared');
  const version=BigInt(prepared.expectedConfigVersion);
  const tx=VersionedTransaction.deserialize(Buffer.from(prepared.transactionBase64,'base64'));
  assert.equal(tx.version,'legacy');assert.equal(tx.signatures.length,1);assert(tx.signatures[0].every(b=>b===0));
  const {staticAccountKeys:keys,compiledInstructions:ixs,recentBlockhash}=tx.message;
  assert.equal(recentBlockhash,prepared.blockhash);assert(keys[0].equals(admin.publicKey));
  assert.equal(ixs.length,1);assert(keys[ixs[0].programIdIndex].equals(program));
  assert.deepEqual(ixs[0].accountKeyIndexes.map(i=>keys[i].toBase58()),[config.toBase58(),admin.publicKey.toBase58()]);
  const data=Buffer.from(ixs[0].data);
  if(paused)assert(data.equals(pauseData));
  else{
    assert.equal(data.length,16);assert(data.subarray(0,8).equals(discriminator('global:resume')));
    assert.equal(data.readBigUInt64LE(8),BigInt(prepared.priorConfigVersion));
  }
  assert(Buffer.from(tx.message.serialize()).equals(Buffer.from(prepared.messageBase64,'base64')));
  const messageSha256=digest(tx.message.serialize());
  assert.equal(messageSha256,prepared.messageSha256);
  tx.sign([admin]);
  assert.equal(digest(tx.message.serialize()),messageSha256);
  const signature=await rpc.sendRawTransaction(tx.serialize(),{skipPreflight:false,maxRetries:0});
  const confirmation=await rpc.confirmTransaction({signature,blockhash:recentBlockhash,lastValidBlockHeight:prepared.lastValidBlockHeight},'finalized');
  assert.equal(confirmation.value.err,null);
  const record=await rpc.getTransaction(signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
  assert.equal(record.meta.err,null);assert(record.meta.fee>0);
  assert.deepEqual(record.meta.postBalances,record.meta.preBalances.map((n,i)=>i===0?n-record.meta.fee:n));
  assert.equal(digest(record.transaction.message.serialize()),messageSha256);
  assert.deepEqual(record.transaction.signatures,[signature]);
  const expected=Buffer.from(configBefore.data);
  expected[CONFIG_PAUSED_OFFSET]=Number(paused);expected.writeBigUInt64LE(version,CONFIG_VERSION_OFFSET);
  const current=await rpc.getAccountInfo(config,{commitment:'finalized',minContextSlot:record.slot});
  assert(current.owner.equals(program));assert.equal(current.lamports,configBefore.lamports);assert(current.data.equals(expected));
  assert.equal(await balances(),before);
  return {signature,messageSha256,transactionSlot:record.slot,feeLamports:String(record.meta.fee),configVersion:String(version)};
}
const prepared=await preparePause(rpc,id);
assert.equal(prepared.status,'prepared');assert.equal(prepared.priorConfigVersion,String(terms.configVersion));
const pause=await setPaused(prepared,true);
const verified=await verifyPause(rpc,id,pauseProof(pause.signature,prepared.messageSha256,prepared.priorConfigVersion));
assert.equal(verified.status,'finalized-paused');assert.equal(verified.transactionSlot,pause.transactionSlot);
assert.equal(verified.feeLamports,prepared.feeLamports);assert.equal(verified.feeLamports,pause.feeLamports);
assert.equal(verified.observedConfigVersion,prepared.expectedConfigVersion);assert.equal(verified.observedConfigVersion,pause.configVersion);
const pausedHttpStatus=await quote(null);
const whilePaused=await rejectedOffer('Paused');

const stale=await prepareResume(rpc,id,pause.configVersion);
const again=await prepareRepause(rpc,id,pause.configVersion);
const repause=await setPaused(again,true);
const repauseVerified=await verifyPause(rpc,id,pauseProof(repause.signature,again.messageSha256,again.priorConfigVersion));
assert.equal(repauseVerified.status,'finalized-paused');assert.equal(repauseVerified.observedConfigVersion,repause.configVersion);
const staleTx=VersionedTransaction.deserialize(Buffer.from(stale.transactionBase64,'base64'));
assert.equal(digest(staleTx.message.serialize()),stale.messageSha256);
const staleBlockhashValid=(await rpc.isBlockhashValid(staleTx.message.recentBlockhash,{commitment:'confirmed'})).value;
assert.equal(staleBlockhashValid,true);
staleTx.sign([admin]);
const rejected=await rpc.simulateTransaction(staleTx,{sigVerify:true,commitment:'confirmed',replaceRecentBlockhash:false});
const staleCode=idl.errors.find(e=>e.name==='ConfigVersionChanged').code;
assert.deepEqual(rejected.value.err,{InstructionError:[0,{Custom:staleCode}]});
assert(rejected.value.logs.some(line=>line.includes('Error Code: ConfigVersionChanged.')));
const fresh=await prepareResume(rpc,id,repause.configVersion);
const resume=await setPaused(fresh,false);
const resumeVerified=await verifyResume(rpc,id,pauseProof(resume.signature,fresh.messageSha256,fresh.priorConfigVersion));
assert.equal(resumeVerified.status,'finalized-resumed');assert.equal(resumeVerified.transactionSlot,resume.transactionSlot);
assert.equal(resumeVerified.observedConfigVersion,resume.configVersion);assert.equal(resumeVerified.feeLamports,fresh.feeLamports);
const afterResume=await rejectedOffer('ConfigVersionChanged');
assert.equal(await balances(),before);
const fees=Number(pause.feeLamports)+Number(repause.feeLamports)+Number(resume.feeLamports);
assert.equal(adminBefore-await rpc.getBalance(admin.publicKey,'finalized'),fees);
const result={localOnly:true,cluster,profile,genesis,program:fixture.program,original:original.review,
  pause:{...pause,status:verified.status,simulationSlot:prepared.simulationSlot,observedSlot:verified.observedSlot},
  pausedHttpStatus,whilePaused,repause:{...repause,status:repauseVerified.status},
  staleResume:{configVersion:stale.priorConfigVersion,messageSha256:stale.messageSha256,code:staleCode,blockhashValid:staleBlockhashValid,submitted:false},
  resume:{...resume,status:resumeVerified.status},afterResume,unchangedAccountsSha256:before,adminFeesLamports:String(fees),
  saleSignatureVerified:true,saleSubmitted:false};
await writeFile(proof+'pause-result.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log('PASS '+proof+'pause-result.json');
