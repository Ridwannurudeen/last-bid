import {createHash} from 'node:crypto';
import {APPROVAL_DOMAIN,VAULT_ACTIVITY_SIZE,CONFIG_INITIALIZATION_SLOT_OFFSET,CONFIG_SIZE,CONFIG_VERSION_OFFSET} from '../../../src/chain-layout.ts';
import {PublicKey,TransactionInstruction,Ed25519Program,SystemProgram,SYSVAR_INSTRUCTIONS_PUBKEY} from '@solana/web3.js';

export const ATA=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const pda=(program:PublicKey,name:string)=>PublicKey.findProgramAddressSync([Buffer.from(name)],program)[0];
export const activityPda=(program:PublicKey,mint:PublicKey)=>PublicKey.findProgramAddressSync([Buffer.from('activity'),mint.toBuffer()],program)[0];
export const ACTIVITY_SIZE=VAULT_ACTIVITY_SIZE;
export function parseActivity(buf:Buffer){
  if(buf.length!==ACTIVITY_SIZE||!buf.subarray(0,8).equals(discriminator('account:VaultActivity')))throw Error('Unexpected vault activity data.');
  const lastSaleAt=buf.readBigInt64LE(8),salesCount=buf.readBigUInt64LE(16);
  if(lastSaleAt<0n||salesCount===0n)throw Error('Invalid vault activity.');
  return {lastSaleAt,salesCount};
}
export const ata=(authority:PublicKey,mint:PublicKey,token:PublicKey)=>PublicKey.findProgramAddressSync([authority.toBuffer(),token.toBuffer(),mint.toBuffer()],ATA)[0];
export const discriminator=(pre:string)=>createHash('sha256').update(pre).digest().subarray(0,8);
export type Sale={program:PublicKey,seller:PublicKey,source:PublicKey,mint:PublicKey,token:PublicKey,amount:bigint,evidenceHash:string,expiry:bigint,price:bigint,feeBound:bigint,configVersion:bigint};
export function payload(s:Sale) {
  if(!/^[a-f0-9]{64}$/.test(s.evidenceHash))throw Error('Invalid evidence hash');
  const b=Buffer.alloc(72);
  b.writeBigUInt64LE(s.amount,0);Buffer.from(s.evidenceHash,'hex').copy(b,8);
  b.writeBigInt64LE(s.expiry,40);b.writeBigUInt64LE(s.price,48);b.writeBigUInt64LE(s.feeBound,56);b.writeBigUInt64LE(s.configVersion,64);
  return b;
}
export function attestation(s:Sale){
  return Buffer.concat([Buffer.from(APPROVAL_DOMAIN),s.program.toBuffer(),s.seller.toBuffer(),s.source.toBuffer(),s.mint.toBuffer(),payload(s)]);
}
export const approvalDigest=(envelope:Uint8Array)=>createHash('sha256').update(envelope).digest();
function saleInstruction(s:Sale){
  const authority=pda(s.program,'vault');
  return new TransactionInstruction({programId:s.program,keys:[meta(pda(s.program,'config'),true),meta(pda(s.program,'treasury'),true),meta(authority),meta(s.seller,true,true),meta(s.source,true),meta(s.mint),meta(ata(authority,s.mint,s.token),true),meta(s.token),meta(ATA),meta(SystemProgram.programId),meta(SYSVAR_INSTRUCTIONS_PUBKEY),meta(activityPda(s.program,s.mint),true),meta(pda(s.program,'__event_authority')),meta(s.program)],data:Buffer.concat([discriminator('global:sell'),payload(s)])});
}
export function instructions(s:Sale,key:Uint8Array){
  return [Ed25519Program.createInstructionWithPrivateKey({privateKey:key,message:approvalDigest(attestation(s))}),saleInstruction(s)];
}
// Fees depend on signature counts, not validity. Using a deliberately invalid detached
// signature here ensures the pricing RPC never receives an oracle-signed fake digest.
export function feeInstructions(s:Sale,oracle:PublicKey){
  return [Ed25519Program.createInstructionWithPublicKey({publicKey:oracle.toBytes(),signature:new Uint8Array(64),message:approvalDigest(attestation(s))}),saleInstruction(s)];
}

export function parseConfig(buf:Buffer){
  if(buf.length!==CONFIG_SIZE||!buf.subarray(0,8).equals(discriminator('account:Config')))throw Error('Unexpected config data');
  if(![0,1].includes(buf[96]))throw Error('Invalid paused flag');
  return {admin:new PublicKey(buf.subarray(8,40)),signer:new PublicKey(buf.subarray(40,72)),price:buf.readBigUInt64LE(72),fee:buf.readBigUInt64LE(80),resale:buf.readBigUInt64LE(88),paused:buf[96]!==0,salesCount:buf.readBigUInt64LE(97),finalizedSales:buf.readBigUInt64LE(105),configVersion:buf.readBigUInt64LE(CONFIG_VERSION_OFFSET),initializationSlot:buf.readBigUInt64LE(CONFIG_INITIALIZATION_SLOT_OFFSET)};
}

export type Resale={program:PublicKey,buyer:PublicKey,mint:PublicKey,token:PublicKey,amount:bigint,price:bigint};
const meta=(pubkey:PublicKey,isWritable=false,isSigner=false)=>({pubkey,isWritable,isSigner});
export function resaleInstruction({program,buyer,mint,token,amount,price}:Resale){
  const a=pda(program,'vault');
  const args=Buffer.alloc(16);
  args.writeBigUInt64LE(price,0);
  args.writeBigUInt64LE(amount,8);
  return new TransactionInstruction({programId:program,data:Buffer.concat([discriminator('global:resale'),args]),
    keys:[meta(pda(program,'config')),meta(pda(program,'treasury'),true),meta(a),meta(buyer,true,true),meta(mint),
      meta(ata(a,mint,token),true),meta(ata(buyer,mint,token),true),meta(token),meta(SystemProgram.programId),meta(activityPda(program,mint))]});
}
export function createBuyerAta(buyer:PublicKey,mint:PublicKey,token:PublicKey){
  return new TransactionInstruction({programId:ATA,data:Buffer.from([1]),keys:[meta(buyer,true,true),meta(ata(buyer,mint,token),true),
    meta(buyer),meta(mint),meta(SystemProgram.programId),meta(token)]});
}
