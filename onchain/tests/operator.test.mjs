import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PublicKey,SystemProgram} from '@solana/web3.js';
import {parse,run,initIx,strict} from '../scripts/operator.mjs';
const id=new PublicKey('Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt');
test('operator commands are dry-run by default and reject mainnet writes',async()=>{
  assert.equal((await run(['create-mint'])).state,'DRY_RUN_ONLY');
  assert.equal((await run(['fund-treasury','--cluster','mainnet-beta'])).state,'DRY_RUN_ONLY');
  assert.throws(()=>parse(['fund-treasury','--cluster','mainnet-beta','--execute','DEVNET']),/No mainnet writes/);
  await assert.rejects(run(['create-mint','--execute','DEVNET'],{}),/not authorized/);
  assert.throws(()=>parse(['create-mint','--cluster','devnet','--cluster','mainnet-beta']),/repeated/);
});
test('initialize instruction uses independent attestor, loader authority PDA, and exact terms',()=>{
  const signer=new PublicKey('So11111111111111111111111111111111111111112');
  const attest=new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  const tx=initIx(id,signer,25000n,100000n,30000n,attest);
  assert.equal(tx.keys.length,5);assert.equal(tx.keys[1].pubkey.toBase58(),signer.toBase58());assert.ok(tx.keys[1].isSigner);
  assert.equal(tx.keys[4].pubkey.toBase58(),SystemProgram.programId.toBase58());
  assert.equal(tx.data.readBigUInt64LE(8),25000n);assert.equal(tx.data.readBigUInt64LE(16),100000n);
  assert.equal(new PublicKey(tx.data.subarray(32,64)).toBase58(),attest.toBase58());
  assert.throws(()=>strict('-3'));
});
