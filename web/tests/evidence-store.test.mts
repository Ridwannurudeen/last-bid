import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,readFile,writeFile,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {archiveEvidence,getEvidence,hasDurableEvidence} from '../lib/server/evidence-store.ts';

const example={schema:'last-bid-evidence/1',mode:'devnet-fixture',wallet:'inert-fixture'};
test('local benchmark evidence is canonical, concurrent-idempotent and tamper-evident',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'lb-evidence-'));
  const env={LAST_BID_EVIDENCE_DIRECTORY:dir};
  try{
    const results=await Promise.all(Array.from({length:4},()=>archiveEvidence(example,'devnet',env)));
    assert.equal(new Set(results).size,1);
    const id=results[0];
    assert.deepEqual(await getEvidence(id,env),example);
    assert.deepEqual(await readdir(dir),[id+'.json']);
    await writeFile(path.join(dir,id+'.json'),(await readFile(path.join(dir,id+'.json'),'utf8')).replace('inert-fixture','amended'));
    assert.equal(await getEvidence(id,env),null);
    await assert.rejects(archiveEvidence({...example,mode:'mainnet-readonly'},'mainnet-beta',env),/Durable/);
    await assert.rejects(archiveEvidence(example,'mainnet-beta',env),/another cluster/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('durable store proves read-after-write, will not overwrite, and does not follow redirects',async()=>{
  const env={LAST_BID_KV_REST_URL:'https://last-bid-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'mock'};
  const data=new Map();
  const fetchMock=(async (url:any,req:any)=>{
    assert.equal(url,env.LAST_BID_KV_REST_URL);
    assert.equal(req.redirect,'error');
    const [type,key,value,nx]=JSON.parse(req.body);
    if(type==='GET')return Response.json({result:data.get(key)??null});
    assert.equal(nx,'NX');
    if(data.has(key))return Response.json({result:null});
    data.set(key,value);return Response.json({result:'OK'});
  }) as typeof fetch;
  const evidence={...example,mode:'mainnet-readonly'};
  const id=await archiveEvidence(evidence,'mainnet-beta',env,fetchMock);
  assert.equal(id,await archiveEvidence(evidence,'mainnet-beta',env,fetchMock));
  assert.equal(data.size,1);
  assert.deepEqual(await getEvidence(id,env,fetchMock),evidence);
  await assert.rejects(archiveEvidence(evidence,'mainnet-beta',env,async()=>Response.json({result:'OK'})),/verified/);
  assert.throws(()=>hasDurableEvidence({...env,LAST_BID_KV_REST_URL:'https://lookalike.upstash.io.example.org'}),/Unapproved/);
});
