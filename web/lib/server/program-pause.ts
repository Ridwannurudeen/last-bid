import {createHash} from 'node:crypto';
import {Connection,PublicKey,SystemProgram,Transaction,TransactionInstruction,VersionedTransaction} from '@solana/web3.js';
import {CONFIG_PAUSED_OFFSET,CONFIG_VERSION_OFFSET} from '../../../src/chain-layout.ts';
import {pubkey,raw} from '../../../src/core.ts';
import {discriminator,parseConfig,pda} from './abi.ts';
import {GENESIS,type Cluster} from './devnet.ts';

const LOADER=new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const LOCAL_PROGRAM='Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt';
const FINALIZED='finalized' as const;
const MAX_VERSION=(1n<<64n)-1n;
const MIN_HEIGHTS_LEFT=20;

type Identity={cluster:Cluster;program:PublicKey;admin:PublicKey;config:PublicKey;genesis:string};
export type PauseRpc=Pick<Connection,'getGenesisHash'|'getMultipleAccountsInfoAndContext'|'getLatestBlockhashAndContext'|
  'getFeeForMessage'|'simulateTransaction'|'getBlockHeight'|'isBlockhashValid'|'getTransaction'>;
export class PauseError extends Error {}

export function pauseIdentity(cluster:string,program:string,admin:string,env:NodeJS.ProcessEnv){
  if(cluster!=='devnet'&&cluster!=='mainnet-beta')throw new PauseError('Use an explicit devnet or mainnet-beta cluster.');
  const isDev=cluster==='devnet';
  const key=isDev?'LAST_BID_DEVNET_PROGRAM_ID':'LAST_BID_MAINNET_PROGRAM_ID';
  const other=isDev?env.LAST_BID_MAINNET_PROGRAM_ID:env.LAST_BID_DEVNET_PROGRAM_ID;
  if(!pubkey(program)||program!==env[key]||program===other||program===LOCAL_PROGRAM)
    throw new PauseError('Use the separately approved Last Bid program configured for this cluster.');
  if(!pubkey(admin)||admin===program)throw new PauseError('Use the exact public address of the program admin.');
  const adminKey=new PublicKey(admin),programKey=new PublicKey(program);
  if(adminKey.equals(SystemProgram.programId)||!PublicKey.isOnCurve(adminKey.toBytes()))
    throw new PauseError('Use the direct signing admin as fee payer.');
  return {cluster,program:programKey,admin:adminKey,config:pda(programKey,'config'),genesis:GENESIS[cluster]} satisfies Identity;
}

export function pauseConnection(cluster:Cluster,env:NodeJS.ProcessEnv,signal:AbortSignal){
  const key=cluster==='devnet'?'LAST_BID_DEVNET_RPC_URL':'LAST_BID_MAINNET_RPC_URL';
  const value=env[key];
  const endpoint=value?URL.parse(value):null;
  if(!endpoint||endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.hash)
    throw new PauseError('Configure the trusted HTTPS RPC for the selected cluster.');
  return new Connection(endpoint.href,{commitment:FINALIZED,disableRetryOnRateLimit:true,
    fetch:(input,init)=>fetch(input,{...init,cache:'no-store',redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(8_000),...(init?.signal?[init.signal]:[])])})});
}

type Action='pause'|'resume';
function identityRecord({cluster,program,admin,config,genesis}:Identity,action:Action){
  return {schema:`last-bid-program-${action}/1`,cluster,genesis,program:program.toBase58(),config:config.toBase58(),admin:admin.toBase58()};
}

function adminMessage({program,admin,config}:Identity,blockhash:string,action:Action,prior:bigint){
  const data=Buffer.alloc(action==='resume'?16:9);
  if(action==='resume'){
    discriminator('global:resume').copy(data);
    data.writeBigUInt64LE(prior,8);
  }else{
    discriminator('global:set_paused').copy(data);
    data[8]=1;
  }
  return new Transaction({feePayer:admin,recentBlockhash:blockhash}).add(new TransactionInstruction({
    programId:program,keys:[{pubkey:config,isWritable:true,isSigner:false},{pubkey:admin,isWritable:false,isSigner:true}],data,
  }));
}

const validSlot=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

