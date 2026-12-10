import {Connection, PublicKey, Transaction, VersionedTransaction, Ed25519Program, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, clusterApiUrl} from '@solana/web3.js';
import {Buffer} from 'buffer';
import {APPROVAL_DOMAIN,CONFIG_PAUSED_OFFSET,CONFIG_SIZE,CONFIG_VERSION_OFFSET} from '../../src/chain-layout.ts';
import {isUInt,net} from './model.ts';
import type {Cluster,Draft,Offer,ResaleOffer,Row,VaultRow} from './model.ts';

export type Wallet={publicKey?:{toString():string}|null;connect(opts?:unknown):Promise<{publicKey?:{toString():string}}|void>;disconnect?():Promise<void>;signTransaction(tx:Transaction):Promise<Transaction>;signAllTransactions?(txs:Transaction[]):Promise<Transaction[]>;on?(event:string,callback:()=>void):void;off?(event:string,callback:()=>void):void};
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
export const connectChain=(cluster:Cluster)=>new Connection(clusterApiUrl(cluster),'confirmed');
export function validAddress(s:string) {try{return new PublicKey(s).toBase58()===s;}catch{return false;}}
function programAddress(program:PublicKey, name:string){return PublicKey.findProgramAddressSync([bytes(name)],program)[0];}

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
  const seller=new PublicKey(wallet), mint=new PublicKey(row.mint), source=new PublicKey(row.address), program=new PublicKey(expectedProgram);
  ensure(tx.feePayer?.equals(seller)&&tx.signatures.length===1&&tx.signatures[0].publicKey.equals(seller)&&tx.signatures[0].signature===null);
  ensure(tx.recentBlockhash===offered.blockhash&&tx.instructions.length===2);
  const [signature,sale]=tx.instructions;
  ensure(signature.programId.equals(Ed25519Program.programId)&&signature.keys.length===0&&sale.programId.equals(program));
  ensure(sale.keys.length===13&&sale.data.length===80);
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
  const addresses=[programAddress(program,'config'), programAddress(program,'treasury'),vault,seller,source,mint,vaultAta,tokenProgram,ASSOCIATED,SystemProgram.programId,SYSVAR_INSTRUCTIONS_PUBKEY,programAddress(program,'__event_authority'),program];
  ensure(sale.keys.every((k,idx)=>k.pubkey.equals(addresses[idx])&&k.isSigner===(idx===3)&&k.isWritable===[0,1,3,4,6].includes(idx)));
  const attestation=Buffer.concat([DOMAIN,program.toBuffer(),seller.toBuffer(),source.toBuffer(),mint.toBuffer(),sale.data.subarray(8)]);
  const d=signature.data;
  ensure(d.length===112+attestation.length&&d[0]===1&&d[1]===0);
  const offsets=[48,65535,16,65535,112,attestation.length,65535];
  ensure(offsets.every((expected,i)=>d.readUInt16LE(2+2*i)===expected));
  ensure(eq(d.subarray(112),attestation));
  const configVersion=sale.data.readBigUInt64LE(72);
  ensure(offered.configVersion===configVersion.toString());
  return {tx,evidenceHash,offered,configVersion};
}
export async function inspectBatch(draft:Draft,rows:Row[],wallet:string,cluster:Cluster,expectedProgram=pinnedProgram(cluster)){
  ensure(expectedProgram,'Sales for this network are not configured in this build.');
  ensure(draft?.cluster===cluster&&draft.programId===expectedProgram&&draft.wallet===wallet);
  ensure(Array.isArray(draft.transactions)&&rows.length>=1&&rows.length<=4&&draft.transactions.length===rows.length);
  ensure(rows.every(r=>r.status==='eligible')&&new Set(rows.map(r=>r.address)).size===rows.length);
  const packets=await Promise.all(rows.map((row,i)=>inspectOffer(draft.transactions[i],row,wallet,expectedProgram)));
  const first=packets[0].configVersion;
  ensure(packets.every(p=>p.configVersion===first&&p.offered.configVersion===p.configVersion.toString()&&p.tx.recentBlockhash===packets[0].tx.recentBlockhash),
    'The reviewed terms version or blockhash could not be verified.');
  return packets;
}
type NetworkOffer={blockhash:string;lastValidBlockHeight:number;summary:{networkFeeLamports:string}};
export async function verifyNetwork(connection:Connection, tx:Transaction, offered:NetworkOffer,cluster:Cluster='devnet') {
  ensure(await connection.getGenesisHash()===NETWORK[cluster],'Cannot independently verify the selected Solana network.');
  const [valid,fee]=await Promise.all([connection.isBlockhashValid(offered.blockhash,{commitment:'confirmed'}),connection.getFeeForMessage(tx.compileMessage(),'confirmed')]);
  ensure(valid.value,'The transaction expired. Review it again.');
  ensure(fee.value!==null&&String(fee.value)===offered.summary.networkFeeLamports,'The network fee differs from your review.');
}
export async function simulate(connection:Connection,tx:Transaction){
  const unsigned=VersionedTransaction.deserialize(tx.serialize({requireAllSignatures:false,verifySignatures:false}));
  const simulated=await connection.simulateTransaction(unsigned,{sigVerify:false,commitment:'confirmed'});
  ensure(simulated.value.err===null,'The reviewed transaction did not pass simulation. No transaction was sent.');
}
export async function preflight(connection:Connection, tx:Transaction, offered:Offer,configVersion?:bigint) {
  const keys=tx.instructions[1].keys;
  const account=await connection.getAccountInfo(keys[4].pubkey,'confirmed');
  ensure(account!==null&&account.owner.equals(keys[7].pubkey)&&account.data.length>=165,'The selected token account changed.');
  const d=account.data;
  ensure(d.subarray(0,32).equals(keys[5].pubkey.toBuffer())&&d.subarray(32,64).equals(keys[3].pubkey.toBuffer())&&
    d.readBigUInt64LE(64).toString()===offered.amount&&d[108]===1&&String(account.lamports)===offered.summary.rentRefundLamports,
    'The balance, account owner or rent no longer matches the review.');
  if(configVersion!==undefined){
    const sale=tx.instructions[1];
    const cfg=await connection.getAccountInfo(sale.keys[0].pubkey,'confirmed');
    ensure(cfg!==null&&cfg.owner.equals(sale.programId)&&cfg.data.length===CONFIG_SIZE&&cfg.data[CONFIG_PAUSED_OFFSET]===0&&cfg.data.readBigUInt64LE(CONFIG_VERSION_OFFSET)===configVersion,
      'The program terms changed. Review the remaining sales again.');
  }
  await simulate(connection,tx);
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
    ix.data.readBigUInt64LE(8).toString()===offer.summary.priceLamports&&ix.data.readBigUInt64LE(16).toString()===offer.amount&&ix.keys.length===9);
  const vaultAuth=programAddress(program,'vault'),token=ix.keys[7].pubkey;
  ensure([TOKEN,TOKEN22].includes(token.toBase58())&&(!row.tokenProgram||token.toBase58()===row.tokenProgram));
  const associated=(holder:PublicKey)=>PublicKey.findProgramAddressSync([holder.toBuffer(),token.toBuffer(),mint.toBuffer()],ASSOCIATED)[0];
  const vault=associated(vaultAuth), buyerAta=associated(buyer);
  ensure(vault.toBase58()===offer.source);
  const keys=[programAddress(program,'config'),programAddress(program,'treasury'),vaultAuth,buyer,mint,vault,buyerAta,token,SystemProgram.programId];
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
export function checkSigned(original:Uint8Array,signed:Transaction,wallet:string) {
  ensure(eq(original,signed.serializeMessage())&&signed.signatures.length===1&&signed.signatures[0].publicKey.toBase58()===wallet&&signed.signatures[0].signature!==null,'The wallet returned a different transaction. Nothing sent.');
}
