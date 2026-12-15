import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,readFile,writeFile,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {archiveEvidence,getEvidence,hasDurableEvidence} from '../lib/server/evidence-store.ts';

const example={schema:'last-bid-evidence/1',mode:'devnet-fixture',wallet:'inert-fixture'};
const durable={LAST_BID_KV_REST_URL:'https://last-bid-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'mock'};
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
  const env=durable;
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
test('an expired request never starts an archive write or lookup',async()=>{
  let calls=0;
  const transport:typeof fetch=async()=>{calls++;return Response.json({result:null});};
  const expired=AbortSignal.abort();
  assert.equal(await getEvidence('a'.repeat(64),durable,transport,expired),null);
  await assert.rejects(archiveEvidence({...example,mode:'mainnet-readonly'},'mainnet-beta',durable,transport,expired),{name:'AbortError'});
  assert.equal(calls,0);
});

test('report archive reads distinguish a missing key from provider and integrity failures',async()=>{
  const {readArchivedEvidence}=await import('../lib/server/evidence-store.ts');
  const id='a'.repeat(64);
  const absent:typeof fetch=async()=>Response.json({result:null});
  const failure:typeof fetch=async()=>new Response(null,{status:503});
  const corrupt:typeof fetch=async()=>Response.json({result:'{}'});
  assert.equal(await readArchivedEvidence(id,durable,absent),null);
  await assert.rejects(readArchivedEvidence(id,durable,failure),/provider rejected/);
  await assert.rejects(readArchivedEvidence(id,durable,corrupt),/verification failed/);
  await assert.rejects(readArchivedEvidence(id,durable,absent,AbortSignal.abort()),{name:'AbortError'});
});

test('public evidence lookups still surface invalid archive configuration',async()=>{
  const env={...durable,LAST_BID_KV_REST_URL:'https://unapproved.example'};
  const transport:typeof fetch=async()=>assert.fail('An invalid endpoint must not be contacted.');
  await assert.rejects(getEvidence('a'.repeat(64),env,transport),/Unapproved durable evidence endpoint/);
});
test('archive write and readback share the request deadline and an interrupted write can be verified later',async()=>{
  const evidence={...example,mode:'mainnet-readonly'};
  const controller=new AbortController();
  const calls:string[]=[];
  let saved:string|undefined;
  let active:AbortSignal|null|undefined;
  const transport:typeof fetch=async(_url,init)=>{
    const [command,,data]=JSON.parse(String(init?.body)) as string[];
    calls.push(command);
    if(command==='GET')return Response.json({result:saved});
    if(saved)return Response.json({result:null});
    saved=data;
    active=init?.signal;
    controller.abort();
    return Response.json({result:'OK'});
  };
  await assert.rejects(archiveEvidence(evidence,'mainnet-beta',durable,transport,controller.signal),{name:'AbortError'});
  assert.equal(active?.aborted,true);
  assert.deepEqual(calls,['SET']);
  const id=await archiveEvidence(evidence,'mainnet-beta',durable,transport);
  assert.deepEqual(calls,['SET','SET','GET']);
  const read=new AbortController();
  const late:typeof fetch=async(url,init)=>{
    const reply=await transport(url,init);
    active=init?.signal;
    read.abort();
    return reply;
  };
  assert.equal(await getEvidence(id,durable,late,read.signal),null);
  assert.equal(active?.aborted,true);
  assert.deepEqual(await getEvidence(id,durable,transport),evidence);
});
