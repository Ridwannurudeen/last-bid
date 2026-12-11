#!/usr/bin/env node
import {open,readFile,stat,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Agent as HttpAgent} from 'node:http';
import {Agent as HttpsAgent} from 'node:https';
import {setTimeout as delay} from 'node:timers/promises';
import nodeFetch from 'node-fetch';
import {getBase58Decoder} from '@solana/kit';
import {staticSaleAddresses,verifiedStaticTable} from '../../web/lib/static-lookup.ts';
import {CONFIG_SIZE,VAULT_ACTIVITY_SIZE} from '../../src/chain-layout.ts';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {AddressLookupTableAccount,AddressLookupTableProgram as ALT,clusterApiUrl,Connection,Keypair,PublicKey,SYSVAR_SLOT_HASHES_PUBKEY,SystemProgram,Transaction,TransactionInstruction} from '@solana/web3.js';
import {createAssociatedTokenAccountIdempotentInstruction,createInitializeMint2Instruction,createMintToCheckedInstruction, getAssociatedTokenAddressSync,getMint,getAccount,MINT_SIZE,TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID} from '@solana/spl-token';

const LOCAL='Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt';
const DEVNET_GENESIS='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const MAINNET_GENESIS='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const LOADER=new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const MAX_FIXTURE_UNITS=1_000_000n;
const ROOT=new URL('../',import.meta.url);
const argsAllowed=new Set(['cluster','program','operator-file','seller','mint','token-program','units','price','fee','resale-price','attestor','fund-lamports','max-fund-lamports','execute','authority','recent-slot','table','journal-dir','operation-id']);
const termsByCommand={
  initialize:['program','price','fee','resale-price','attestor'],
  'fund-treasury':['program','fund-lamports'],
  'create-mint':['token-program'],
  'mint-fixture':['token-program','mint','seller','units'],
};
export const strict=(x,name='Amount')=>{
  if(typeof x!=='string'||!/^(0|[1-9]\d{0,18})$/.test(x))throw Error(name+' must be an unsigned decimal integer');
  return BigInt(x);
};
const pda=(program,seed)=>PublicKey.findProgramAddressSync([Buffer.from(seed)],program)[0];
const k=(pubkey,isWritable=false,isSigner=false)=>({pubkey,isWritable,isSigner});
const disc=(n)=>createHash('sha256').update('global:'+n).digest().subarray(0,8);
const u64=(x)=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(x);return b;};
const pk=(x,name)=>{try{const p=new PublicKey(x);if(p.toBase58()!==x)throw Error();return p;}catch{throw Error(name+' must be a valid public address');}};
export function parse(argv){
  const [command='plan',...tail]=argv;
  if(!['plan','preflight','operation-status','lookup-table',...Object.keys(termsByCommand)].includes(command))throw Error('Unknown operator command');
  const flags=new Map();
  for(let i=0;i<tail.length;i+=2){
    const name=tail[i].startsWith('--')?tail[i].slice(2):'';
    const v=tail[i+1];
    if(!argsAllowed.has(name)||flags.has(name)||!v||v.startsWith('--'))throw Error('Invalid or repeated operator option');
    flags.set(name,v);
  }
  const cluster=flags.get('cluster')||'devnet';
  if(!['devnet','mainnet-beta'].includes(cluster))throw Error('Unsupported cluster');
  const writes=!['plan','preflight','operation-status'].includes(command);
  const requested=flags.get('execute');
  if(requested!==undefined&&(!writes||cluster!=='devnet'||requested!=='DEVNET'))throw Error('No mainnet writes are supported; devnet writes require --execute DEVNET.');
  return {command,flags,cluster,writes,execute:!!requested};
}
export function initIx(program,admin,price,fee,resale,attestor){
  if(price===0n)throw Error('Price must be positive');
  const config=pda(program,'config'), programData=PublicKey.findProgramAddressSync([program.toBuffer()],LOADER)[0];
  return new TransactionInstruction({programId:program,keys:[k(config,true),k(admin,true,true),k(program),k(programData),k(SystemProgram.programId)],data:Buffer.concat([disc('initialize'),u64(price),u64(fee),u64(resale),attestor.toBuffer()])});
}
const RPC_INTERVAL_MS=650;
const READ_ATTEMPTS=3;
const READ_METHODS=new Set(['getGenesisHash','getAccountInfo','getBalance','getMinimumBalanceForRentExemption',
  'getLatestBlockhash','getFeeForMessage','getSignatureStatuses','getBlockHeight','getTransaction']);
