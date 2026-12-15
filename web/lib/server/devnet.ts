import {createPublicKey,randomUUID,verify} from 'node:crypto';
import {allocatePacketFee,verifiedStaticTable,MAX_WIRE_BYTES} from '../static-lookup.ts';
import {APPROVAL_DOMAIN,CONFIG_REPLAY_CLOCK_OFFSET,CONFIG_REPLAY_EXPIRIES_OFFSET,CONFIG_REPLAY_SLOTS,RESALE_HOLD_SECONDS} from '../../../src/chain-layout.ts';
import {AddressLookupTableAccount,AddressLookupTableProgram,Connection,Ed25519Program,Keypair,PublicKey,Transaction,TransactionMessage,VersionedTransaction,SystemProgram,SYSVAR_CLOCK_PUBKEY,clusterApiUrl} from '@solana/web3.js';
import type {AccountInfo,ConnectionConfig,ParsedInstruction,ParsedTransactionWithMeta,PartiallyDecodedInstruction,TransactionInstruction} from '@solana/web3.js';
import {Net} from '../../../src/providers.ts';
import {reviewedSaleEvidence} from '../../../src/approval.ts';
import {isAbsolute} from 'node:path';
import {hash,TOKEN,TOKEN22,pubkey,SOL,raw} from '../../../src/core.ts';
import {ACTIVITY_SIZE,activityPda,approvalDigest,parseActivity,ata,createBuyerAta,discriminator,feeInstructions,instructions,parseConfig,pda,resaleInstruction} from './abi.ts';
import {archiveEvidence,getEvidence,hasDurableEvidence} from './evidence-store.ts';
import {supportedMintLayout} from './mint-layout.ts';
import {approveMarketAsset,marketGateStatus} from './market-approval.ts';
import {reserveTreasury,treasuryLimits} from './treasury-budget.ts';
import {indexedSeller,recordFinalizedSale,type SaleCheckpoint} from './sale-registry.ts';
import {upstreamBudget,upstreamPolicyConfigured} from './upstream-budget.ts';

export {getEvidence};
export type Cluster='devnet'|'mainnet-beta';
export type Asset={mint:string,source:string};
const LOADER=new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const SYSVAR=new PublicKey('Sysvar1111111111111111111111111111111111111');
const DEVNET=clusterApiUrl('devnet');
const MIN_TREASURY=1_000_000n;
export const MAX_ASSETS=4;
export const GENESIS:Record<Cluster,string>={
  devnet:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  'mainnet-beta':'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
};
const RATE=new Map<string,number>();
const INFLIGHT=new Set<string>();
const SYS=SystemProgram.programId;
function fixture(){return (process.env.LAST_BID_DEVNET_FIXTURE_MINTS??'').split(',').map(x=>x.trim()).filter(Boolean);}
function p(r:PublicKey){return r.toBase58();}
function tokenProgram(key:PublicKey){return key.equals(new PublicKey(TOKEN))||key.equals(new PublicKey(TOKEN22));}
function clockSeconds(){return BigInt(Math.floor(Date.now()/1000));}
type SolAccount=AccountInfo<Buffer>;
type Snapshot={program:PublicKey,wallet:PublicKey,config:ReturnType<typeof parseConfig>,treasuryLamports:bigint,walletLamports:bigint,assets:Loaded[]};
type Loaded={source:PublicKey,mint:PublicKey,token:PublicKey,vault:PublicKey,amount:bigint,decimals:number,rentRefund:bigint,vaultExists:boolean,vaultPrefunded:bigint,activityExists:boolean,activityPrefunded:bigint};
type ReviewInputs={cluster:Cluster,wallet:string,assets:Asset[],versioned?:boolean};
type PreparedConfig={cluster:Cluster,program:PublicKey,rpc:string,mints:string[],lookup?:PublicKey};
export class ReviewError extends Error {
  readonly status:number;
  constructor(message:string,status=409){super(message);this.status=status;}
}
const reject=(msg:string,status=409):never=>{throw new ReviewError(msg,status);};

