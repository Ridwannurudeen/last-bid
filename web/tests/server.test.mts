import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPublicKey,verify} from 'node:crypto';
import {Ed25519Program,Keypair,PublicKey,SYSVAR_INSTRUCTIONS_PUBKEY,Transaction} from '@solana/web3.js';
import {ata,attestation,approvalDigest,discriminator,instructions,parseConfig,payload,pda} from '../lib/server/abi.ts';
import {eventFrom} from '../lib/server/devnet.ts';
import {TOKEN} from '../../src/core.ts';
import {CONFIG_SIZE} from '../../src/chain-layout.ts';

const f=(i:number)=>Keypair.fromSeed(Buffer.alloc(32,i));
const program=f(11).publicKey,seller=f(12).publicKey, mint=f(13).publicKey, source=f(14).publicKey, token=new PublicKey(TOKEN);
const t={program,seller,mint,source,token,amount:42n,evidenceHash:'ab'.repeat(32),expiry:1234n,price:20000n,feeBound:1888n,configVersion:9n};
test('abi preserves byte-exact domain, accounts, amount, evidence and economics',()=>{
  const b=attestation(t);
  assert.equal(b.length,216);
  assert.equal(b.subarray(0,16).toString(),'LAST_BID_SALE_V3');
  for(const [i,p] of [program,seller,source,mint].entries()) assert.equal(new PublicKey(b.subarray(16+i*32,48+i*32)).toBase58(),p.toBase58());
  assert.equal(b.readBigUInt64LE(144),42n);
  assert.equal(b.subarray(152,184).toString('hex'),t.evidenceHash);
  assert.equal(b.readBigInt64LE(184),1234n);
  assert.equal(b.readBigUInt64LE(192),20000n);
  assert.equal(b.readBigUInt64LE(200),1888n);
  assert.equal(b.readBigUInt64LE(208),9n);
});
test('unsigned packet fits and carries verify-before-sell, with no seller custody key handled',()=>{
  const syntheticEvidenceSigner=f(15);
  const [signature,sale]=instructions(t,syntheticEvidenceSigner.secretKey);
  const buf=signature.data;
  assert.ok(signature.programId.equals(Ed25519Program.programId));
  assert.deepEqual(Array.from(buf.subarray(0,2)),[1,0]);
  for(const i of [4,8,14])assert.equal(buf.readUInt16LE(i),65535);
  const pk=buf.subarray(buf.readUInt16LE(6),buf.readUInt16LE(6)+32);
  const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),pk]),format:'der',type:'spki'});
  const sign=buf.subarray(buf.readUInt16LE(2),buf.readUInt16LE(2)+64);
  assert.ok(verify(null,approvalDigest(attestation(t)),key,sign));
  assert.equal(verify(null,approvalDigest(attestation({...t,amount:41n})),key,sign),false);
  assert.deepEqual(sale.data.subarray(8),payload(t));
  assert.ok(sale.keys[10].pubkey.equals(SYSVAR_INSTRUCTIONS_PUBKEY));
  assert.ok(sale.keys[6].pubkey.equals(ata(pda(program,'vault'),mint,token)));
  assert.deepEqual(sale.keys.filter(x=>x.isSigner).map(x=>x.pubkey.toBase58()),[seller.toBase58()]);
  const tx=new Transaction({feePayer:seller,blockhash:f(16).publicKey.toBase58(),lastValidBlockHeight:200}).add(signature,sale);
  const serialized=tx.serialize({requireAllSignatures:false,verifySignatures:false});
  assert.ok(serialized.length<=1232);
  assert.equal(Transaction.from(serialized).signature,null);
});
test('config parser rejects malformed layout and exposes update version separately from completed sales',()=>{
  const b=Buffer.alloc(CONFIG_SIZE);discriminator('account:Config').copy(b,0);mint.toBuffer().copy(b,8);seller.toBuffer().copy(b,40);
  b.writeBigUInt64LE(21n,72);b.writeBigUInt64LE(22n,80);b.writeBigUInt64LE(23n,88);b.writeBigUInt64LE(42n,97);b.writeBigUInt64LE(42n,105);b.writeBigUInt64LE(12n,113);
  const out=parseConfig(b);assert.ok(out.signer.equals(seller));assert.equal(out.salesCount,42n);assert.equal(out.finalizedSales,42n);assert.equal(out.configVersion,12n);assert.equal(out.fee,22n);
  assert.throws(()=>parseConfig(b.subarray(0,105)));b[96]=2;assert.throws(()=>parseConfig(b));
});
test('event reader verifies type, cardinality and exact amount breakdown',()=>{
  const b=Buffer.alloc(216);Buffer.from('e445a52e51cb9a1d','hex').copy(b,0);discriminator('event:SaleEvent').copy(b,8);
  seller.toBuffer().copy(b,16);mint.toBuffer().copy(b,48);source.toBuffer().copy(b,80);
  for(const [offset,num] of [[112,42n],[120,20000n],[128,1888n],[136,2000n],[144,20112n],[152,1888n],[192,931n],[208,9n]] as const)b.writeBigUInt64LE(num,offset);
  b.writeBigInt64LE(1765756800n,200);Buffer.from(t.evidenceHash,'hex').copy(b,160);
  const x=eventFrom(b);assert.equal(x.wallet,seller.toBase58());assert.equal(x.evidenceHash,t.evidenceHash);assert.equal(x.netBeforeNetworkFeeLamports,'20112');
  b[8]^=0xff;assert.throws(()=>eventFrom(b));
});