const httpPools=new Map();
function deadline(ms,signal){
  const timeout=AbortSignal.timeout(ms);
  return signal?AbortSignal.any([signal,timeout]):timeout;
}

export function operatorRpc(endpoint,signal){
  if(!httpPools.has(endpoint)){
    const Agent=new URL(endpoint).protocol==='https:'?HttpsAgent:HttpAgent;
    httpPools.set(endpoint,{agent:new Agent({keepAlive:true,maxSockets:1,maxFreeSockets:1}),queue:Promise.resolve(),nextStart:0});
  }
  const pool=httpPools.get(endpoint);
  const fetch=(url,init)=>{
    const aborted=deadline(20_000,signal);
    const task=pool.queue.then(async()=>{
      const {method}=JSON.parse(init.body);
      for(let attempt=1;;attempt++){
        aborted.throwIfAborted();
        const wait=Math.ceil(pool.nextStart-performance.now());
        if(wait>8_000)throw Error('RPC 429 cooldown exceeds the operator wait limit.');
        if(wait>0)await delay(wait,undefined,{signal:aborted});
        pool.nextStart=performance.now()+RPC_INTERVAL_MS;
        const response=await nodeFetch(url,{...init,signal:aborted,redirect:'error'});
        // Keep the physical socket available before admitting another request.
        const body=await response.text();
        if(response.ok)return new Response(body||null,{status:response.status,headers:response.headers});
        if(response.status===429){
          const header=response.headers.get('retry-after');
          const retryAfter=header===null?0:/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now();
          pool.nextStart=Math.max(pool.nextStart,performance.now()+Math.max(RPC_INTERVAL_MS*2**(attempt-1),retryAfter||0));
          if(READ_METHODS.has(method)&&attempt<READ_ATTEMPTS)continue;
        }
        throw Error('Operator RPC returned HTTP '+response.status+'.');
      }
    });
    // A caller receives its own rejection. Later requests can still use the same connection.
    pool.queue=task.then(()=>undefined,()=>undefined);
    return new Promise((resolve,reject)=>{
      const cancel=()=>reject(aborted.reason);
      if(aborted.aborted)cancel();
      else aborted.addEventListener('abort',cancel,{once:true});
      task.then(resolve,reject).finally(()=>aborted.removeEventListener('abort',cancel));
    });
  };
  return new Connection(endpoint,{commitment:'confirmed',disableRetryOnRateLimit:true,httpAgent:pool.agent,fetch});
}
async function checkedConnection(cluster,deps){
  deps.signal?.throwIfAborted();
  const rpc=deps.connection?await deps.connection(cluster,true,deps.signal):operatorRpc(clusterApiUrl(cluster),deps.signal);
  const id=await rpc.getGenesisHash();
  if(id!==(cluster==='devnet'?DEVNET_GENESIS:MAINNET_GENESIS))throw Error('Solana network identity did not match');
  return rpc;
}
async function keyFromFile(path){
  if(!path)throw Error('Pass a protected local --operator-file, never the contents or a key in chat');
  const s=await stat(path);
  if(!s.isFile()||s.size>1000||(process.platform!=='win32'&&(s.mode&0o077)!==0))throw Error('Expected a private owner-readable-only Solana keypair file');
  let json;
  try{json=JSON.parse(await readFile(path,'utf8'));}
  catch{throw Error('Cannot read the local keypair file as JSON');}
  if(!Array.isArray(json)||json.length!==64||json.some(x=>!Number.isInteger(x)||x<0||x>255))throw Error('Invalid local keypair file');
  return Keypair.fromSecretKey(Uint8Array.from(json));
}
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const operationSchema='last-bid-devnet-operation/1';
async function operationJournal(command,flags){
  const operationId=flags.get('operation-id'),dir=flags.get('journal-dir');
  if(!operationId||!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(operationId))throw Error('Use an owner-reviewed --operation-id of 1 to 64 lowercase letters, digits, hyphens or underscores');
  if(!dir||!(await stat(dir)).isDirectory())throw Error('Use an existing --journal-dir');
  const journal=join(dir,'last-bid-devnet-operation-'+operationId+'.json');
  const status=command==='operation-status';
  const allowed=['cluster','operation-id','journal-dir',...(status?[]:['authority','operator-file','execute',...termsByCommand[command]])];
  if(command==='fund-treasury')allowed.push('max-fund-lamports');
  if([...flags.keys()].some(name=>!allowed.includes(name)))throw Error('Unexpected option for this Devnet operation');
  const authority=status?null:pk(flags.get('authority'),'Operation authority');
  if(authority&&(!PublicKey.isOnCurve(authority.toBytes())||authority.equals(SystemProgram.programId)))throw Error('Use the reviewed signing --authority');
  const terms=status?null:Object.fromEntries(termsByCommand[command].map(name=>[name,flags.get(name)??(name==='token-program'?'spl':null)]));
  const saved=await readFile(journal,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  if(saved===null){
    if(status)throw Error('No journal found for this operation. Do not resend.');
    return {dir,journal,operationId,terms,authority};
  }
  let prior;
  try{
    const {recordSha256,...record}=JSON.parse(saved);
    if(recordSha256!==sha256(JSON.stringify(record))||record.schema!==operationSchema||record.operationId!==operationId||
      record.cluster!=='devnet'||record.genesis!==DEVNET_GENESIS||typeof record.command!=='string'||!Object.hasOwn(termsByCommand,record.command)||
      !Number.isSafeInteger(record.lastValidBlockHeight)||record.lastValidBlockHeight<=0||typeof record.signature!=='string'||
      !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(record.signature)||record.signers[0]!==record.authority||
      record.signers.length!==(record.command==='create-mint'?2:1)||!record.instructions.length||
      (record.command==='create-mint'&&record.signers[1]!==record.mint))throw Error();
    prior=record;
  }catch{throw Error('Incomplete or inconsistent operation journal. Reconcile manually. Do not resend.');}
  if(!status&&(prior.command!==command||prior.authority!==authority.toBase58()||JSON.stringify(prior.terms)!==JSON.stringify(terms)||
    (command==='fund-treasury'&&prior.localChecks?.maxFundLamports!==flags.get('max-fund-lamports'))))
    throw Error('The operation ID is already bound to another reviewed intent. Do not resend.');
  return {prior};
}

function operationInstructions(command,authority,terms,{mint:createdMint,rentLamports}={}){
  if(command==='initialize'||command==='fund-treasury'){
    const program=pk(terms.program,'Program');
    if(command==='initialize'){
      const price=strict(terms.price,'Price'),fee=strict(terms.fee,'Fee'),resale=strict(terms['resale-price'],'Resale price');
      const attestor=pk(terms.attestor,'Devnet evidence signer');
      if(attestor.equals(authority))throw Error('Use a separate devnet evidence signer');
      return {ixs:[initIx(program,authority,price,fee,resale,attestor)],details:{config:pda(program,'config').toBase58()}};
    }
    const treasury=pda(program,'treasury'),funds=strict(terms['fund-lamports'],'Treasury funding');
    if(!funds)throw Error('Treasury funding must be positive');
    return {ixs:[SystemProgram.transfer({fromPubkey:authority,toPubkey:treasury,lamports:funds})],
      details:{treasury:treasury.toBase58(),lamports:String(funds)}};
  }
  if(!['spl','token-2022'].includes(terms['token-program']))throw Error('Unsupported test token program');
  const tp=terms['token-program']==='token-2022'?TOKEN_2022_PROGRAM_ID:TOKEN_PROGRAM_ID;
  if(command==='create-mint'){
    const mint=pk(createdMint,'New mint');
    if(!Number.isSafeInteger(rentLamports)||rentLamports<=0)throw Error('Missing mint rent quote');
    return {ixs:[SystemProgram.createAccount({fromPubkey:authority,newAccountPubkey:mint,lamports:rentLamports,space:MINT_SIZE,programId:tp}),
      createInitializeMint2Instruction(mint,0,authority,null,tp)],
      details:{mint:mint.toBase58(),tokenProgram:tp.toBase58(),decimals:0,rentLamports}};
  }
  const mint=pk(terms.mint,'Test mint'),seller=pk(terms.seller,'Seller fixture wallet'),units=strict(terms.units,'Test units');
  if(!units||units>MAX_FIXTURE_UNITS)throw Error('Fixture amount must be in the permitted range');
  const acct=getAssociatedTokenAddressSync(mint,seller,false,tp);
  return {ixs:[createAssociatedTokenAccountIdempotentInstruction(authority,acct,seller,mint,tp),
    createMintToCheckedInstruction(mint,acct,authority,units,0,[],tp)],
    details:{mint:mint.toBase58(),tokenProgram:tp.toBase58(),seller:seller.toBase58(),tokenAccount:acct.toBase58(),units:String(units)}};
}

function operationRecord({operationId,command,terms,blockhash,lastValidBlockHeight,signature,localChecks},message,details){
  const accountKeys=message.accountKeys.map(key=>key.toBase58());
  const record={schema:operationSchema,operationId,cluster:'devnet',genesis:DEVNET_GENESIS,command,program:terms.program??null,
    authority:accountKeys[0],terms,...details,blockhash,lastValidBlockHeight,
    signers:accountKeys.slice(0,message.header.numRequiredSignatures),signature,
    accountKeys,instructions:message.instructions,messageSha256:sha256(message.serialize())};
  if(command==='fund-treasury'){
    const cap=strict(localChecks.maxFundLamports,'Authorized funding cap'),prior=strict(localChecks.priorBalanceLamports,'Prior balance');
    if(prior+BigInt(details.lamports)>cap)throw Error('Inconsistent local funding checks');
    record.localChecks={maxFundLamports:String(cap),priorBalanceLamports:String(prior)};
  }
  return record;
}

class LookupWarmup extends Error {}
async function finalizedRead(read,retryNull,signal){
  for(let attempt=1;;attempt++){
    signal?.throwIfAborted();
    try{
      const result=await read();
      if(result!==null||!retryNull||attempt===READ_ATTEMPTS)return result;
    }catch(error){
      if((error.code!==-32016&&!(error instanceof LookupWarmup))||attempt===READ_ATTEMPTS)throw error;
    }
    await delay(RPC_INTERVAL_MS*2**(attempt-1),undefined,{signal});
  }
}

async function reconcile(rpc,record,signal){
  let expected;
  try{
    const {command,terms,blockhash}=record,authority=pk(record.authority,'Operation authority');
    if(JSON.stringify(Object.keys(terms))!==JSON.stringify(termsByCommand[command]))throw Error();
    const {ixs,details}=operationInstructions(command,authority,terms,record);
    expected=new Transaction({feePayer:authority,recentBlockhash:blockhash}).add(...ixs).compileMessage();
    if(JSON.stringify(operationRecord(record,expected,details))!==JSON.stringify(record))throw Error();
  }catch{throw Error('Operation journal does not match the reviewed intent. Do not resend.');}
  const result=await finalizedRead(()=>rpc.getTransaction(record.signature,{commitment:'finalized',maxSupportedTransactionVersion:0}),true,signal);
  if(result===null)return {...record,state:'UNRESOLVED_DEVNET',note:'No finalized result observed. Retain the journal. Do not resend.'};
  const {transaction,meta,slot}=result,{message,signatures}=transaction;
  const err=meta?.err,status=meta?.status;
  if(!Number.isSafeInteger(slot)||slot<=0||!Number.isSafeInteger(meta?.fee)||meta.fee<=0||
    !(err===null||typeof err==='string'&&err.trim()||typeof err==='object'&&!Array.isArray(err)&&Object.keys(err).length===1)||
    (status!==undefined&&JSON.stringify(status)!==JSON.stringify(err===null?{Ok:null}:{Err:err}))||
    (result.version!==undefined&&result.version!=='legacy')||
    message.version!=='legacy'||message.recentBlockhash!==record.blockhash||!Array.isArray(signatures)||
    signatures.length!==record.signers.length||signatures[0]!==record.signature||message.header.numRequiredSignatures!==signatures.length||
    record.signers.some((key,i)=>message.accountKeys[i].toBase58()!==key)||
    !message.serialize().equals(expected.serialize())||!Transaction.populate(message,signatures).verifySignatures())
    throw Error('Finalized transaction or metadata does not match the journal. Do not resend.');
  return {...record,state:meta.err===null?'FINALIZED_DEVNET':'FAILED_DEVNET',slot,feeLamports:meta.fee,err:meta.err};
}

async function submitOperation(rpc,deps,read,identity,operation,build){
  const {dir,journal,operationId,authority,terms}=operation;
  // Reserve the identity before signer access. Even an interrupted or partial
  // write blocks a second attempt until an operator reconciles it.
  const file=await open(journal,'wx',0o600);
  let record,wire;
  try{
    const operator=await deps.keyFromFile(read('operator-file'));
    if(!operator.publicKey.equals(authority))throw Error('Operator does not match the reviewed authority');
    const {ixs,details,more=[],localChecks}=build();
    const {blockhash,lastValidBlockHeight}=await rpc.getLatestBlockhash('finalized');
    pk(blockhash,'Finalized blockhash');
    if(!Number.isSafeInteger(lastValidBlockHeight)||lastValidBlockHeight<=0)throw Error('Invalid finalized blockhash expiry');
    const tx=new Transaction({feePayer:authority,blockhash,lastValidBlockHeight}).add(...ixs);
    tx.sign(operator,...more);
    wire=tx.serialize();
    const message=tx.compileMessage();
    record=operationRecord({operationId,command:identity.command,terms,blockhash,lastValidBlockHeight,
      signature:getBase58Decoder().decode(tx.signature),localChecks},message,details);
    await file.writeFile(JSON.stringify({...record,recordSha256:sha256(JSON.stringify(record))}));
    await file.sync();
  }finally{await file.close();}
  if(process.platform!=='win32'){
    const directory=await open(dir,'r');
    try{await directory.sync();}finally{await directory.close();}
  }
  try{
    const sent=await rpc.sendRawTransaction(wire,{skipPreflight:false,preflightCommitment:'finalized'});
    if(sent!==record.signature)throw Error('Signature mismatch');
    const confirmed=await rpc.confirmTransaction({signature:sent,blockhash:record.blockhash,lastValidBlockHeight:record.lastValidBlockHeight,
      abortSignal:deadline(120_000,deps.signal)},'finalized');
    const result=await reconcile(rpc,record,deps.signal);
    if(result.state!=='UNRESOLVED_DEVNET'&&JSON.stringify(confirmed.value.err)!==JSON.stringify(result.err))
      throw Error('Contradictory finalized results');
    return result;
  }catch{throw Error('Operation not verified. Check operation-status for '+operationId+' ('+record.signature+'). Do not resend.');}
}
async function lookupTablePlan(identity,program,read,execute,deps){
  if(identity.cluster!=='devnet'||!program||identity.program===LOCAL)throw Error('A separate devnet program is required');
  const authority=pk(read('authority'),'Table authority'),dir=read('journal-dir');
  if(!PublicKey.isOnCurve(authority.toBytes())||authority.equals(SystemProgram.programId)||!dir)throw Error('Use a signing authority and an existing --journal-dir');
  if(!(await stat(dir)).isDirectory())throw Error('Expected a journal directory');
  const journal=join(dir,'last-bid-devnet-lookup-'+identity.program+'.json');
  const saved=await readFile(journal,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  const prior=saved===null?null:JSON.parse(saved);
  if(saved!==null&&(!prior||prior.program!==identity.program||prior.authority!==read('authority')||
    !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(prior.signature)))throw Error('Inconsistent lookup journal. Reconcile manually.');
  if(execute&&(!read('recent-slot')||!read('table')))throw Error('Pin the reviewed --recent-slot and --table before execution');
  const rpc=await checkedConnection('devnet',deps);
  const deployed=await rpc.getAccountInfo(program,'finalized');
  if(!deployed?.executable||!deployed.owner.equals(LOADER))throw Error('Expected an upgradeable devnet program');
  // SlotHashes stores the parent banks as a u64 length followed by (u64, hash) pairs.
  const hashes=(await rpc.getAccountInfo(SYSVAR_SLOT_HASHES_PUBKEY,'finalized'))?.data;
  const n=hashes&&Number(hashes.readBigUInt64LE(0));
  if(!n||8+40*n>hashes.length)throw Error('Missing finalized slot hashes');
  const parents=Array.from({length:n},(_,i)=>Number(hashes.readBigUInt64LE(8+40*i)));
  const recentSlot=read('recent-slot')?Number(strict(read('recent-slot'),'Recent slot')):prior?.recentSlot??parents[0];
  if(!Number.isSafeInteger(recentSlot)||recentSlot<1)throw Error('A finalized parent slot is required');
  const [create,lookupTable]=ALT.createLookupTable({authority,payer:authority,recentSlot});
  const table=lookupTable.toBase58(),addresses=staticSaleAddresses(program);
  if((read('table')&&read('table')!==table)||(prior&&(prior.table!==table||prior.recentSlot!==recentSlot)))
    throw Error('Lookup address differs from the reviewed slot or journal');
  const plan={...identity,authority:read('authority'),recentSlot,table,addresses:addresses.map(a=>a.toBase58())};
  let observedFrozen=false;
  async function inspect(minContextSlot){
    const {value,context}=await rpc.getAccountInfoAndContext(lookupTable,{commitment:'finalized',minContextSlot});
    if(!Number.isSafeInteger(context.slot)||context.slot<=recentSlot||context.slot<minContextSlot)throw Error('Stale finalized lookup context');
    if(!value){
      if(observedFrozen)throw new LookupWarmup('Previously observed frozen table is missing from finalized readback.');
      return null;
    }
    if(value.executable||!value.owner.equals(ALT.programId))throw Error('Unexpected lookup account owner');
    const state=AddressLookupTableAccount.deserialize(value.data);
    const account=new AddressLookupTableAccount({key:lookupTable,state});
    if(state.lastExtendedSlot===context.slot&&verifiedStaticTable(account,program,context.slot+1)){
      observedFrozen=true;
      throw new LookupWarmup('The frozen table has not warmed up in this finalized slot.');
    }
    if(!verifiedStaticTable(account,program,context.slot))
      throw Error('Table is not active, frozen, warmed up and in the required order. Recheck finalized state without resending.');
    return context.slot;
  }
  const existing=await finalizedRead(()=>inspect(recentSlot+1),Boolean(prior),deps.signal);
  if(existing)return {...plan,state:'VERIFIED_FROZEN_DEVNET',verifiedSlot:existing};
  if(prior)throw Error('Lookup transaction already journaled. Check '+prior.signature+' before taking further action. No resend.');
  if(!parents.includes(recentSlot))throw Error('Reviewed slot expired. Request a fresh dry run before approval.');
  const extend=ALT.extendLookupTable({lookupTable,authority,payer:authority,addresses});
  const freeze=ALT.freezeLookupTable({lookupTable,authority});
  const latest=await rpc.getLatestBlockhash('finalized');
  const tx=new Transaction({feePayer:authority,...latest}).add(create,extend,freeze);
  const [rent,fee]=await Promise.all([rpc.getMinimumBalanceForRentExemption(56+32*addresses.length,'finalized'),
    rpc.getFeeForMessage(tx.compileMessage(),'finalized')]);
  if(![rent,fee.value].every(x=>Number.isSafeInteger(x)&&x>0))throw Error('Missing lookup rent or fee quote');
  const total=BigInt(rent)+BigInt(fee.value);
  const quote={...plan,rentLamports:rent,feeLamports:fee.value,totalLamports:String(total)};
  if(!execute)return {...quote,note:'One atomic create, extend and permanent freeze. No wallet access or network writes.'};
  if(total>strict(read('max-fund-lamports'),'Authorized lookup cost'))throw Error('Lookup quote exceeds the approved cap');
  const operator=await deps.keyFromFile(read('operator-file'));
  if(!operator.publicKey.equals(authority))throw Error('Operator does not match the reviewed table authority');
  tx.sign(operator);
  const wire=tx.serialize(),signature=getBase58Decoder().decode(tx.signature);
  // Persist the public signature before the single send. Even an ambiguous
  // transport failure or process crash must leave subsequent runs read-only.
  await writeFile(journal,JSON.stringify({program:identity.program,authority:read('authority'),recentSlot,table,signature,...latest}),
    {flag:'wx',mode:0o600,flush:true});
  try{
    const sent=await rpc.sendRawTransaction(wire,{skipPreflight:false,preflightCommitment:'finalized'});
    if(sent!==signature)throw Error('Signature mismatch');
    const confirmed=await rpc.confirmTransaction({...latest,signature,abortSignal:deadline(120_000,deps.signal)},'finalized');
    if(confirmed.value.err)throw Error('Transaction failed');
    const verifiedSlot=await finalizedRead(()=>inspect(confirmed.context.slot),true,deps.signal);
    if(!verifiedSlot)throw Error('Table not visible');
    return {...quote,state:'VERIFIED_FROZEN_DEVNET',signature,verifiedSlot};
  }catch(e){throw Error('Lookup not verified. Reconcile '+signature+' using the journal. Do not resend.',{cause:e});}
}
export async function run(argv,env=process.env,overrides={}){
  const deps={keyFromFile,...overrides};
  const {command,flags,cluster,writes,execute}=parse(argv);
  const read=(n)=>flags.get(n);
  const program=read('program')?pk(read('program'),'Program'):null;
  const file=await readFile(new URL('target/deploy/last_bid.so',ROOT)).catch(()=>null);
  const identity={command,cluster,state:writes&&!execute?'DRY_RUN_ONLY':'READ_ONLY',program:program?.toBase58()??null,
    binary:file?{bytes:file.length,sha256:createHash('sha256').update(file).digest('hex')}:null};
  if(execute&&(cluster!=='devnet'||env.LAST_BID_CONFIRM_DEVNET_WRITE!=='OWNER_APPROVED_DEVNET_ONLY'))throw Error('Devnet write not authorized in this environment');
  if(command==='lookup-table')return lookupTablePlan(identity,program,read,execute,deps);
  if(command==='plan'||(writes&&!execute))return {...identity,note:'No RPC writes, deploys, funding, minting, or wallet access. Obtain explicit approval before a live setup.'};
  if(command==='preflight'){
    if(!file)throw Error('Build the exact production-address SBF before estimating rent');
    const rpc=await checkedConnection(cluster,deps);
    const sizes=[36,45+file.length,37+file.length,CONFIG_SIZE,VAULT_ACTIVITY_SIZE,165,170];
    const values=await Promise.all(sizes.map(x=>rpc.getMinimumBalanceForRentExemption(x,'finalized')));
    const addresses=program?{config:pda(program,'config').toBase58(),treasury:pda(program,'treasury').toBase58(),vault:pda(program,'vault').toBase58()}:null;
    return {...identity,addresses,rentBalancesLamports:Object.fromEntries(sizes.map((x,i)=>[x,values[i]])), note:'Rent-exempt balances are not a final deployment cost.'};
  }
  if(cluster!=='devnet')throw Error('Operation journals support Devnet only');
  const operation=await operationJournal(command,flags);
  const rpc=await checkedConnection('devnet',deps);
  if(operation.prior)return reconcile(rpc,operation.prior,deps.signal);
  const {authority,terms}=operation;
  const submit=build=>submitOperation(rpc,deps,read,identity,operation,build);
  if(command==='create-mint'){
    if(!['spl','token-2022'].includes(terms['token-program']))throw Error('Unsupported test token program');
    const rentLamports=await rpc.getMinimumBalanceForRentExemption(MINT_SIZE,'finalized');
    if(!Number.isSafeInteger(rentLamports)||rentLamports<=0)throw Error('Missing mint rent quote');
    return submit(()=>{
      const mint=Keypair.generate();
      return {...operationInstructions(command,authority,terms,{mint:mint.publicKey.toBase58(),rentLamports}),more:[mint]};
    });
  }
  const plan=operationInstructions(command,authority,terms);
  if(command==='initialize'||command==='fund-treasury'){
    if(!program||program.toBase58()===LOCAL)throw Error('A separately built and deployed devnet program is required');
    const bytes=await rpc.getAccountInfo(program,'finalized');
    if(!bytes?.executable||!bytes.owner.equals(LOADER))throw Error('Expected an upgradeable devnet program');
    if(command==='initialize'){
      if(await rpc.getAccountInfo(pda(program,'config'),'finalized'))throw Error('Program is already initialized');
      return submit(()=>plan);
    }
    const cap=strict(read('max-fund-lamports'),'Authorized funding cap');
    const already=await rpc.getBalance(new PublicKey(plan.details.treasury),'finalized');
    if(!Number.isSafeInteger(already)||already<0||BigInt(already)+BigInt(plan.details.lamports)>cap||
      !await rpc.getAccountInfo(pda(program,'config'),'finalized'))throw Error('Funding is over cap or config is absent');
    return submit(()=>({...plan,localChecks:{maxFundLamports:String(cap),priorBalanceLamports:String(already)}}));
  }
  const mint=new PublicKey(plan.details.mint),tp=new PublicKey(plan.details.tokenProgram);
  if(!(env.LAST_BID_DEVNET_FIXTURE_MINTS??'').split(',').map(x=>x.trim()).includes(mint.toBase58()))throw Error('Mint must be on the owner-approved devnet fixture allowlist');
  const meta=await getMint(rpc,mint,'finalized',tp);
  if(!meta.isInitialized||meta.decimals!==0||!meta.mintAuthority?.equals(authority)||meta.freezeAuthority||meta.tlvData.length)throw Error('Expected a dedicated, extension-free, non-freezable test mint controlled by this test operator');
  const acct=new PublicKey(plan.details.tokenAccount);
  const current=await rpc.getAccountInfo(acct,'finalized');
  if(current&&(await getAccount(rpc,acct,'finalized',tp)).amount!==0n)throw Error('This test wallet already holds the selected fixture');
  return submit(()=>plan);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  run(process.argv.slice(2)).then(v=>console.log(JSON.stringify(v,null,2))).catch(e=>{console.error(e instanceof Error?e.message:'Operator action failed');process.exitCode=1;});
}