export function clusterOf(value:unknown):Cluster|null {
  return value==='devnet'||value==='mainnet-beta'?value:null;
}
function asUrl(value:unknown) {
  if(typeof value!=='string'||!value)return null;
  try{const u=new URL(value);return u.protocol==='https:'?u.href:null;}catch{return null;}
}
function validSigner(value:string) {
  const key=new PublicKey(value);
  return !key.equals(SYS)&&PublicKey.isOnCurve(key.toBytes());
}
function parseAddress(value:unknown):string {
  if(!pubkey(value))return reject('Enter a valid Solana address.',400);
  return value;
}
function transferEligibleMint(mint:string) {
  if(mint===SOL||mint==='9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP')return reject('Wrapped SOL is not supported.');
}
function systemLamports(a:SolAccount|null,message:string) {
  if(!a||!a.owner.equals(SYS)||a.executable||a.data.length!==0||!Number.isSafeInteger(a.lamports)||a.lamports<0)return reject(message);
  return BigInt(a.lamports);
}
function uintLamports(amount:number,message:string) {
  if(!Number.isSafeInteger(amount)||amount<0)return reject(message);
  return BigInt(amount);
}
async function rentQuote(conn:Connection,size:number,commitment:'confirmed'|'finalized'){
  const message='Required rent quote is unavailable.';
  const lamports=uintLamports(await conn.getMinimumBalanceForRentExemption(size,commitment),message);
  if(lamports===0n)return reject(message,503);
  return lamports;
}
function rawConfig(cluster:Cluster):PreparedConfig|null {
  const main=cluster==='mainnet-beta';
  const program=main?process.env.LAST_BID_MAINNET_PROGRAM_ID:process.env.LAST_BID_DEVNET_PROGRAM_ID;
  const rendered=main?process.env.NEXT_PUBLIC_LAST_BID_MAINNET_PROGRAM_ID:process.env.NEXT_PUBLIC_LAST_BID_DEVNET_PROGRAM_ID;
  const peer=main?process.env.LAST_BID_DEVNET_PROGRAM_ID:process.env.LAST_BID_MAINNET_PROGRAM_ID;
  const devnetOverride=process.env.LAST_BID_DEVNET_RPC_URL;
  const rpc=main?asUrl(process.env.LAST_BID_MAINNET_RPC_URL??process.env.MAINNET_RPC_URL):devnetOverride?asUrl(devnetOverride):DEVNET;
  const mints=main?[]:fixture();
  if(!pubkey(program)||program===peer||program!==rendered||!rpc||(!main&&(!mints.length||mints.some(m=>!pubkey(m)||m===SOL))))return null;
  const lookup=main?process.env.LAST_BID_MAINNET_ALT_ADDRESS:process.env.LAST_BID_DEVNET_ALT_ADDRESS;
  return {cluster,program:new PublicKey(program),rpc,mints:[...new Set(mints)],lookup:pubkey(lookup)?new PublicKey(lookup):undefined};
}
function signerOf(cluster:Cluster) {
  const main=cluster==='mainnet-beta';
  const ours=main?process.env.LAST_BID_MAINNET_EVIDENCE_SIGNER_BASE64:process.env.LAST_BID_DEVNET_EVIDENCE_SIGNER_BASE64;
  const other=main?process.env.LAST_BID_DEVNET_EVIDENCE_SIGNER_BASE64:process.env.LAST_BID_MAINNET_EVIDENCE_SIGNER_BASE64;
  try{
    const secret=Buffer.from(ours??'','base64');
    if(secret.length!==64||secret.toString('base64')!==ours)return null;
    const key=Keypair.fromSecretKey(secret);
    if(other){
      const peer=Buffer.from(other,'base64');
      if(peer.length===64&&peer.subarray(32).equals(key.publicKey.toBuffer()))return null;
    }
    return key;
  }catch{return null;}
}
async function readiness(c:Cluster){
  const configured=rawConfig(c);
  if(!configured)return {enabled:false,programId:null,reason:c==='devnet'?'Devnet fixtures are not configured.':'Mainnet deployment is not configured.'};
  if(c==='mainnet-beta'&&process.env.LAST_BID_ENABLE_MAINNET!=='true')return {enabled:false,programId:p(configured.program),reason:'Mainnet sales are disabled.'};
  let durable=false;
  try{durable=hasDurableEvidence();}catch{return {enabled:false,programId:p(configured.program),reason:'Evidence storage is not configured correctly.'};}
  if(c==='devnet'&&!durable&&!(process.env.LAST_BID_EVIDENCE_DIRECTORY&&isAbsolute(process.env.LAST_BID_EVIDENCE_DIRECTORY)))return {enabled:false,programId:p(configured.program),reason:'Devnet evidence storage is not configured.'};
  if(c==='mainnet-beta'&&(!durable||!await marketGateStatus().catch(()=>false)))return {enabled:false,programId:p(configured.program),reason:'Mainnet needs a verified market gate and durable evidence.'};
  if(c==='mainnet-beta'&&!treasuryLimits())return {enabled:false,programId:p(configured.program),reason:'Mainnet treasury limits are missing or invalid.'};
  if(!upstreamPolicyConfigured(c))return {enabled:false,programId:p(configured.program),reason:'Provider request limits are missing or invalid.'};
  if(!signerOf(c))return {enabled:false,programId:p(configured.program),reason:'This cluster does not have its own evidence signer.'};
  return {enabled:true,programId:p(configured.program),reason:null};
}
export async function clusterAvailability(cluster:Cluster){return readiness(cluster);}
export async function availability(){
  const [d,m]=await Promise.all([readiness('devnet'),readiness('mainnet-beta')]);
  return {clusters:{devnet:d,'mainnet-beta':m},maxAssets:MAX_ASSETS};
}
async function configured(cluster:Cluster,issue=false,deadline?:AbortSignal,operator=false){
  if(issue){
    const a=await readiness(cluster);
    if(!a.enabled)return reject(a.reason??'Sales unavailable.',503);
  }
  const c=rawConfig(cluster);
  if(!c)return reject('This cluster has no configured Last Bid program.',503);
  // Disable mainnet signing/resale on any missing operational or evidence prerequisite.
  const admit=upstreamBudget(cluster,issue?'sale':'preview');
  const network:ConnectionConfig['fetch']=async (input,init)=>{
    const bound=AbortSignal.timeout(9000);
    const signal=AbortSignal.any([bound,...(deadline?[deadline]:[]),...(init?.signal?[init.signal]:[])]);
    if(!operator&&!await admit('rpc',signal,c.rpc))return new Response(null,{status:429,statusText:'Provider request budget unavailable'});
    return fetch(input,{...init,signal,redirect:'error'});
  };
  const conn=new Connection(c.rpc,{commitment:'confirmed',disableRetryOnRateLimit:true,fetch:network});
  if(await conn.getGenesisHash()!==GENESIS[cluster])return reject('Unable to verify the requested Solana cluster.',503);
  return {...c,conn};
}
export function allowance(arg:{wallet:string,cluster?:Cluster,mint?:string,source?:string}){
  const key=(arg.cluster??'devnet')+'|'+arg.wallet;
  if((RATE.get(key)??0)>Date.now()-4000)return false;
  if(RATE.size>=128)RATE.delete(RATE.keys().next().value!);
  RATE.set(key,Date.now());
  return true;
}
export function reviewInput(rawInput:Record<string,unknown>|null):ReviewInputs {
  const j=rawInput;
  if(!j)return reject('Invalid sale review.',400);
  const cluster=clusterOf(j.cluster??'devnet');
  if(!cluster)return reject('Choose a supported Solana cluster.',400);
  const wallet=parseAddress(j.wallet);
  if(!validSigner(wallet))return reject('Sales need a wallet-controlled signer account.',400);
  const list=j.assets===undefined?[{mint:j.mint,source:j.source}]:j.assets;
  if(!Array.isArray(list)||list.length<1||list.length>MAX_ASSETS)return reject('Choose between 1 and '+MAX_ASSETS+' source token accounts.',400);
  const assets:Asset[]=list.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))return reject('Invalid source token account selection.',400);
    const mint=parseAddress(item.mint), source=parseAddress(item.source);
    transferEligibleMint(mint);
    return {mint,source};
  });
  if(new Set(assets.map(a=>a.source)).size!==assets.length)return reject('Each source token account can appear only once.',400);
  if(j.versioned!==undefined&&typeof j.versioned!=='boolean')return reject('Invalid wallet version capability.',400);
  return {cluster,wallet,assets,...(j.versioned===true?{versioned:true}:{})};
}
export async function devnetRows(wallet:string) {
  const c=await configured('devnet');
  const net=new Net({...process.env,RPC_URL:c.rpc},fetch,undefined,undefined,upstreamBudget('devnet','preview'));
  const all=await net.accounts(wallet);
  const rows=[];
  for(const a of all.filter(a=>c.mints.includes(a.mint)).slice(0,8)){
    const transfer=await net.transfer(a,wallet);
    rows.push({...a,status:transfer.kind==='ok'?'eligible':'blocked',transfer,
      quote:{kind:'unknown',reason:'Devnet fixture. No market check performed.'},
      pools:{kind:'unknown',reason:'Devnet fixture. No CoinGecko market check performed.'},
      trades:{kind:'unknown',reason:'Devnet fixture. No trade check performed.'},
      purchase:{kind:'unknown',reason:'Devnet fixture. Purchase check is skipped.'},
      costMicros:null,lotDates:[],costSource:null,evidenceHash:null});
  }
  return {wallet,mode:'devnet',rows,tokenAccounts:all.length,scanned:rows.length,notes:['DEVNET DEMO: allowlisted fixture tokens only. Market and purchase checks are not performed on this cluster.', 'No real funds or mainnet sales.']};
}
function verifiedToken(a:SolAccount|null, mint:PublicKey, owner:PublicKey, target?:PublicKey){
  if(!a||!tokenProgram(a.owner)||a.executable||target&&!a.owner.equals(target))return reject('Token account owner is unsupported.');
  const d=a.data, t22=p(a.owner)===TOKEN22;
  if(d.length!==165&&(!t22||d.length!==170||d[165]!==2||d.readUInt16LE(166)!==7||d.readUInt16LE(168)!==0))
    return reject('This token account has unsupported extensions.');
  if(!d.subarray(0,32).equals(mint.toBuffer())||!d.subarray(32,64).equals(owner.toBuffer())||
    d[108]!==1||d.readUInt32LE(72)!==0||d.readUInt32LE(109)!==0||
    (d.readUInt32LE(129)!==0&&(d.readUInt32LE(129)!==1||!d.subarray(133,165).equals(owner.toBuffer()))))
    return reject('Token account is frozen, delegated, wrapped, or not owned by the reviewed wallet.');
  return {token:a.owner,amount:d.readBigUInt64LE(64),lamports:uintLamports(a.lamports,'Unexpected token account funding.')};
}
function verifiedMint(m:SolAccount|null, token?:PublicKey){
  if(!m||!tokenProgram(m.owner)||m.executable||token&&!m.owner.equals(token)||!supportedMintLayout(m.data,p(m.owner)===TOKEN22))
    return reject('Mint is unavailable or has unsupported extensions.');
  return {token:m.owner,decimals:m.data[44]};
}
function verifiedProgram(pi:SolAccount|null,ci:SolAccount|null,program:PublicKey,operation:'issue'|'index'='issue'){
  if(!pi?.executable||!pi.owner.equals(LOADER)||!ci?.owner.equals(program)||ci.executable)
    return reject('The configured Last Bid deployment is unavailable.',503);
  const out=parseConfig(ci.data);
  if(out.paused&&operation==='issue')return reject('Last Bid is paused on this cluster.');
  return out;
}

