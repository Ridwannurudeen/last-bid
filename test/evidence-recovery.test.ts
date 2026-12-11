import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hash} from '../src/core.ts';
import type {ChainReceipt} from '../src/report.ts';
import {archiveEvidence,getEvidence} from '../web/lib/server/evidence-store.ts';
import {recoverEvidence} from '../scripts/recover-evidence.ts';

const wallet='Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt';
const mint='So11111111111111111111111111111111111111112';
const source='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const evidence={schema:'last-bid-evidence/1',mode:'devnet-fixture',cluster:'devnet',wallet,mint,source,amount:'42'};
const receipt:ChainReceipt={signature:'1'.repeat(64),cluster:'devnet',wallet,mint,source,amount:'42',
  priceLamports:'25000',feeLamports:'100000',rentRefundLamports:'1',networkFeeLamports:'10000',
  evidenceHash:hash(evidence),soldAt:'2026-12-10T00:00:00Z',slot:'123'};
const row={receipt,evidence};
const report={schema:'last-bid-export/1',cluster:'devnet',records:[row]};
const noWrites=async()=>assert.fail('preflight contacted storage');

test('check is read-only and apply can recover immutable evidence for a new reader',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'lastbid-recover-'));
  t.after(()=>rm(dir,{recursive:true}));
  const env={LAST_BID_EVIDENCE_DIRECTORY:dir};
  const resolve=async(expected:ChainReceipt)=>{
    assert.equal(expected.signature,receipt.signature);
    assert.equal(expected.source,receipt.source);
    return receipt;
  };
  assert.deepEqual(await recoverEvidence(report,resolve),[receipt.evidenceHash]);
  assert.equal(await getEvidence(receipt.evidenceHash,env),null);
  const archive=(item:unknown,cluster:'devnet'|'mainnet-beta')=>archiveEvidence(item,cluster,env);
  assert.deepEqual(await recoverEvidence(report,resolve,archive),[receipt.evidenceHash]);
  assert.deepEqual(await recoverEvidence(report,resolve,archive),[receipt.evidenceHash]);
  assert.deepEqual(await getEvidence(receipt.evidenceHash,{...env}),evidence);
});

test('rejects tampering and missing finality before writing any record',async()=>{
  await assert.rejects(recoverEvidence({...report,records:[row,{...row,receipt:{...receipt,signature:'2'.repeat(64)},evidence:{...evidence,amount:'43'}}]},async()=>receipt,noWrites),/scope or evidence/);
  await assert.rejects(recoverEvidence(report,async()=>null,noWrites),/finalized receipt/);
  await assert.rejects(recoverEvidence(report,async()=>({...receipt,evidenceHash:'ab'.repeat(32)}),noWrites),/finalized receipt/);
  await assert.rejects(recoverEvidence({...report,records:[row,row]},async()=>receipt,noWrites),/Duplicate/);
});
