import {AddressLookupTableAccount, AddressLookupTableProgram, Connection, PublicKey, Transaction, TransactionMessage, VersionedMessage, VersionedTransaction, Ed25519Program, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, clusterApiUrl} from '@solana/web3.js';
import {Buffer} from 'buffer';
import type {TransactionInstruction} from '@solana/web3.js';
import {allocatePacketFee,verifiedStaticTable} from '../lib/static-lookup.ts';
import {APPROVAL_DOMAIN,CONFIG_PAUSED_OFFSET,CONFIG_SIZE,CONFIG_VERSION_OFFSET} from '../../src/chain-layout.ts';
import {stable} from '../../src/canonical-json.ts';
import {isUInt,net} from './model.ts';
import type {Cluster,Draft,Offer,ResaleOffer,Row,SalePacket,VaultRow} from './model.ts';
import {isBurnRecord} from './journey.ts';

export type Wallet={publicKey?:{toString():string}|null;connect(opts?:unknown):Promise<{publicKey?:{toString():string}}|void>;disconnect?():Promise<void>;signTransaction(tx:Transaction):Promise<Transaction>;signAllTransactions?(txs:Transaction[]):Promise<Transaction[]>;supportsV0?:boolean;signVersionedTransaction?(tx:VersionedTransaction):Promise<VersionedTransaction>;on?(event:string,callback:()=>void):void;off?(event:string,callback:()=>void):void};
const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ASSOCIATED=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const DOMAIN=Buffer.from(APPROVAL_DOMAIN);
const NETWORK:Record<Cluster,string>={devnet:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG','mainnet-beta':'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'};
const bytes=(s:string)=>Buffer.from(s);
const eq=(a:Uint8Array,b:Uint8Array)=>Buffer.from(a).equals(Buffer.from(b));
const requireSafe=(ok:unknown,message='The transaction could not be verified. No signature requested.'):asserts ok=>{if(!ok)throw Error(message);};
// Explicit annotation preserves TypeScript narrowing in this client guard.
const ensure:typeof requireSafe=requireSafe;
export const pinnedProgram=(cluster:Cluster)=>cluster==='devnet'?process.env.NEXT_PUBLIC_LAST_BID_DEVNET_PROGRAM_ID:process.env.NEXT_PUBLIC_LAST_BID_MAINNET_PROGRAM_ID;
// The public mainnet RPC refuses browser origins, so mainnet calls go through this app's allowlisted proxy.
const endpoint=(cluster:Cluster)=>cluster==='mainnet-beta'&&typeof location!=='undefined'?new URL('/api/rpc',location.origin).href:clusterApiUrl(cluster);
export const connectChain=(cluster:Cluster,fetch?:typeof globalThis.fetch)=>new Connection(endpoint(cluster),{commitment:'confirmed',disableRetryOnRateLimit:true,fetch});
export async function sendReviewed(rpc:Pick<Connection,'sendRawTransaction'>,encoded:Uint8Array,signature:string){
  const sent=await rpc.sendRawTransaction(encoded,{skipPreflight:false,preflightCommitment:'confirmed'});
  if(sent!==signature)throw Error('RPC returned an unexpected signature.');
}
export function validAddress(s:string) {try{return new PublicKey(s).toBase58()===s;}catch{return false;}}
function programAddress(program:PublicKey, name:string){return PublicKey.findProgramAddressSync([bytes(name)],program)[0];}
const activityAddress=(program:PublicKey,mint:PublicKey)=>PublicKey.findProgramAddressSync([bytes('activity'),mint.toBuffer()],program)[0];

export async function inspect(draft:Draft, row:Row, wallet:string, expectedProgram:string|undefined=pinnedProgram('devnet')) {
  ensure(expectedProgram,'Devnet sales are not configured in this build.');
  ensure(draft.cluster==='devnet'&&draft.programId===expectedProgram&&draft.wallet===wallet&&draft.transactions.length===1);
  return inspectOffer(draft.transactions[0],row,wallet,expectedProgram);
}
async function inspectOffer(offered:Offer,row:Row,wallet:string,expectedProgram:string) {
  ensure(offered.mint===row.mint&&offered.source===row.address&&offered.amount===row.amount);
  ensure(isUInt(offered.amount)&&BigInt(offered.amount)>0n);
  ensure(Number.isSafeInteger(offered.lastValidBlockHeight)&&offered.lastValidBlockHeight>0);
  ensure(offered.base64.length<=1644);
  const tx=Transaction.from(Buffer.from(offered.base64,'base64'));
  const seller=new PublicKey(wallet);
  ensure(tx.feePayer?.equals(seller)&&tx.signatures.length===1&&tx.signatures[0].publicKey.equals(seller)&&tx.signatures[0].signature===null);
  ensure(tx.recentBlockhash===offered.blockhash&&tx.instructions.length===2);
  const pair=await inspectPair(tx.instructions[0],tx.instructions[1],offered,row,expectedProgram,wallet);
  return {tx,...pair};
}
async function inspectPair(signature:TransactionInstruction,sale:TransactionInstruction,offered:Offer,row:Row,expectedProgram:string,wallet:string) {
  ensure(offered.mint===row.mint&&offered.source===row.address&&offered.amount===row.amount&&isUInt(offered.amount)&&BigInt(offered.amount)>0n);
  const seller=new PublicKey(wallet),mint=new PublicKey(row.mint),source=new PublicKey(row.address),program=new PublicKey(expectedProgram);
  ensure(signature.programId.equals(Ed25519Program.programId)&&signature.keys.length===0&&sale.programId.equals(program));
  ensure(sale.keys.length===14&&sale.data.length===80);
  const disc=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('global:sell'));
  ensure(eq(sale.data.subarray(0,8),new Uint8Array(disc).subarray(0,8)));
  ensure(sale.data.readBigUInt64LE(8).toString()===row.amount);
  const evidenceHash=sale.data.subarray(16,48).toString('hex');
  ensure(/^[0-9a-f]{64}$/.test(evidenceHash)&&!/^0{64}$/.test(evidenceHash));
  ensure(offered.evidenceHash===evidenceHash);
  // Live preparation refreshes the provider evidence. The new hash is the exact hash reviewed and signed.
  const expiry=sale.data.readBigInt64LE(48);
  const current=BigInt(Math.floor(Date.now()/1000));
  ensure(expiry>=current&&expiry<=current+660n,'The reviewed evidence has expired or has an invalid expiry.');
  ensure(sale.data.readBigUInt64LE(56).toString()===offered.summary.priceLamports);
  ensure(sale.data.readBigUInt64LE(64).toString()===offered.summary.feeLamports);
  ensure(net(offered.summary)>=0n,'The quoted economic terms are negative after the network fee.');
  const vault=programAddress(program,'vault');
  const tokenProgram=sale.keys[7].pubkey;
  ensure([TOKEN,TOKEN22].includes(tokenProgram.toBase58()));
  const vaultAta=PublicKey.findProgramAddressSync([vault.toBuffer(),tokenProgram.toBuffer(),mint.toBuffer()],ASSOCIATED)[0];
  const addresses=[programAddress(program,'config'), programAddress(program,'treasury'),vault,seller,source,mint,vaultAta,tokenProgram,ASSOCIATED,SystemProgram.programId,SYSVAR_INSTRUCTIONS_PUBKEY,activityAddress(program,mint),programAddress(program,'__event_authority'),program];
  ensure(sale.keys.every((k,idx)=>k.pubkey.equals(addresses[idx])&&k.isSigner===(idx===3)&&k.isWritable===[0,1,3,4,6,11].includes(idx)));
  const attestation=Buffer.concat([DOMAIN,program.toBuffer(),seller.toBuffer(),source.toBuffer(),mint.toBuffer(),sale.data.subarray(8)]);
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',Uint8Array.from(attestation)));
  const d=signature.data;
  ensure(d.length===112+digest.length&&d[0]===1&&d[1]===0);
  const offsets=[48,65535,16,65535,112,digest.length,65535];
  ensure(offsets.every((expected,i)=>d.readUInt16LE(2+2*i)===expected));
  ensure(eq(d.subarray(112),digest));
  const configVersion=sale.data.readBigUInt64LE(72);
  ensure(offered.configVersion===configVersion.toString());
  return {sale,evidenceHash,offered,configVersion,expiresAt:Number(expiry)*1000};
}
type NativeTerms=Pick<Offer,'mint'|'source'|'amount'|'summary'|'configVersion'|'evidenceHash'>;
export async function nativeApprovalChanges(before:NativeTerms[],after:NativeTerms[],read:typeof fetch=fetch){
  if(before.length!==after.length)return ['The number of sales changed from '+before.length+' to '+after.length+'.'];
  async function evidence(offer:NativeTerms){
    const r=await read('/api/evidence/'+offer.evidenceHash,{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!r.ok)return null;
    const data:Record<string,unknown>=await r.json();
    if(data?.schema!=='last-bid-evidence/1'||data.stage!=='approved-unsigned'||data.source!==offer.source||
      data.mint!==offer.mint||data.amount!==offer.amount||data.configVersion!==offer.configVersion||
      await exitEvidenceHash(data)!==offer.evidenceHash)return null;
    return data;
  }
  const changes=await Promise.all(after.map(async(next,i)=>{
    const old=before[i],label='Sale '+(i+1)+' · ',notes:string[]=[];
    if(old.source!==next.source||old.mint!==next.mint||old.amount!==next.amount)notes.push(label+'The token account or balance changed.');
    if(old.configVersion!==next.configVersion)notes.push(label+'Program configuration changed from version '+old.configVersion+' to '+next.configVersion+'.');
    if(stable(old.summary)!==stable(next.summary))notes.push(label+'The amounts changed.');
    if(old.evidenceHash!==next.evidenceHash){
      const [a,b]=await Promise.all([evidence(old),evidence(next)]).catch(()=>[null,null]);
      if(!a||!b)notes.push(label+'The new evidence could not be verified against the previous evidence.');
      else{
        const fields=[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>
          !['approvalId','expiresAt','reviewedAt'].includes(k)&&(!Object.hasOwn(a,k)||!Object.hasOwn(b,k)||stable(a[k])!==stable(b[k])));
        if(fields.length)notes.push(label+'Evidence changed for '+fields.join(', ')+'.');
      }
    }
    return notes;
  }));
  return changes.flat();
}
export function saleDraftCurrent(draft:Draft,rpc:Pick<Connection,'isBlockhashValid'|'getFeeForMessage'>){
  const first=draft.transactions[0],packet=draft.packet;
  const tx=VersionedTransaction.deserialize(Buffer.from((packet??first).base64,'base64'));
  return reviewCurrent(rpc,tx.message,packet?.networkFeeLamports??first.summary.networkFeeLamports);
}
export async function refreshSaleDraft(draft:Draft,rpc:Pick<Connection,'getLatestBlockhash'|'getFeeForMessage'>):Promise<Draft>{
  const latest=await rpc.getLatestBlockhash('confirmed');
  const packet=draft.packet;
  const items=packet?.items??draft.transactions;
  const tx=VersionedTransaction.deserialize(Buffer.from((packet??items[0]).base64,'base64'));
  ensure(tx.signatures.length===1&&tx.signatures[0].every(byte=>byte===0));
  tx.message.recentBlockhash=latest.blockhash;
  const {value}=await rpc.getFeeForMessage(tx.message,'confirmed');
  ensure(value!==null&&Number.isSafeInteger(value)&&value>=0);
  const fees=allocatePacketFee(BigInt(value),items.length);
  const updated=items.map((item,i)=>({...item,summary:{...item.summary,networkFeeLamports:String(fees[i])}}));
  const wire={...latest,base64:Buffer.from(tx.serialize()).toString('base64')};
  return packet?{...draft,packet:{...packet,...wire,items:updated,networkFeeLamports:String(value)}}:
    {...draft,transactions:[{...updated[0],...wire}]};
}
type Pair=Awaited<ReturnType<typeof inspectPair>>;
type NetworkOffer={blockhash:string;lastValidBlockHeight:number;summary:{networkFeeLamports:string}};
export type ReviewedSale={expiresAt:number}&({kind:'legacy';tx:Transaction;terms:NetworkOffer;pairs:Pair[];included:Row[];remaining:Row[]}|{kind:'v0';tx:VersionedTransaction;terms:NetworkOffer;pairs:Pair[];included:Row[];remaining:Row[]});
export async function inspectSaleDraft(draft:Draft,rows:Row[],wallet:string,cluster:Cluster,rpc:Connection,allowV0:boolean,expectedProgram=pinnedProgram(cluster)):Promise<ReviewedSale>{
  ensure(expectedProgram,'Sales for this network are not configured in this build.');
  ensure(draft?.cluster===cluster&&draft.programId===expectedProgram&&draft.wallet===wallet&&Array.isArray(draft.transactions));
  ensure(rows.length>=1&&rows.length<=4&&rows.every(r=>r.status==='eligible')&&new Set(rows.map(r=>r.address)).size===rows.length);
  const count=draft.packet?.items?.length??draft.transactions.length;
  ensure(count>=1&&count<=rows.length&&Array.isArray(draft.remaining??[]));
  const included=rows.slice(0,count),remaining=rows.slice(count),suffix=draft.remaining??[];
  ensure(suffix.length===remaining.length&&suffix.every((entry,i)=>entry?.source===remaining[i].address&&entry.mint===remaining[i].mint),'The returned remainder differs from your selection.');
  if(!draft.packet){
    ensure(draft.transactions.length===1,'Only one freshly reviewed transaction may be signed.');
    const leg=await inspectOffer(draft.transactions[0],included[0],wallet,expectedProgram);
    return {kind:'legacy',expiresAt:leg.expiresAt,tx:leg.tx,terms:leg.offered,pairs:[leg],included,remaining};
  }
  ensure(allowV0&&draft.transactions.length===0&&Array.isArray(draft.packet.items)&&count>=2,'The wallet does not advertise support for this grouped review.');
  const packet=draft.packet;
  const {tx,pairs}=await inspectPacket(packet,included,wallet,expectedProgram,rpc,cluster);
  return {kind:'v0',expiresAt:Math.min(...pairs.map(p=>p.expiresAt)),tx,pairs,terms:{blockhash:packet.blockhash,lastValidBlockHeight:packet.lastValidBlockHeight,summary:{networkFeeLamports:packet.networkFeeLamports}},included,remaining};
}
async function inspectPacket(packet:SalePacket,rows:Row[],wallet:string,expectedProgram:string,rpc:Connection,cluster:Cluster){
  ensure(validAddress(packet.lookupTable)&&isUInt(packet.networkFeeLamports)&&Number.isSafeInteger(packet.lastValidBlockHeight)&&packet.lastValidBlockHeight>0&&typeof packet.base64==='string'&&packet.base64.length<=1644);
  ensure(await rpc.getGenesisHash()===NETWORK[cluster],'Cannot independently verify the selected Solana network.');
  const wire=Buffer.from(packet.base64,'base64');
  ensure(wire.length<=1232);
  const tx=VersionedTransaction.deserialize(wire),msg=tx.message;
  const seller=new PublicKey(wallet),program=new PublicKey(expectedProgram),lookup=new PublicKey(packet.lookupTable);
  ensure(msg.version===0&&tx.signatures.length===1&&tx.signatures[0].length===64&&tx.signatures[0].every(b=>b===0)&&msg.header.numRequiredSignatures===1&&
    msg.staticAccountKeys[0]?.equals(seller)&&msg.recentBlockhash===packet.blockhash&&msg.addressTableLookups.length===1&&msg.addressTableLookups[0].accountKey.equals(lookup));
  const observed=await rpc.getAccountInfoAndContext(lookup,'finalized'),account=observed.value;
  ensure(account!==null&&account.owner.equals(AddressLookupTableProgram.programId),'The address lookup table could not be verified.');
  const state=AddressLookupTableAccount.deserialize(account.data);
  const table=new AddressLookupTableAccount({key:lookup,state});
  ensure(verifiedStaticTable(table,program,observed.context.slot),'The address lookup table does not match the reviewed frozen list.');

  const plain=TransactionMessage.decompile(msg,{addressLookupTableAccounts:[table]});
  ensure(plain.instructions.length===rows.length*2);
  const pairs=await Promise.all(rows.map((row,i)=>inspectPair(plain.instructions[2*i],plain.instructions[2*i+1],packet.items[i],row,expectedProgram,wallet)));
  ensure(pairs.every(p=>p.configVersion===pairs[0].configVersion)&&new Set(pairs.map(p=>p.evidenceHash)).size===pairs.length);
  const fees=allocatePacketFee(BigInt(packet.networkFeeLamports),pairs.length);
  ensure(pairs.every((p,i)=>p.offered.summary.networkFeeLamports===String(fees[i])),'The displayed network fee allocations do not match this transaction.');
  ensure(eq(msg.serialize(),plain.compileToV0Message([table]).serialize()),'The v0 account list or instruction encoding is not canonical.');
  return {tx,pairs};
}
export async function reviewCurrent(rpc:Pick<Connection,'isBlockhashValid'|'getFeeForMessage'>,message:VersionedMessage,fee:string){
  if(!(await rpc.isBlockhashValid(message.recentBlockhash,{commitment:'confirmed'})).value)return false;
  const {value}=await rpc.getFeeForMessage(message,'confirmed');
  ensure(value!==null&&isUInt(String(value)),'The network fee is unavailable.');
  return String(value)===fee;
}
export async function verifyNetwork(connection:Connection, tx:Transaction|VersionedTransaction, offered:NetworkOffer,cluster:Cluster='devnet') {
  ensure(await connection.getGenesisHash()===NETWORK[cluster],'Cannot independently verify the selected Solana network.');
  const [valid,fee]=await Promise.all([connection.isBlockhashValid(offered.blockhash,{commitment:'confirmed'}),connection.getFeeForMessage(tx instanceof VersionedTransaction?tx.message:tx.compileMessage(),'confirmed')]);
  ensure(valid.value,'The transaction expired. Review it again.');
  ensure(fee.value!==null&&String(fee.value)===offered.summary.networkFeeLamports,'The network fee differs from your review.');
}
export async function simulate(connection:Connection,tx:Transaction|VersionedTransaction){
  const unsigned=tx instanceof VersionedTransaction?tx:VersionedTransaction.deserialize(tx.serialize({requireAllSignatures:false,verifySignatures:false}));
  const simulated=await connection.simulateTransaction(unsigned,{sigVerify:false,commitment:'confirmed'});
  ensure(simulated.value.err===null,'The reviewed transaction did not pass simulation. No transaction was sent.');
}
export async function preflight(connection:Connection, tx:Transaction, offered:Offer,configVersion?:bigint) {
  await preflightPair(connection,tx.instructions[1],offered,configVersion);
  await simulate(connection,tx);
}
export async function preflightSale(connection:Connection, reviewed:ReviewedSale){
  await Promise.all(reviewed.pairs.map((pair,i)=>preflightPair(connection,pair.sale,pair.offered,i===0?pair.configVersion:undefined)));
  await simulate(connection,reviewed.tx);
}
async function preflightPair(connection:Connection,sale:TransactionInstruction,offered:Offer,configVersion?:bigint) {
  const keys=sale.keys;
  const account=await connection.getAccountInfo(keys[4].pubkey,'confirmed');
  ensure(account!==null&&account.owner.equals(keys[7].pubkey)&&account.data.length>=165,'The selected token account changed.');
  const d=account.data;
  ensure(d.subarray(0,32).equals(keys[5].pubkey.toBuffer())&&d.subarray(32,64).equals(keys[3].pubkey.toBuffer())&&
    d.readBigUInt64LE(64).toString()===offered.amount&&d[108]===1&&String(account.lamports)===offered.summary.rentRefundLamports,
    'The balance, account owner or rent no longer matches the review.');
  if(configVersion!==undefined){
    const cfg=await connection.getAccountInfo(sale.keys[0].pubkey,'confirmed');
    ensure(cfg!==null&&cfg.owner.equals(sale.programId)&&cfg.data.length===CONFIG_SIZE&&cfg.data[CONFIG_PAUSED_OFFSET]===0&&cfg.data.readBigUInt64LE(CONFIG_VERSION_OFFSET)===configVersion,
      'The program terms changed. Review the remaining sales again.');
  }
}
export async function inspectResale(offer:ResaleOffer,row:VaultRow,wallet:string,cluster:Cluster,pinned=pinnedProgram(cluster)){
  ensure(pinned,'Vault purchases are not configured for this network.');
  ensure(offer?.cluster===cluster&&offer.wallet===wallet&&offer.programId===pinned&&offer.mint===row.mint&&offer.source===row.address&&offer.amount===row.amount);
  ensure([offer.amount,offer.summary.priceLamports,offer.summary.buyerAtaRentLamports,offer.summary.networkFeeLamports].every(isUInt)&&
    BigInt(offer.amount)>0n&&BigInt(offer.summary.priceLamports)>0n&&Number.isSafeInteger(offer.lastValidBlockHeight)&&offer.lastValidBlockHeight>0&&offer.base64.length<=1644);
  const tx=Transaction.from(Buffer.from(offer.base64,'base64'));
  const buyer=new PublicKey(wallet),program=new PublicKey(pinned),mint=new PublicKey(row.mint);
  ensure(tx.feePayer?.equals(buyer)&&tx.signatures.length===1&&tx.signatures[0].publicKey.equals(buyer)&&tx.signatures[0].signature===null&&tx.recentBlockhash===offer.blockhash);
  ensure(tx.instructions.length===1||tx.instructions.length===2);
  const ix=tx.instructions.at(-1)!;
  const disc=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('global:resale'));
  ensure(ix.programId.equals(program)&&ix.data.length===24&&eq(ix.data.subarray(0,8),new Uint8Array(disc).subarray(0,8))&&
    ix.data.readBigUInt64LE(8).toString()===offer.summary.priceLamports&&ix.data.readBigUInt64LE(16).toString()===offer.amount&&ix.keys.length===10);
  const vaultAuth=programAddress(program,'vault'),token=ix.keys[7].pubkey;
  ensure([TOKEN,TOKEN22].includes(token.toBase58())&&(!row.tokenProgram||token.toBase58()===row.tokenProgram));
  const associated=(holder:PublicKey)=>PublicKey.findProgramAddressSync([holder.toBuffer(),token.toBuffer(),mint.toBuffer()],ASSOCIATED)[0];
  const vault=associated(vaultAuth), buyerAta=associated(buyer);
  ensure(vault.toBase58()===offer.source);
  const keys=[programAddress(program,'config'),programAddress(program,'treasury'),vaultAuth,buyer,mint,vault,buyerAta,token,SystemProgram.programId,activityAddress(program,mint)];
  ensure(ix.keys.every((m,i)=>m.pubkey.equals(keys[i])&&m.isWritable===[1,3,5,6].includes(i)&&m.isSigner===(i===3)));
  if(tx.instructions.length===2){
    const setup=tx.instructions[0], ataKeys=[buyer,buyerAta,buyer,mint,SystemProgram.programId,token];
    ensure(setup.programId.equals(ASSOCIATED)&&setup.data.length===1&&setup.data[0]===1&&setup.keys.length===ataKeys.length&&
      setup.keys.every((meta,i)=>meta.pubkey.equals(ataKeys[i])&&meta.isSigner===[0,2].includes(i)&&meta.isWritable===[0,1,2].includes(i))&&BigInt(offer.summary.buyerAtaRentLamports)>0n);
  }else ensure(offer.summary.buyerAtaRentLamports==='0');
  return tx;
}
export async function preflightResale(connection:Connection,tx:Transaction,offer:ResaleOffer) {
  const ix=tx.instructions.at(-1)!;
  const src=await connection.getAccountInfo(ix.keys[5].pubkey,'confirmed');
  ensure(src!==null&&src.owner.equals(ix.keys[7].pubkey)&&src.data.length>=165&&
    src.data.readBigUInt64LE(64).toString()===offer.amount,'The vault balance changed. Review the purchase again.');
  if(tx.instructions.length===2){
    const rent=await connection.getMinimumBalanceForRentExemption(ix.keys[7].pubkey.toBase58()===TOKEN22?170:165,'confirmed');
    ensure(String(rent)===offer.summary.buyerAtaRentLamports,'New token-account rent differs from the reviewed quote.');
  }
  await simulate(connection,tx);
}
export function signatureId(bytes:Uint8Array) {
  ensure(bytes.length===64,'Wallet signature has the wrong length.');
  const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n=0n,zero=0,encoded='';
  while(zero<bytes.length&&bytes[zero]===0)zero++;
  ensure(zero<bytes.length,'Wallet returned a zero signature.');
  for(const byte of bytes)n=(n<<8n)+BigInt(byte);
  while(n){encoded=alphabet[Number(n%58n)]+encoded;n/=58n;}
  return '1'.repeat(zero)+encoded;
}
const MEMO='MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const COMPUTE_BUDGET='ComputeBudget111111111111111111111111111111';
const LIGHTHOUSE='L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95';
const PROGRAM_NAMES:Record<string,string>={[COMPUTE_BUDGET]:'ComputeBudget',[LIGHTHOUSE]:'Lighthouse',[MEMO]:'Memo',[TOKEN]:'Token',[TOKEN22]:'Token-2022','11111111111111111111111111111111':'System'};
const programName=(id:string)=>PROGRAM_NAMES[id]?PROGRAM_NAMES[id]+' ('+id+')':id;
const programsOf=(m:VersionedMessage)=>m.compiledInstructions.map(ix=>m.staticAccountKeys[ix.programIdIndex]?.toBase58()??'an address-table account');
// Says what a wallet changed so a refusal can be diagnosed without the raw bytes.
export function describeDifference(original:Uint8Array,signedMessage:Uint8Array|VersionedMessage){
  try{
    const a=VersionedMessage.deserialize(original),b=signedMessage instanceof Uint8Array?VersionedMessage.deserialize(signedMessage):signedMessage;
    const notes:string[]=[];
    if(a.version!==b.version)notes.push('message version '+a.version+' became '+b.version);
    if(a.staticAccountKeys[0]?.toBase58()!==b.staticAccountKeys[0]?.toBase58())notes.push('fee payer '+a.staticAccountKeys[0]?.toBase58()+' became '+b.staticAccountKeys[0]?.toBase58());
    if(a.recentBlockhash!==b.recentBlockhash)notes.push('blockhash '+a.recentBlockhash+' became '+b.recentBlockhash);
    if(a.header.numRequiredSignatures!==b.header.numRequiredSignatures)notes.push('signers '+a.header.numRequiredSignatures+' became '+b.header.numRequiredSignatures);
    const left=programsOf(a),right=programsOf(b),pool=[...left];
    const added:string[]=[];
    for(const id of right){const at=pool.indexOf(id);if(at<0)added.push(id);else pool.splice(at,1);}
    if(added.length)notes.push('programs added: '+added.map(programName).join(', '));
    if(pool.length)notes.push('programs removed: '+pool.map(programName).join(', '));
    if(!added.length&&!pool.length&&left.length===right.length){
      const changed=left.map((_,i)=>i).filter(i=>left[i]!==right[i]||!eq(a.compiledInstructions[i].data,b.compiledInstructions[i].data));
      if(changed.length)notes.push('instruction '+changed.map(i=>i+1).join(', ')+' has different program order or data');
      else if(a.staticAccountKeys.map(k=>k.toBase58()).join()!==b.staticAccountKeys.map(k=>k.toBase58()).join())notes.push('account list or order differs');
    }
    if(a.addressTableLookups.length!==b.addressTableLookups.length)notes.push('address table lookups '+a.addressTableLookups.length+' became '+b.addressTableLookups.length);
    return notes.length?notes.join('; '):'message bytes differ in a way not listed here';
  }catch{return 'the returned message could not be read';}
}
const different=(detail:string)=>'The wallet returned a different transaction ('+detail+'). Nothing sent.';
export function checkSigned(original:Uint8Array,signed:Transaction,wallet:string) {
  const message=signed.serializeMessage();
  ensure(eq(original,message)&&signed.signatures.length===1&&signed.signatures[0].publicKey.toBase58()===wallet&&signed.signatures[0].signature!==null,
    different(eq(original,message)?'signer or signature differs':describeDifference(original,message)));
}

