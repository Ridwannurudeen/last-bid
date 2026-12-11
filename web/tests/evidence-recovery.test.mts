import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {PublicKey} from '@solana/web3.js';
import {recoverEvidence} from '../../scripts/recover-evidence.ts';
import {hash,stable} from '../../src/core.ts';
import type {ChainReceipt,Report} from '../../src/report.ts';
import {archiveEvidence,getEvidence,type Cluster} from '../lib/server/evidence-store.ts';
import {reportHandler} from '../lib/server/report-handler.ts';
import {isolatedRedis} from './redis-fixture.mts';

if(process.env.LAST_BID_TEST_REDIS==='1')test('a shared archive recovers both sources of one packet after an interrupted restore',{timeout:15000},async t=>{
  const {cli,redis}=await isolatedRedis(t);
  const dir=await mkdtemp(join(tmpdir(),'lastbid-archive-'));
  t.after(()=>rm(dir,{recursive:true}));
  const disk={LAST_BID_EVIDENCE_DIRECTORY:dir};
  const env={...disk,LAST_BID_KV_REST_URL:'https://archive-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token'};
  const [wallet,mint1,mint2,first,second]=[1,2,3,4,5].map(n=>new PublicKey(Buffer.alloc(32,n)).toBase58());
  const signature='1'.repeat(64);
  const evidence=[first,second].map((source,i)=>({schema:'last-bid-evidence/1',mode:'devnet-fixture',cluster:'devnet',
    wallet,source,mint:i?mint2:mint1,amount:i?'43':'41',decimals:0}));
  const receipts:ChainReceipt[]=evidence.map(({source,mint,amount},i)=>({
    cluster:'devnet',wallet,source,mint,amount,signature,evidenceHash:hash(evidence[i]),slot:'123',
    soldAt:'2026-12-10T00:00:00Z',priceLamports:'25000',feeLamports:'2074080',rentRefundLamports:'2074080',
    networkFeeLamports:'7500',transactionNetworkFeeLamports:'15000',saleId:String(i),
  }));
  const ids=receipts.map(r=>r.evidenceHash);
  const keys=ids.map(id=>'last-bid:v1:evidence:'+id);
  const confirm=async (r:ChainReceipt)=>receipts.find(x=>x.signature===r.signature&&x.source===r.source);
  const restore=(item:unknown,cluster:Cluster)=>archiveEvidence(item,cluster,env,redis);
  const reader=()=>{
    const handle=reportHandler({
      confirmedReceipts:async (sig,cluster)=>sig===signature&&cluster==='devnet'?receipts:null,
      getEvidence:id=>getEvidence(id,{...env},redis),
    });
    return async (format:string)=>{
      const response=await handle(new Request('http://127.0.0.1/api/report?cluster=devnet&signature='+signature+'&format='+format));
      assert.equal(response.status,200);
      assert.equal(response.headers.get('cache-control'),'private, no-store');
      return Buffer.from(await response.arrayBuffer());
    };
  };
  const formats=['json','csv','pdf'];
  for(const item of evidence)await restore(item,'devnet');
  const originals=await Promise.all(formats.map(reader()));
  const report:Report=JSON.parse(originals[0].toString());
  assert.deepEqual(report.records.map(r=>r.receipt),receipts);
  assert.deepEqual(report.records.map(r=>r.evidence),evidence);

  // An intact local copy must never mask a missing or unavailable shared archive.
  await archiveEvidence(evidence[0],'devnet',disk);
  assert.deepEqual(await getEvidence(ids[0],disk),evidence[0]);
  const outage=async()=>new Response(null,{status:503});
  assert.equal(await getEvidence(ids[0],env,outage),null);
  await assert.rejects(archiveEvidence(evidence[0],'devnet',env,outage),/provider rejected/);
  assert.equal(cli('DEL',keys[0]),'1');
  assert.equal(await getEvidence(ids[0],env,redis),null);
  assert.deepEqual(await getEvidence(ids[1],env,redis),evidence[1]);
  // The other receipt has the same transaction signature but a different source.
  await assert.rejects(recoverEvidence(report,async()=>receipts[0],restore),/finalized receipt/);
  assert.equal(cli('EXISTS',keys[0]),'0');
  assert.equal(cli('DEL',keys[1]),'1');
  assert.deepEqual(await recoverEvidence(report,confirm),ids);
  assert.equal(cli('DBSIZE'),'0');

  await assert.rejects(recoverEvidence(report,confirm,(item,cluster)=>
    archiveEvidence(item,cluster,env,hash(item)===ids[1]?outage:redis)),/provider rejected/);
  assert.equal(cli('GET',keys[0]),stable(evidence[0]));
  assert.equal(cli('EXISTS',keys[1]),'0');
  const partial:Report=JSON.parse((await reader()('json')).toString());
  assert.deepEqual(partial.records.map(r=>r.receipt),receipts);
  assert.deepEqual(partial.records.map(r=>r.evidenceStatus),['hash and scope verified','missing or not verified']);
  assert.equal(partial.records[1].evidence,null);

  for(let i=0;i<2;i++)assert.deepEqual(await recoverEvidence(report,confirm,restore),ids);
  assert.equal(cli('DBSIZE'),'2');
  for(const [i,key] of keys.entries())assert.equal(cli('GET',key),stable(evidence[i]));
  const exports=await Promise.all([reader(),reader()].map(read=>Promise.all(formats.map(read))));
  assert.deepEqual(exports,[originals,originals]);

  cli('SET',keys[1],'conflicting data');
  await assert.rejects(recoverEvidence(report,confirm,restore),/could not be verified/);
  assert.equal(cli('GET',keys[1]),'conflicting data');
  assert.equal(await getEvidence(ids[1],env,redis),null);
});