export async function inspectMainnetTreasury(signal:AbortSignal,open=configured){
  const {conn,program}=await open('mainnet-beta',false,signal,true);
  const [{context,value:[pi,ci,ti,clock]},activityRent,legacyRent,extendedRent]=await Promise.all([
    conn.getMultipleAccountsInfoAndContext([program,pda(program,'config'),pda(program,'treasury'),SYSVAR_CLOCK_PUBKEY],'finalized'),
    rentQuote(conn,ACTIVITY_SIZE,'finalized'),rentQuote(conn,165,'finalized'),rentQuote(conn,170,'finalized'),
  ]);
  const {price,fee,resale,paused,configVersion,finalizedSales}=verifiedProgram(pi,ci,program,'index');
  if(!clock?.owner.equals(SYSVAR)||clock.executable||clock.data.length!==40||!Number.isSafeInteger(context.slot)||
    context.slot<1||clock.data.readBigUInt64LE(0)!==BigInt(context.slot))return reject('Finalized Solana clock is unavailable.',503);
  const timestamp=clock.data.readBigInt64LE(32),configBytes=ci!.data;
  const floor=configBytes.readBigInt64LE(CONFIG_REPLAY_CLOCK_OFFSET);
  if(timestamp<=0n||floor<0n)return reject('Finalized Solana clock is unavailable.',503);
  const replayTime=timestamp>floor?timestamp:floor;
  let replayUsed=0;
  for(let i=0;i<CONFIG_REPLAY_SLOTS;i++)if(configBytes.readBigInt64LE(CONFIG_REPLAY_EXPIRIES_OFFSET+i*8)>=replayTime)replayUsed++;
  const balance=systemLamports(ti,'Finalized treasury balance is unavailable.');
  const existingHold=MIN_TREASURY+(price>fee?price-fee:0n);
  const legacyHold=MIN_TREASURY+activityRent+(price>legacyRent?price:legacyRent);
  const extendedHold=MIN_TREASURY+activityRent+(price>extendedRent?price:extendedRent);
  return {slot:context.slot,paused,price,resalePrice:resale,configVersion,finalizedSales,balance,activityRent,existingHold,legacyHold,extendedHold,
    replay:{used:replayUsed,capacity:CONFIG_REPLAY_SLOTS}};
}