async function snapshot(rpc:PauseRpc,id:Identity,minSlot?:number){
  const payers=minSlot===undefined?[id.admin]:[];
  const {context,value}=await rpc.getMultipleAccountsInfoAndContext([id.program,id.config,...payers],
    {commitment:FINALIZED,minContextSlot:minSlot});
  if(!validSlot(context.slot)||context.slot<(minSlot??0)||value.length!==2+payers.length)
    throw new PauseError('The finalized account context is stale or incomplete.');
  const [deployment,account,payer]=value;
  if(deployment?.executable!==true||!deployment.owner.equals(LOADER)||
    account?.executable!==false||!account.owner.equals(id.program)||!validSlot(account.lamports))
    throw new PauseError('The finalized program or its config account has an unexpected owner or state.');
  let config:ReturnType<typeof parseConfig>;
  try{config=parseConfig(account.data);}
  catch{throw new PauseError('The finalized program config does not match the supported layout.');}
  if(!config.admin.equals(id.admin)||config.initializationSlot>BigInt(minSlot??context.slot))
    throw new PauseError('The finalized config admin or initialization slot disagrees with this review.');
  return {slot:context.slot,account,config,payer};
}

async function review(rpc:PauseRpc,id:Identity,action:Action,priorVersion?:string){
  if(await rpc.getGenesisHash()!==id.genesis)throw new PauseError('The RPC genesis does not match the selected cluster.');
  const reviewed=await snapshot(rpc,id);
  const before=reviewed.config.configVersion;
  const observation={...identityRecord(id,action),observedSlot:reviewed.slot,priorConfigVersion:String(before)};
  if(priorVersion!==undefined&&(!reviewed.config.paused||priorVersion!==observation.priorConfigVersion))
    throw new PauseError('The finalized config must be paused at the exact reviewed version.');
  return {reviewed,before,observation,action};
}

export async function preparePause(rpc:PauseRpc,id:Identity){
  const state=await review(rpc,id,'pause');
  if(state.reviewed.config.paused)return {...state.observation,status:'already-paused' as const};
  return prepareMessage(rpc,id,state);
}

export function pausedVersion(version:string){
  if(!raw(version)||BigInt(version)>=MAX_VERSION)throw new PauseError('Use the exact incrementable paused config version.');
  return version;
}

export async function prepareResume(rpc:PauseRpc,id:Identity,priorVersion:string){
  return prepareMessage(rpc,id,await review(rpc,id,'resume',pausedVersion(priorVersion)));
}

export async function prepareRepause(rpc:PauseRpc,id:Identity,priorVersion:string){
  return prepareMessage(rpc,id,await review(rpc,id,'pause',pausedVersion(priorVersion)));
}

async function prepareMessage(rpc:PauseRpc,id:Identity,{reviewed,before,observation,action}:Awaited<ReturnType<typeof review>>){
  if(before===MAX_VERSION)throw new PauseError('The current config version cannot be incremented.');
  const payer=reviewed.payer;
  if(payer?.executable!==false||!payer.owner.equals(SystemProgram.programId)||payer.data.length!==0||!validSlot(payer.lamports))
    throw new PauseError('The verified admin cannot act as the fee payer.');

  const latest=await rpc.getLatestBlockhashAndContext({commitment:FINALIZED,minContextSlot:reviewed.slot});
  const {blockhash,lastValidBlockHeight}=latest.value;
  if(!validSlot(latest.context.slot)||latest.context.slot<reviewed.slot||!pubkey(blockhash)||!validSlot(lastValidBlockHeight))
    throw new PauseError('A current finalized blockhash and expiry could not be verified.');
  const tx=adminMessage(id,blockhash,action,before),message=tx.compileMessage();
  const wire=tx.serialize({requireAllSignatures:false,verifySignatures:false});
  const expected=Buffer.from(reviewed.account.data);
  expected[CONFIG_PAUSED_OFFSET]=action==='pause'?1:0;
  expected.writeBigUInt64LE(before+1n,CONFIG_VERSION_OFFSET);
  const [fee,simulation]=await Promise.all([
    rpc.getFeeForMessage(message,FINALIZED),
    rpc.simulateTransaction(VersionedTransaction.deserialize(wire),{commitment:FINALIZED,minContextSlot:latest.context.slot,
      sigVerify:false,replaceRecentBlockhash:false,accounts:{encoding:'base64',addresses:[observation.config]}}),
  ]);
  if(!validSlot(fee.context.slot)||fee.context.slot<latest.context.slot||!validSlot(fee.value)||fee.value===0||payer.lamports<fee.value)
    throw new PauseError('A current fee within the admin wallet balance could not be verified.');
  const accounts=simulation.value.accounts,after=accounts?.[0];
  if(!validSlot(simulation.context.slot)||simulation.context.slot<latest.context.slot||simulation.value.err!==null||
    accounts?.length!==1||after?.executable!==false||after.owner!==observation.program||after.lamports!==reviewed.account.lamports||
    after.data.length!==2||after.data[1]!=='base64'||after.data[0]!==expected.toString('base64'))
    throw new PauseError(`Unsigned simulation did not prove the exact ${action} and config version change.`);

  const minContextSlot=Math.max(latest.context.slot,fee.context.slot,simulation.context.slot);
  const [height,valid]=await Promise.all([
    rpc.getBlockHeight({commitment:'confirmed',minContextSlot}),
    rpc.isBlockhashValid(blockhash,{commitment:'confirmed',minContextSlot}),
  ]);
  if(!validSlot(height)||!validSlot(valid.context.slot)||valid.context.slot<minContextSlot||valid.value!==true||lastValidBlockHeight-height<MIN_HEIGHTS_LEFT)
    throw new PauseError('The reviewed blockhash is expired or has too little remaining validity.');
  const bytes=message.serialize();
  return {...observation,status:'prepared' as const,expectedConfigVersion:String(before+1n),feeLamports:String(fee.value),
    blockhash,lastValidBlockHeight,quotedBlockHeight:height,simulationSlot:simulation.context.slot,
    transactionBase64:wire.toString('base64'),messageBase64:bytes.toString('base64'),messageSha256:digest(bytes)};
}