async function verifyWalletSignature(signed:VersionedTransaction,payer:PublicKey){
  const sig=signed.signatures[0];
  ensure(sig?.length===64&&sig.some(n=>n!==0),different('signature missing'));
  const key=await crypto.subtle.importKey('raw',Uint8Array.from(payer.toBytes()),{name:'Ed25519'},false,['verify']);
  ensure(await crypto.subtle.verify('Ed25519',key,Uint8Array.from(sig),Uint8Array.from(signed.message.serialize())),'Wallet signature verification failed. Nothing sent.');
}
export async function checkSignedV0(original:Uint8Array,signed:VersionedTransaction,wallet:string){
  const payer=new PublicKey(wallet);
  const message=signed.message.serialize();
  ensure(signed.version===0&&signed.message.header.numRequiredSignatures===1&&signed.message.staticAccountKeys[0]?.equals(payer)&&
    signed.signatures.length===1&&eq(message,original),different(signed.version===0?describeDifference(original,signed.message):'the wallet returned a legacy transaction'));
  await verifyWalletSignature(signed,payer);
}
// The receipt is the one transaction a wallet may adjust: priority-fee (ComputeBudget) and Lighthouse
// instructions may be added around the reviewed close and memo. Anything else is refused.
const MAX_WALLET_PRIORITY_LAMPORTS=1_000_000n;
type Plain={program:string;data:string;keys:string[]};
const plain=(ix:TransactionInstruction):Plain=>({program:ix.programId.toBase58(),data:Buffer.from(ix.data).toString('hex'),keys:ix.keys.map(k=>k.pubkey.toBase58()+(k.isSigner?':s':'')+(k.isWritable?':w':''))});
function checkComputeBudget(ixs:TransactionInstruction[]){
  const seen=new Set<number>();
  let limit=0n,price=0n;
  for(const ix of ixs){
    const kind=ix.data[0];
    ensure(ix.keys.length===0&&!seen.has(kind)&&((kind===2&&ix.data.length===5)||(kind===3&&ix.data.length===9)||(kind===4&&ix.data.length===5)),
      different('unsupported ComputeBudget instruction added'));
    seen.add(kind);
    if(kind===2)limit=BigInt(ix.data.readUInt32LE(1));
    if(kind===3)price=ix.data.readBigUInt64LE(1);
  }
  if(price>0n){
    const units=seen.has(2)?limit:200_000n;
    ensure((price*units+999_999n)/1_000_000n<=MAX_WALLET_PRIORITY_LAMPORTS,different('the wallet added a priority fee above 0.001 SOL'));
  }
}
export async function checkSignedReceipt(original:Uint8Array,signed:VersionedTransaction,wallet:string){
  const payer=new PublicKey(wallet);
  if(signed.version===0&&eq(signed.message.serialize(),original))return checkSignedV0(original,signed,wallet);
  ensure(signed.version===0,different('the wallet returned a legacy transaction'));
  const message=signed.message;
  ensure(message.addressTableLookups.length===0&&message.header.numRequiredSignatures===1&&message.staticAccountKeys[0]?.equals(payer)&&signed.signatures.length===1,
    different(describeDifference(original,message)));
  const reviewed=VersionedMessage.deserialize(original);
  ensure(reviewed.version===0&&reviewed.addressTableLookups.length===0&&reviewed.recentBlockhash===message.recentBlockhash,different(describeDifference(original,message)));
  const mine=TransactionMessage.decompile(reviewed).instructions,theirs=TransactionMessage.decompile(message).instructions;
  const budget=theirs.filter(ix=>ix.programId.toBase58()===COMPUTE_BUDGET),lighthouse=theirs.filter(ix=>ix.programId.toBase58()===LIGHTHOUSE);
  const kept=theirs.filter(ix=>![COMPUTE_BUDGET,LIGHTHOUSE].includes(ix.programId.toBase58()));
  ensure(budget.length+lighthouse.length>0&&lighthouse.length<=8&&kept.length===mine.length&&
    JSON.stringify(kept.map(plain))===JSON.stringify(mine.map(plain)),different(describeDifference(original,message)));
  checkComputeBudget(budget);
  await verifyWalletSignature(signed,payer);
  return {added:[...budget,...lighthouse].map(ix=>programName(ix.programId.toBase58()))};
}export function inspectExitSwap(base64:string,wallet:string){
  ensure(typeof base64==='string'&&base64.length>0&&base64.length<=1644);
  const tx=VersionedTransaction.deserialize(Buffer.from(base64,'base64'));
  ensure(tx.message.header.numRequiredSignatures===1&&tx.message.staticAccountKeys[0]?.equals(new PublicKey(wallet))&&tx.signatures.length===1&&tx.signatures[0].every(n=>n===0),
    'The sale transaction must be paid and signed only by the connected wallet. No signature requested.');
  return tx;
}
export function inspectExitReceipt(base64:string,wallet:string,source:string,evidenceHash:string,swapSignature:string){
  ensure(typeof base64==='string'&&base64.length>0&&base64.length<=1644);
  const tx=VersionedTransaction.deserialize(Buffer.from(base64,'base64'));
  const owner=new PublicKey(wallet),account=new PublicKey(source);
  ensure(tx.version===0&&tx.message.addressTableLookups.length===0&&tx.message.header.numRequiredSignatures===1&&tx.message.staticAccountKeys[0]?.equals(owner)&&
    tx.signatures.length===1&&tx.signatures[0].every(n=>n===0),'The receipt must be a v0 transaction paid and signed only by the connected wallet. No signature requested.');
  const instructions=TransactionMessage.decompile(tx.message).instructions;
  ensure(instructions.length===1||instructions.length===2);
  const memo=instructions.at(-1)!;
  if(instructions.length===2){
    const close=instructions[0];
    ensure([TOKEN,TOKEN22].includes(close.programId.toBase58())&&eq(close.data,Uint8Array.of(9))&&close.keys.length===3&&
      close.keys[0].pubkey.equals(account)&&close.keys[0].isWritable&&!close.keys[0].isSigner&&
      close.keys[1].pubkey.equals(owner)&&close.keys[1].isWritable&&close.keys[2].pubkey.equals(owner)&&close.keys[2].isSigner,
      'The receipt may only close the sold account back to this wallet. No signature requested.');
  }
  const body=instructions.length===1?'last-bid:exit:v2:'+evidenceHash+':'+swapSignature+':'+source:'last-bid:exit:v1:'+evidenceHash+':'+swapSignature;
  ensure(memo.programId.toBase58()===MEMO&&memo.keys.length===1&&memo.keys[0].pubkey.equals(owner)&&memo.keys[0].isSigner&&
    eq(memo.data,bytes(body)),'The receipt memo does not match the reviewed evidence. No signature requested.');
  return tx;
}
export function inspectBurnTransaction(base64:string,wallet:string,source:string,mint:string,amount:string,tokenProgram:string,evidenceHash:string){
  ensure(typeof base64==='string'&&base64.length>0&&base64.length<=1644);
  const tx=VersionedTransaction.deserialize(Buffer.from(base64,'base64'));
  const owner=new PublicKey(wallet),account=new PublicKey(source),mintKey=new PublicKey(mint);
  ensure(tx.version===0&&tx.message.addressTableLookups.length===0&&tx.message.header.numRequiredSignatures===1&&tx.message.staticAccountKeys[0]?.equals(owner)&&
    tx.signatures.length===1&&tx.signatures[0].every(n=>n===0),'The burn transaction must be a v0 transaction paid and signed only by the connected wallet. No signature requested.');
  const instructions=TransactionMessage.decompile(tx.message).instructions;
  ensure(instructions.length===3,'The burn transaction has an unexpected instruction count. No signature requested.');
  ensure(tokenProgram===TOKEN||tokenProgram===TOKEN22,'Unsupported token program. No signature requested.');
  const burnIx=instructions[0],closeIx=instructions[1],memoIx=instructions[2];
  const expectedBurn=Buffer.alloc(9);
  expectedBurn[0]=8;
  expectedBurn.writeBigUInt64LE(BigInt(amount),1);
  ensure(burnIx.programId.toBase58()===tokenProgram&&eq(burnIx.data,expectedBurn)&&burnIx.keys.length===3&&
    burnIx.keys[0].pubkey.equals(account)&&burnIx.keys[0].isWritable&&!burnIx.keys[0].isSigner&&
    burnIx.keys[1].pubkey.equals(mintKey)&&burnIx.keys[1].isWritable&&!burnIx.keys[1].isSigner&&
    burnIx.keys[2].pubkey.equals(owner)&&burnIx.keys[2].isSigner,
    'The burn instruction does not match the reviewed token account and amount. No signature requested.');
  ensure(closeIx.programId.toBase58()===tokenProgram&&eq(closeIx.data,Uint8Array.of(9))&&closeIx.keys.length===3&&
    closeIx.keys[0].pubkey.equals(account)&&closeIx.keys[0].isWritable&&!closeIx.keys[0].isSigner&&
    closeIx.keys[1].pubkey.equals(owner)&&closeIx.keys[1].isWritable&&
    closeIx.keys[2].pubkey.equals(owner)&&closeIx.keys[2].isSigner,
    'The close instruction may only close the burned account back to this wallet. No signature requested.');
  const body='last-bid:burn:v1:'+evidenceHash+':'+source;
  ensure(memoIx.programId.toBase58()===MEMO&&memoIx.keys.length===1&&memoIx.keys[0].pubkey.equals(owner)&&memoIx.keys[0].isSigner&&
    eq(memoIx.data,bytes(body)),'The burn memo does not match the reviewed evidence. No signature requested.');
  return tx;
}
export type BurnIntent={signature:string;wallet:string;source:string;mint:string;amount:string;evidenceHash:string;blockhash:string};
export async function submitBurn(tx:VersionedTransaction,review:{wallet:string;burnFeeLamports:string},sign:(tx:VersionedTransaction)=>Promise<VersionedTransaction>,
  rpc:Pick<Connection,'getFeeForMessage'|'sendRawTransaction'>,beforeSend:(signature:string)=>void){
  const message=tx.message.serialize();
  const current=await rpc.getFeeForMessage(tx.message,'confirmed');
  ensure(current.value!==null&&isUInt(String(current.value))&&String(current.value)===review.burnFeeLamports,
    'The burn network fee changed or is unavailable. Nothing was sent.');
  const signed=await sign(tx);
  await checkSignedReceipt(message,signed,review.wallet);
  const fee=await rpc.getFeeForMessage(signed.message,'confirmed');
  ensure(fee.value!==null&&isUInt(String(fee.value)),'The reviewed burn expired or its network fee is unavailable. Nothing was sent.');
  ensure(BigInt(fee.value)<=BigInt(review.burnFeeLamports),'The network fee exceeded the amount you reviewed. Nothing was sent.');
  const signature=signatureId(signed.signatures[0]),serialized=signed.serialize();
  beforeSend(signature);
  await sendReviewed(rpc,serialized,signature);
  return signature;
}
export async function readBurnReceipt(intent:BurnIntent,rpc:Pick<Connection,'getSignatureStatuses'|'isBlockhashValid'>,fetchReceipt:typeof fetch=fetch){
  const status=async()=>(await rpc.getSignatureStatuses([intent.signature],{searchTransactionHistory:true})).value[0];
  let execution=await status();
  if(!execution&&!(await rpc.isBlockhashValid(intent.blockhash,{commitment:'confirmed'})).value){
    execution=await status();
    if(!execution)return {kind:'expired'} as const;
  }
  if(execution?.confirmationStatus!=='finalized')return {kind:'pending'} as const;
  if(execution.err!==null)return {kind:'failed'} as const;
  const r=await fetchReceipt('/api/receipt?cluster=mainnet-beta&signature='+encodeURIComponent(intent.signature),{cache:'no-store',signal:AbortSignal.timeout(30000)});
  if(r.status===202)return {kind:'pending'} as const;
  if(!r.ok)throw Error('The finalized burn receipt could not be read. Check its status again.');
  const record=await r.json();
  ensure(isBurnRecord(record,intent.signature)&&'cluster' in record&&record.cluster==='mainnet-beta'&&record.wallet===intent.wallet&&record.source===intent.source&&
    record.mint===intent.mint&&record.amount===intent.amount&&record.evidenceHash===intent.evidenceHash&&
    (record.evidence==null||await exitEvidenceHash(record.evidence)===record.evidenceHash),
    'The finalized burn receipt does not match the reviewed transaction.');
  return {kind:'verified',record} as const;
}
export async function exitEvidenceHash(evidence:unknown){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stable(evidence)));
  return Buffer.from(digest).toString('hex');
}