async function snapshot(conn:Connection,program:PublicKey,wallet:PublicKey,a:Asset[]):Promise<Snapshot>{
  const configKey=pda(program,'config'),tr=pda(program,'treasury'),va=pda(program,'vault');
  // Fetch both possible canonical addresses in the same RPC snapshot; mint owner dictates which is trusted.
  const base=[program,configKey,tr,wallet];
  const groups=a.map(one=>{
    const mint=new PublicKey(one.mint),source=new PublicKey(one.source);
    return {mint,source,legacy:ata(va,mint,new PublicKey(TOKEN)),extended:ata(va,mint,new PublicKey(TOKEN22))};
  });
  const addresses=[...base,...groups.flatMap(g=>[g.mint,g.source,g.legacy,g.extended,activityPda(program,g.mint)])];
  const [pi,ci,ti,wi,...items]=await conn.getMultipleAccountsInfo(addresses,'confirmed');
  const config=verifiedProgram(pi,ci,program);
  const treasuryLamports=systemLamports(ti,'Treasury is unavailable.');
  const walletLamports=systemLamports(wi,'The selected wallet cannot pay Solana network fees.');
  const assets=groups.map((g,i)=>{
    const [mi,si,li,ei,ai]=items.slice(i*5,i*5+5);
    const {token,decimals}=verifiedMint(mi);
    const {amount,lamports}=verifiedToken(si,g.mint,wallet,token);
    if(!amount)return reject('Source balance is empty.');
    const extended=p(token)===TOKEN22;
    const paired=extended?ei:li,vault=extended?g.extended:g.legacy;
    if(g.source.equals(vault))return reject('Source token account cannot be the Last Bid vault.');
    const vaultExists=!!paired?.owner.equals(token);
    const vaultPrefunded=paired&&!vaultExists?systemLamports(paired,'Unexpected vault allocation.'):0n;
    if(vaultExists)verifiedToken(paired,g.mint,va,token);
    const activity=verifiedActivity(ai,program),activityExists=activity!==null;
    const activityPrefunded=ai&&!activityExists?systemLamports(ai,'Unexpected vault activity allocation.'):0n;
    return {source:g.source,mint:g.mint,token,vault,amount,decimals,rentRefund:lamports,vaultExists,vaultPrefunded,activityExists,activityPrefunded};
  });
  return {program,wallet,config,treasuryLamports,walletLamports,assets};
}
export function projectedTerms(args:{activityRent?:bigint,exists:boolean,prefunded:bigint,rent:bigint,sourceRefund:bigint,price:bigint,flatFee:bigint,networkFee:bigint,treasury:bigint,wallet:bigint}) {
  const {exists,prefunded,rent,sourceRefund,price,flatFee,networkFee,treasury,wallet,activityRent=0n}=args;
  const rentDue=exists||prefunded>=rent?0n:rent-prefunded;
  const serviceFee=exists?flatFee:rentDue;
  const sellerProceeds=sourceRefund+price-serviceFee-networkFee;
  const treasuryPeakDebit=activityRent+rentDue+(price>serviceFee?price-serviceFee:0n);
  if(sourceRefund<serviceFee||sellerProceeds<0n)return reject('The wallet would lose lamports after the reviewed service and Solana fees.');
  if(wallet<networkFee)return reject('The wallet needs enough SOL to pay the network fee before rent returns.');
  if(treasury<treasuryPeakDebit+MIN_TREASURY)return reject('Treasury cannot cover the ordered sale and vault rent.');
  return {rentDue,serviceFee,afterTreasury:treasury-activityRent-rentDue-price+serviceFee,afterWallet:wallet+sellerProceeds,sellerProceeds};
}
function snapshotStillMatches(x:Snapshot,y:Snapshot) {
  if(x.config.configVersion!==y.config.configVersion||x.config.price!==y.config.price||x.config.fee!==y.config.fee||
    !x.config.signer.equals(y.config.signer)||x.assets.length!==y.assets.length)return false;
  return x.assets.every((a,i)=>{
    const b=y.assets[i];
    return a.source.equals(b.source)&&a.token.equals(b.token)&&a.amount===b.amount&&a.rentRefund===b.rentRefund&&
      a.vaultExists===b.vaultExists&&a.vaultPrefunded===b.vaultPrefunded&&a.activityExists===b.activityExists&&a.activityPrefunded===b.activityPrefunded;
  });
}
export async function sale(single:{wallet:string,mint:string,source:string,cluster?:Cluster}) {
  return reviewSale(reviewInput(single));
}
type ReviewTransport={
  open:typeof configured, signer:typeof signerOf,
  market:(asset:Parameters<typeof approveMarketAsset>[0],signal?:AbortSignal)=>ReturnType<typeof approveMarketAsset>, gate:()=>Promise<boolean>,
  durable:()=>boolean, archive:typeof archiveEvidence, reserve:typeof reserveTreasury,
};
const trustedReview:ReviewTransport={open:configured,signer:signerOf,market:approveMarketAsset,gate:marketGateStatus,durable:hasDurableEvidence,archive:archiveEvidence,reserve:reserveTreasury};
export async function reviewSale(input:ReviewInputs,transport:ReviewTransport=trustedReview) {
  // One global in-process guard plus per-wallet route throttle constrains provider work.
  if(INFLIGHT.size>=3)return reject('Too many sales are being reviewed. Try again shortly.',429);
  const job=input.cluster+'|'+input.wallet;
  if(INFLIGHT.has(job))return reject('A review is already in progress for this wallet.',429);
  INFLIGHT.add(job);
  try{return await issue(input,transport);}
  finally{INFLIGHT.delete(job);}
}
async function issue({cluster,wallet,assets:requested,versioned}:ReviewInputs,t:ReviewTransport){
  const deadline=AbortSignal.timeout(55_000);
  const notExpired=()=>{if(deadline.aborted)return reject('Review timed out without offering a transaction. Try fewer source accounts.',503);};
  const c=await t.open(cluster,true,deadline), seller=new PublicKey(wallet);
  if(cluster==='devnet'&&requested.some(a=>!c.mints.includes(a.mint)))return reject('Only configured devnet test mints can be sold.');
  let table:AddressLookupTableAccount|null=null;
  if(versioned&&requested.length>=2&&c.lookup){
    try{
      const {value,context}=await c.conn.getAccountInfoAndContext(c.lookup,{commitment:'finalized'});
      if(value?.owner.equals(AddressLookupTableProgram.programId)&&!value.executable){
        const candidate=new AddressLookupTableAccount({key:c.lookup,state:AddressLookupTableAccount.deserialize(value.data)});
        if(verifiedStaticTable(candidate,c.program,context.slot))table=candidate;
      }
    }catch{/* No safe lookup; offer one fresh legacy sale only. */}
  }
  const assets=requested.slice(0,table?2:1),remaining=requested.slice(assets.length);
  const signer=t.signer(cluster);
  if(!signer)return reject('No evidence signer is available for this cluster.',503);
  const first=await snapshot(c.conn,c.program,seller,assets);
  if(!first.config.signer.equals(signer.publicKey)||first.config.price===0n)return reject('The configured oracle does not match the program.',503);
  notExpired();
  const market:any[]=[];
  if(cluster==='mainnet-beta'){
    const results=await Promise.allSettled(first.assets.map(a=>t.market({wallet,mint:p(a.mint),source:p(a.source),amount:String(a.amount)},deadline)));
    notExpired();
    if(results.some(x=>x.status==='rejected'))return reject('Market or purchase evidence did not pass. No transaction was offered.');
    for(const x of results)if(x.status==='fulfilled')market.push(x.value);
    if(market.some(x=>!x||typeof x!=='object'||Array.isArray(x)))return reject('The market response could not be proven.');
  }
  const [latest,snap]=await Promise.all([c.conn.getLatestBlockhash('confirmed'),snapshot(c.conn,c.program,seller,assets)]);
  if(!snapshotStillMatches(first,snap))return reject('Program state or source balances changed. Review the batch again.');
  const expiry=clockSeconds()+180n,seen=new Set<string>();
  // Only newly funded vaults actually need rent estimates. Estimate once per distinct token program.
  const rents=new Map<number,bigint>();
  const sizes:number[]=[...new Set(snap.assets.filter(a=>!a.vaultExists).map(a=>p(a.token)===TOKEN22?170:165))];
  if(snap.assets.some(a=>!a.activityExists))sizes.push(ACTIVITY_SIZE);
  await Promise.all(sizes.map(async length=>rents.set(length,await rentQuote(c.conn,length,'confirmed'))));
  const configVersion=snap.config.configVersion;
  const drafts=snap.assets.map(a=>{
    const vaultKey=p(a.vault),exists=a.vaultExists||seen.has(vaultKey),length=p(a.token)===TOKEN22?170:165;
    const rent=rents.get(length)??0n,activityMinimum=rents.get(ACTIVITY_SIZE)??0n;
    const activityRent=a.activityExists||seen.has(vaultKey)||a.activityPrefunded>=activityMinimum?0n:activityMinimum-a.activityPrefunded;
    const reimbursement=exists?0n:rent>a.vaultPrefunded?rent-a.vaultPrefunded:0n;
    const service=exists?snap.config.fee:reimbursement;
    const base={program:c.program,seller,source:a.source,mint:a.mint,token:a.token,amount:a.amount,expiry,price:snap.config.price,feeBound:service,configVersion};
    // The pricing RPC sees a deliberately invalid Ed25519 signature, never a signed
    // placeholder approval. It only needs the exact message layout and signature counts.
    const feeQuote=feeInstructions({...base,evidenceHash:'01'.repeat(32)},signer.publicKey);
    seen.add(vaultKey);
    return {a,exists,rent,activityRent,base,feeQuote};
  });
  const makePacket=(ixs:TransactionInstruction[])=>table
    ?new VersionedTransaction(new TransactionMessage({payerKey:seller,recentBlockhash:latest.blockhash,instructions:ixs}).compileToV0Message([table]))
    :buildTx(latest,seller,ixs);
  const feePacket=makePacket(drafts.flatMap(d=>d.feeQuote));
  const q=await c.conn.getFeeForMessage(feePacket instanceof VersionedTransaction?feePacket.message:feePacket.compileMessage(),'confirmed');
  if(q.value===null)return reject('Solana network fee is not available.',503);
  const packetFee=uintLamports(q.value,'Solana network fee is not available.');
  if(snap.walletLamports<packetFee)return reject('The wallet needs enough SOL to pay the whole packet fee before rent returns.');
  const fees=allocatePacketFee(packetFee,drafts.length);
  notExpired();
  let treasury=snap.treasuryLamports,walletFunding=snap.walletLamports;
  const proposed=drafts.map(({a,exists,rent,activityRent,base},offset)=>{
    const fee=fees[offset];
    const step=projectedTerms({exists,prefunded:a.vaultPrefunded,rent,activityRent,sourceRefund:a.rentRefund,
      price:snap.config.price,flatFee:snap.config.fee,networkFee:fee,treasury,wallet:walletFunding});
    treasury=step.afterTreasury; walletFunding=step.afterWallet;
    const summary={priceLamports:String(snap.config.price),feeLamports:String(step.serviceFee),
      rentRefundLamports:String(a.rentRefund),networkFeeLamports:String(fee)};
    const intent={wallet,source:p(a.source),mint:p(a.mint),amount:String(a.amount)};
    if(cluster==='mainnet-beta'&&!reviewedSaleEvidence(market[offset],intent).accepted)
      return reject('Market evidence became stale or changed while preparing the batch. Review again.');
    const evidence={...(cluster==='mainnet-beta'?market[offset]:{}),schema:'last-bid-evidence/1',stage:'approved-unsigned',
      mode:cluster==='devnet'?'devnet-fixture':'mainnet-readonly',cluster,programId:p(c.program),...intent,decimals:a.decimals,tokenProgram:p(a.token),...summary,
      configVersion:String(configVersion),approvalId:randomUUID(),expiresAt:String(expiry),reviewedAt:new Date().toISOString(),
      marketChecked:cluster==='mainnet-beta',purchaseChecked:cluster==='mainnet-beta'};
    const evidenceHash=hash(evidence);
    return {a,base,evidence,evidenceHash,summary,intent};
  });
  const confirmed=await c.conn.getBlockHeight('confirmed');
  notExpired();
  if(latest.lastValidBlockHeight-confirmed<25||expiry-clockSeconds()<30n)return reject('Review expired while assembling the batch. Try again.');
  if(cluster==='mainnet-beta'&&(!await t.gate().catch(()=>false)||!t.durable()))return reject('Mainnet gate or evidence storage is unavailable.',503);
  if(cluster==='mainnet-beta'&&proposed.some(q=>!reviewedSaleEvidence(q.evidence,q.intent).accepted))return reject('Market evidence is no longer fresh. Review again.');
  notExpired();
  const archived=await Promise.all(proposed.map(q=>t.archive(q.evidence,cluster)));
  notExpired();
  if(archived.some((id,i)=>id!==proposed[i].evidenceHash))return reject('Evidence could not be retained.',503);
  if(cluster==='mainnet-beta'&&proposed.some(q=>!reviewedSaleEvidence(q.evidence,q.intent).accepted))return reject('Market evidence expired before review could be delivered.');
  if(cluster==='mainnet-beta'){
    const activities=[...new Set(proposed.map(q=>p(q.a.mint)))].map(mint=>activityPda(c.program,new PublicKey(mint)));
    const finalized=await c.conn.getMultipleAccountsInfo(activities,'finalized');
    if(finalized.length!==activities.length)return reject('Finalized treasury exposure could not be verified.',503);
    const newMints=finalized.filter(account=>verifiedActivity(account,c.program)===null).length;
    const activityRent=newMints?await rentQuote(c.conn,ACTIVITY_SIZE,'finalized'):0n;
    notExpired();
    const reservation=await t.reserve({program:p(c.program),price:snap.config.price,expiry,newMints,
      lamports:snap.config.price*BigInt(proposed.length)+activityRent*BigInt(newMints)},deadline);
    if(reservation==='limited')return reject('Mainnet treasury pilot limit reached.',429);
    if(reservation!=='reserved')return reject('Mainnet treasury budget is unavailable.',503);
    notExpired();
    if(expiry-clockSeconds()<25n||proposed.some(q=>!reviewedSaleEvidence(q.evidence,q.intent).accepted))
      return reject('Market evidence expired before review could be delivered.');
  }
  const firstWire=encode(makePacket(proposed.flatMap(q=>instructions({...q.base,evidenceHash:q.evidenceHash},signer.secretKey))));
  // Even an unsigned seller packet carries an authentic oracle signature. Do not
  // expose those bytes outside this process (including the simulation RPC) until all
  // evidence is durably retained. Staged evidence is not a confirmed sale receipt.
  const [_,height]=await Promise.all([simulation(c.conn,firstWire),c.conn.getBlockHeight('confirmed')]);
  notExpired();
  if(latest.lastValidBlockHeight-height<20||expiry-clockSeconds()<25n)return reject('Review expired before delivery. Try again.');
  const items=proposed.map(q=>({
    base64:table?'':firstWire.toString('base64'),blockhash:latest.blockhash,lastValidBlockHeight:latest.lastValidBlockHeight,
    mint:p(q.a.mint),source:p(q.a.source),amount:String(q.a.amount),evidenceHash:q.evidenceHash,summary:q.summary,configVersion:String(configVersion),
    simulation:'passed' as const,
  }));
  return {cluster,wallet,programId:p(c.program),transactions:table?[]:items,
    ...(remaining.length?{remaining}:{}),
    ...(table?{packet:{base64:firstWire.toString('base64'),...latest,lookupTable:p(table.key),networkFeeLamports:String(packetFee),items}}:{})};
}