export function pauseProof(signature:string,messageSha256:string,priorConfigVersion:string){
  if(!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)||!(/^[a-f0-9]{64}$/.test(messageSha256))||
    !raw(priorConfigVersion)||BigInt(priorConfigVersion)>=MAX_VERSION)
    throw new PauseError('Use the public signature, message SHA-256, and prior config version from the original review.');
  return {signature,messageSha256,priorConfigVersion};
}

export async function verifyPause(rpc:PauseRpc,id:Identity,proof:ReturnType<typeof pauseProof>){
  return verifyMessage(rpc,id,proof,'finalized-paused');
}

export async function verifyResume(rpc:PauseRpc,id:Identity,proof:ReturnType<typeof pauseProof>){
  return verifyMessage(rpc,id,proof,'finalized-resumed');
}

async function verifyMessage<T extends 'finalized-paused'|'finalized-resumed'>(rpc:PauseRpc,id:Identity,input:ReturnType<typeof pauseProof>,status:T){
  const proof=pauseProof(input.signature,input.messageSha256,input.priorConfigVersion);
  if(await rpc.getGenesisHash()!==id.genesis)throw new PauseError('The RPC genesis does not match the selected cluster.');
  const {signature,messageSha256,priorConfigVersion}=proof;
  const action=status==='finalized-paused'?'pause':'resume';
  const observation={...identityRecord(id,action),...proof};
  const finalized=await rpc.getTransaction(signature,{commitment:FINALIZED,maxSupportedTransactionVersion:0});
  if(!finalized)return {...observation,status:'awaiting-finality' as const};
  const {transaction,meta,slot}=finalized;
  const {message,signatures}=transaction;
  if(!validSlot(slot)||meta?.err!==null||!validSlot(meta.fee)||meta.fee===0||
    message.version!=='legacy'||signatures.length!==1||signatures[0]!==signature)
    throw new PauseError(`The finalized record is not a successful single-signer ${action} transaction.`);
  const bytes=message.serialize(),expected=adminMessage(id,message.recentBlockhash,action,BigInt(priorConfigVersion)).serializeMessage();
  if(!bytes.equals(expected)||digest(bytes)!==messageSha256||!Transaction.populate(message,signatures).verifySignatures())
    throw new PauseError('The finalized message or admin signature differs from the original review.');

  const current=await snapshot(rpc,id,slot);
  const expectedVersion=BigInt(priorConfigVersion)+1n;
  if(action==='resume'&&(current.config.paused||current.config.configVersion!==expectedVersion))
    throw new PauseError('Current finalized config does not prove that the program resumed at the exact reviewed successor version.');
  if(action==='pause'&&(!current.config.paused||current.config.configVersion<expectedVersion))
    throw new PauseError('Current finalized config does not prove that the program remains paused.');
  return {...observation,status,transactionSlot:slot,observedSlot:current.slot,
    feeLamports:String(meta.fee),expectedConfigVersion:String(expectedVersion),observedConfigVersion:String(current.config.configVersion)};
}