function buildTx(latest:{blockhash:string,lastValidBlockHeight:number},payer:PublicKey,ixs:TransactionInstruction[]){
  return new Transaction({feePayer:payer,...latest}).add(...ixs);
}
function encode(tx:Transaction|VersionedTransaction){
  const b=tx instanceof VersionedTransaction?Buffer.from(tx.serialize()):tx.serialize({requireAllSignatures:false,verifySignatures:false});
  if(b.length>MAX_WIRE_BYTES)return reject('Unsigned transaction exceeds the Solana packet limit.',503);
  return b;
}
async function simulation(conn:Connection,wire:Buffer){
  const sim=await conn.simulateTransaction(VersionedTransaction.deserialize(wire),{sigVerify:false,commitment:'confirmed'});
  if(sim.value.err)return reject('The transaction did not pass simulation. Refresh the review.');
}
export async function sourceForAction(cluster:Cluster,wallet:string,mint:string,requested:string|null){
  // Wallet acknowledgement is always next; this path only reads balances.
  const c=await configured(cluster,true);
  if(cluster==='devnet'&&!c.mints.includes(mint))return reject('Only configured devnet fixtures are supported.');
  const net=new Net({...process.env,RPC_URL:c.rpc},fetch,undefined,undefined,upstreamBudget(cluster,'sale'));
  const all=await net.accounts(wallet);
  const hits=all.filter(x=>x.mint===mint&&(!requested||x.address===requested));
  if(hits.length!==1)return reject('Exactly one matching source account must be selected.');
  return hits[0].address;
}
function verifiedActivity(ai:SolAccount|null,program:PublicKey){
  if(!ai||!ai.owner.equals(program))return null;
  if(ai.executable)return reject('Invalid vault activity account.',503);
  return parseActivity(ai.data);
}
function resaleAvailableAt(activity:ReturnType<typeof verifiedActivity>){
  if(!activity)return null;
  const seconds=activity.lastSaleAt+BigInt(RESALE_HOLD_SECONDS);
  if(seconds<0n||seconds>4_102_444_800n)return reject('Unexpected vault holding deadline.',503);
  return new Date(Number(seconds)*1000).toISOString();
}
export async function vaultState(cluster:Cluster='devnet'){
  const c=await configured(cluster), key=pda(c.program,'config'), auth=pda(c.program,'vault');
  const [acc,v1,v2]=await Promise.all([c.conn.getAccountInfo(key,'finalized'),c.conn.getParsedTokenAccountsByOwner(auth,{programId:new PublicKey(TOKEN)},'finalized'),c.conn.getParsedTokenAccountsByOwner(auth,{programId:new PublicKey(TOKEN22)},'finalized')]);
  if(!acc?.owner.equals(c.program))return reject('Vault source unavailable.',503);
  const conf=parseConfig(acc.data);
  const vault=[...v1.value,...v2.value].map(r=>{
    const i=r.account.data.parsed?.info,tokenProgram=p(r.account.owner);
    return {mint:i?.mint,amount:i?.tokenAmount?.amount,address:p(r.pubkey),tokenProgram};
  }).filter(r=>pubkey(r.mint)&&raw(r.amount)&&r.amount!=='0'&&tokenProgram(new PublicKey(r.tokenProgram))&&r.address===p(ata(auth,new PublicKey(r.mint),new PublicKey(r.tokenProgram))));
  const records=[];
  for(let i=0;i<vault.length;i+=100){
    const rows=vault.slice(i,i+100),ai=await c.conn.getMultipleAccountsInfo(rows.map(r=>activityPda(c.program,new PublicKey(r.mint))),'finalized');
    records.push(...rows.map((r,j)=>({...r,resaleAvailableAt:resaleAvailableAt(verifiedActivity(ai[j],c.program))})));
  }
  return {mode:cluster,cluster,programId:p(c.program),vaultAuthority:p(auth),sequence:String(conf.salesCount),totalSales:String(conf.finalizedSales),resalePriceLamports:String(conf.resale),paused:conf.paused,mints:c.mints.length,vault:records};
}
export async function reviewResale(cluster:Cluster,wallet:string,mintAddress:string,open:typeof configured=configured,lookup:typeof indexedSeller=indexedSeller){
  const deadline=AbortSignal.timeout(45_000);
  if(!pubkey(wallet)||!validSigner(wallet)||!pubkey(mintAddress))return reject('Enter a wallet and mint.',400);
  transferEligibleMint(mintAddress);
  const c=await open(cluster,true,deadline), buyer=new PublicKey(wallet),mint=new PublicKey(mintAddress);
  const tr=pda(c.program,'treasury'),va=pda(c.program,'vault'),key=pda(c.program,'config');
  const [pi,ci,mi,bi]=await c.conn.getMultipleAccountsInfo([c.program,key,mint,buyer],'confirmed');
  const conf=verifiedProgram(pi,ci,c.program), funds=systemLamports(bi,'Buyer wallet is unavailable.');
  if(conf.resale===0n)return reject('Vault resale is closed.');
  const {token}=verifiedMint(mi);
  const source=ata(va,mint,token),buyerAta=ata(buyer,mint,token);
  const {value:[vault,buyerToken,treasury,activityInfo],context}=await c.conn.getMultipleAccountsInfoAndContext([source,buyerAta,tr,activityPda(c.program,mint)],'finalized');
  systemLamports(treasury,'Resale treasury is unavailable.');
  const {amount}=verifiedToken(vault,mint,va,token);
  if(amount===0n)return reject('This vault has no token balance available to buy.');
  const activity=verifiedActivity(activityInfo,c.program),available=resaleAvailableAt(activity);
  if(!activity||!available)return reject('No finalized sale history is available for this vault.',503);
  if(Date.parse(available)>Date.now())return reject("Vault resale is closed during this mint's 30-day holding period.");
  const proof={cluster,program:p(c.program),mint:mintAddress,start:conf.initializationSlot,slot:context.slot,count:activity.salesCount};
  const status=await lookup(proof,wallet,deadline);
  if(status==='prior')return reject('This wallet previously sold into this mint. Buy-back is not offered.');
  if(status!=='clear')await scanVaultSales(c.conn,c.program,source,mint,proof,deadline,{buyer:wallet});
  if(deadline.aborted)return reject('Finalized seller history could not be verified.',503);
  const buyerExists=!!buyerToken?.owner.equals(token);
  let buyerAtaRent=0n;
  if(buyerExists)verifiedToken(buyerToken,mint,buyer,token);
  else{
    const fund=buyerToken?systemLamports(buyerToken,'Existing buyer token address is unsupported.'):0n;
    const quote=await rentQuote(c.conn,p(token)===TOKEN22?170:165,'confirmed');
    buyerAtaRent=quote>fund?quote-fund:0n;
  }
  const ixs=buyerExists?[]:[createBuyerAta(buyer,mint,token)];
  ixs.push(resaleInstruction({program:c.program,buyer,mint,token,amount,price:conf.resale}));
  const latest=await c.conn.getLatestBlockhash('confirmed'),tx=buildTx(latest,buyer,ixs);
  const q=await c.conn.getFeeForMessage(tx.compileMessage(),'confirmed');
  if(q.value===null)return reject('Network fee unavailable.',503);
  const network=uintLamports(q.value,'Network fee unavailable.');
  if(funds<conf.resale+buyerAtaRent+network)return reject('The wallet cannot cover the reviewed price, rent, and fees.');
  const wire=encode(tx);
  await simulation(c.conn,wire);
  return {cluster,wallet,programId:p(c.program),base64:wire.toString('base64'),
    blockhash:latest.blockhash,lastValidBlockHeight:latest.lastValidBlockHeight,mint:mintAddress,source:p(source),amount:String(amount),
    summary:{priceLamports:String(conf.resale),networkFeeLamports:String(network),buyerAtaRentLamports:String(buyerAtaRent)}};
}

function decode58(s:string){
  const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  if(!s||s.length>500)throw Error('Invalid encoded event');
  let n=0n;for(const c of s){const i=alphabet.indexOf(c);if(i<0)throw Error('Invalid encoded event');n=n*58n+BigInt(i);}
  const bytes:number[]=[];for(;n>0;n>>=8n)bytes.push(Number(n&255n));bytes.reverse();
  return Buffer.concat([Buffer.alloc(s.match(/^1+/)?.[0].length??0),Buffer.from(bytes)]);
}
export function eventFrom(data:Buffer){
  if(data.length!==216||!data.subarray(0,8).equals(Buffer.from('e445a52e51cb9a1d','hex'))||
    !data.subarray(8,16).equals(discriminator('event:SaleEvent')))throw Error('Not a Last Bid SaleEvent');
  const field=(i:number)=>new PublicKey(data.subarray(i,i+32)).toBase58();
  const u=(i:number)=>String(data.readBigUInt64LE(i));
  const ts=Number(data.readBigInt64LE(200));
  if(!Number.isSafeInteger(ts)||ts<0||ts>4_102_444_800)throw Error('Bad event timestamp');
  return {wallet:field(16),mint:field(48),source:field(80),amount:u(112),priceLamports:u(120),feeLamports:u(128),
    rentRefundLamports:u(136),netBeforeNetworkFeeLamports:u(144),vaultRentLamports:u(152),evidenceHash:data.subarray(160,192).toString('hex'),
    slot:u(192),soldAt:new Date(ts*1000).toISOString(),saleId:u(208)};
}
// The finalized program checked the signer in force at execution. It may
// have rotated since then, so verify the historical key and exact message.
function signedSale(program:PublicKey,accounts:PublicKey[],data:Buffer,previous:ParsedInstruction|PartiallyDecodedInstruction|undefined){
  if(!previous||!('data' in previous)||!previous.programId.equals(Ed25519Program.programId)||previous.accounts.length)return false;
  const bytes=decode58(previous.data);
  if(bytes.length!==144)return false;
  const publicKey=bytes.subarray(16,48),signature=bytes.subarray(48,112);
  const message=approvalDigest(Buffer.concat([Buffer.from(APPROVAL_DOMAIN),program.toBuffer(),accounts[3].toBuffer(),
    accounts[4].toBuffer(),accounts[5].toBuffer(),data.subarray(8)]));
  const canonical=Ed25519Program.createInstructionWithPublicKey({publicKey,signature,message});
  if(!bytes.equals(canonical.data))return false;
  const key=createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:publicKey.toString('base64url')}});
  return verify(null,message,key,signature);
}

// Only an operator backfill or refresh writes this index. The caller supplies
// a deadline, never a count. Receipt and report reads stay read-only.
export async function backfillSaleRegistry(cluster:Cluster,mintAddress:string,signal:AbortSignal,
  deps={open:configured,record:recordFinalizedSale,lookup:indexedSeller}){
  if(!pubkey(mintAddress)||signal.aborted)return reject('Invalid or expired registry request.',400);
  const {conn,program}=await deps.open(cluster,false,signal,true),mint=new PublicKey(mintAddress);
  const {context,value:[pi,ci,mi,ai]}=await conn.getMultipleAccountsInfoAndContext(
    [program,pda(program,'config'),mint,activityPda(program,mint)],'finalized');
  const conf=verifiedProgram(pi,ci,program,'index'),activity=verifiedActivity(ai,program);
  if(!activity)return reject('No finalized sale history is available for this vault.',503);
  const vault=ata(pda(program,'vault'),mint,verifiedMint(mi).token);
  const proof={cluster,program:p(program),mint:mintAddress,start:conf.initializationSlot,slot:context.slot,count:activity.salesCount};
  await scanVaultSales(conn,program,vault,mint,proof,signal,deps);
  return {...proof,start:String(proof.start),count:String(proof.count)};
}

// Both paths reconcile unique sale IDs to the finalized lifetime count. Only
// the off-request backfill may search beyond the interactive RPC budget.
async function scanVaultSales(conn:Connection,program:PublicKey,vault:PublicKey,mint:PublicKey,proof:SaleCheckpoint,
  signal:AbortSignal,mode:{buyer:string}|{record:typeof recordFinalizedSale,lookup:typeof indexedSeller}){
  const {start,slot:context,count:expectedCount}=proof;
  const unverifiable=()=>reject('Finalized seller history could not be verified. No purchase was offered.',503);
  const limit='buyer' in mode?16:100,pages='buyer' in mode?4:Infinity;
  if(!Number.isSafeInteger(context)||start<=0n||start>BigInt(context)||expectedCount<1n||
    ('buyer' in mode&&expectedCount>BigInt(limit*pages*2)))return unverifiable();
  try{
    const seen=new Set<string>(),saleIds=new Map<string,string>();
    let before:string|undefined,last=Infinity;
    for(let page=0;page<pages;page++){
      if(signal.aborted)return unverifiable();
      const rows=await conn.getSignaturesForAddress(vault,{limit,before,minContextSlot:context},'finalized');
      if(rows.length>limit)return unverifiable();
      for(const row of rows){
        if(!Number.isSafeInteger(row.slot)||row.slot<0||row.slot>last||seen.has(row.signature)||decode58(row.signature).length!==64)return unverifiable();
        last=row.slot;seen.add(row.signature);
      }
      const relevant=rows.filter(r=>r.slot<=context&&BigInt(r.slot)>=start&&!r.err);
      for(let offset=0;offset<relevant.length;offset+=8){
        if(signal.aborted)return unverifiable();
        const pending:Parameters<typeof recordFinalizedSale>[2][]=[];
        const batch=relevant.slice(offset,offset+8);
        const txs=await conn.getParsedTransactions(batch.map(r=>r.signature),{commitment:'finalized',maxSupportedTransactionVersion:0});
        if(txs.length!==batch.length)return unverifiable();
        for(const [j,tx] of txs.entries()){
          const ref=batch[j];
          if(!tx?.meta||tx.meta.err||tx.slot!==ref.slot||tx.transaction.signatures[0]!==ref.signature)return unverifiable();
          for(const [index,ix] of tx.transaction.message.instructions.entries()){
            if(!ix.programId.equals(program)||!('accounts' in ix))continue;
            const data=decode58(ix.data);
            if(!data.subarray(0,8).equals(discriminator('global:sell')))continue;
            if(data.length!==80||ix.accounts.length!==14)return unverifiable();
            if(!ix.accounts[6].equals(vault))continue;
            const authority=pda(program,'vault');
            if(!ix.accounts[2].equals(authority)||!tokenProgram(ix.accounts[7])||!ata(authority,mint,ix.accounts[7]).equals(vault)||
              !signedSale(program,ix.accounts,data,tx.transaction.message.instructions[index-1]))return unverifiable();
            const hits=tx.meta.innerInstructions?.find(r=>r.index===index)?.instructions.flatMap(inner=>{
              if(!('data' in inner)||!inner.programId.equals(program))return [];
              try{return [eventFrom(decode58(inner.data))];}catch{return [];}
            })??[];
            const r=hits[0];
            if(hits.length!==1||!ix.accounts[11].equals(activityPda(program,mint))||!ix.accounts[5].equals(mint)||r.mint!==p(mint)||r.wallet!==p(ix.accounts[3])||
                r.source!==p(ix.accounts[4])||r.slot!==String(tx.slot)||r.amount!==String(data.readBigUInt64LE(8))||
                r.evidenceHash!==data.subarray(16,48).toString('hex'))return unverifiable();
            const observation={...r,signature:ref.signature},identity=hash(observation);
            if(saleIds.has(r.saleId)){
              if('record' in mode&&saleIds.get(r.saleId)!==identity)
                await mode.record(proof.cluster,proof.program,{...observation,conflict:true},signal);
              return unverifiable();
            }
            if(BigInt(saleIds.size)>=expectedCount)return unverifiable();
            saleIds.set(r.saleId,identity);
            if('buyer' in mode){
              if(r.wallet===mode.buyer)return reject('This wallet previously sold into this mint. Buy-back is not offered.');
            }else pending.push(observation);
          }
        }
        // A refresh need only scan the missing prefix. Recheck the index
        // against the full on-chain count after each batch containing a sale.
        if(signal.aborted)return unverifiable();
        if('record' in mode&&pending.length){
          for(const row of pending)if(!await mode.record(proof.cluster,proof.program,row,signal))return unverifiable();
          if(await mode.lookup(proof,pending[0].wallet,signal)==='prior')return;
        }
      }
      // The PDA counts each successful sale for this mint, including grouped events.
      // Archival claims or a short page alone do not prove the absence of a seller.
      if(BigInt(saleIds.size)===expectedCount)return 'buyer' in mode?undefined:unverifiable();
      if(rows.length<limit||BigInt(rows.at(-1)!.slot)<start)return unverifiable();
      before=rows.at(-1)!.signature;
    }
  }catch(e){if(e instanceof ReviewError)throw e;return unverifiable();}
  return unverifiable();
}
export async function confirmedReceipts(signature:string,cluster:Cluster='devnet',signal?:AbortSignal){
  if(!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)||decode58(signature).length!==64)return reject('Invalid Solana transaction signature.',400);
  const {program,conn}=await configured(cluster,false,signal);
  const tx=await conn.getParsedTransaction(signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
  if(!tx)return null;
  return decodeConfirmedReceipts(tx,program,signature,cluster);
}
export function decodeConfirmedReceipts(tx:ParsedTransactionWithMeta,program:PublicKey,signature:string,cluster:Cluster){
  if(tx.transaction.signatures[0]!==signature)return reject('Finalized signature does not match the requested record.');
  if(!tx.meta||tx.meta.err)return reject('The finalized transaction failed.');
  const outer=tx.transaction.message.instructions;
  if(outer.length!==2&&(outer.length!==4||tx.version!==0))return reject('Not a finalized Last Bid sale packet.');
  const meta=tx.meta;
  const packetFee=uintLamports(meta.fee,'Finalized network fee is unavailable.');
  const fees=allocatePacketFee(packetFee,outer.length/2);
  const receipts=fees.map((fee,index)=>{
  const offset=index*2,ix=outer[offset+1];
  if(!('data' in ix)||!ix.programId.equals(program)||ix.accounts.length!==14||!ix.accounts[11].equals(activityPda(program,ix.accounts[5])))return reject('Not a finalized Last Bid sale.');
  const authority=pda(program,'vault');
  if(!tokenProgram(ix.accounts[7])||!ix.accounts[2].equals(authority)||!ix.accounts[6].equals(ata(authority,ix.accounts[5],ix.accounts[7])))
    return reject('Finalized sale does not match the canonical vault.');
  const data=decode58(ix.data);
  if(data.length!==80||!data.subarray(0,8).equals(discriminator('global:sell')))return reject('Not a finalized Last Bid sale.');
  if(!signedSale(program,ix.accounts,data,outer[offset]))
    return reject('Finalized evidence does not match the reviewed sale.');
  const group=meta.innerInstructions?.find(i=>i.index===offset+1);
  const hits=group?.instructions.flatMap(i=>{
    if(!('data' in i)||!i.programId.equals(program))return [];
    try{return [eventFrom(decode58(i.data))];}catch{return [];}
  })??[];
  if(hits.length!==1)return reject('No unique finalized Last Bid event.');
  const r=hits[0];
  if(r.wallet!==p(ix.accounts[3])||r.source!==p(ix.accounts[4])||r.mint!==p(ix.accounts[5])||
    r.amount!==String(data.readBigUInt64LE(8))||r.evidenceHash!==data.subarray(16,48).toString('hex')||
    r.priceLamports!==String(data.readBigUInt64LE(56))||BigInt(r.feeLamports)>data.readBigUInt64LE(64)||
    r.slot!==String(tx.slot)||p(tx.transaction.message.accountKeys[0].pubkey)!==r.wallet||
    BigInt(r.rentRefundLamports)+BigInt(r.priceLamports)-BigInt(r.feeLamports)!==BigInt(r.netBeforeNetworkFeeLamports))return reject('Finalized event does not match the reviewed sale.');
  return {...r,signature,cluster,networkFeeLamports:String(fee),netLamports:String(BigInt(r.netBeforeNetworkFeeLamports)-fee),
    ...(outer.length>2?{transactionNetworkFeeLamports:String(packetFee)}:{})};
  });
  if(new Set(receipts.map(r=>r.source)).size!==receipts.length)return reject('Duplicate source in finalized sale packet.');
  if(new Set(receipts.map(r=>r.saleId)).size!==receipts.length)return reject('Duplicate event ID in finalized sale packet.');
  return receipts;
}
export async function confirmedReceipt(signature:string,cluster:Cluster='devnet',source?:string){
  const receipts=await confirmedReceipts(signature,cluster);
  if(!receipts)return null;
  return oneReceipt(receipts,source);
}
function oneReceipt<T extends {source:string}>(receipts:T[],source?:string):T{
  const result=source?receipts.find(r=>r.source===source):receipts.length===1?receipts[0]:undefined;
  if(!result)return reject(source?'The source has no finalized sale in this transaction.':'Specify a source account for this grouped sale.',400);
  return result;
}
export function decodeConfirmedReceipt(tx:ParsedTransactionWithMeta,program:PublicKey,signature:string,cluster:Cluster,source?:string){
  return oneReceipt(decodeConfirmedReceipts(tx,program,signature,cluster),source);
}
