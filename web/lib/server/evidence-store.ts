import {mkdir,readFile,link,unlink,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,stable} from '../../../src/core.ts';

export type Cluster='devnet'|'mainnet-beta';
const validHash=(s:string)=>/^[a-f0-9]{64}$/.test(s);
const MAX_BYTES=250_000;
const key=(id:string)=>'last-bid:v1:evidence:'+id;
const mode=(cluster:Cluster)=>cluster==='devnet'?'devnet-fixture':'mainnet-readonly';
export interface Env { [k:string]:string|undefined }
function remote(env:Env) {
  const url=env.LAST_BID_KV_REST_URL;
  const token=env.LAST_BID_KV_REST_TOKEN;
  if(!url&&!token)return null;
  if(!url||!token)throw Error('Incomplete durable evidence configuration');
  const u=new URL(url);
  if(u.protocol!=='https:'||!u.hostname.endsWith('.upstash.io')||u.username||u.password||u.port||u.search||u.hash||u.pathname!=='/')throw Error('Unapproved durable evidence endpoint');
  return {url:u.origin,token};
}
export function hasDurableEvidence(env:Env=process.env){return !!remote(env);}
function local(env:Env){const p=env.LAST_BID_EVIDENCE_DIRECTORY;if(!p||!isAbsolute(p))return null;return p;}
export async function redisCommand(env:Env,query:string[],transport:typeof fetch,deadline?:AbortSignal) {
  const config=remote(env);if(!config)throw Error('Durable evidence not configured');
  const timeout=AbortSignal.timeout(4500);
  const signal=deadline?AbortSignal.any([deadline,timeout]):timeout;
  const r=await transport(config.url,{method:'POST',redirect:'error',headers:{authorization:'Bearer '+config.token,'content-type':'application/json'},body:JSON.stringify(query),signal,cache:'no-store'});
  if(!r.ok)throw Error('Durable evidence provider rejected request');
  const data=await r.json();
  if(!data||typeof data!=='object'||!Object.hasOwn(data,'result')||data.error)throw Error('Durable evidence provider returned invalid data');
  return data.result;
}
function decode(data:unknown,id:string) {
  if(typeof data!=='string'||Buffer.byteLength(data)>MAX_BYTES)return null;
  try{
    const j=JSON.parse(data);
    return stable(j)===data&&hash(j)===id&&(j.mode==='devnet-fixture'||j.mode==='mainnet-readonly')?j:null;
  }catch{return null;}
}
export async function archiveEvidence(evidence:unknown,cluster:Cluster,env:Env=process.env,transport=fetch,deadline?:AbortSignal){
  deadline?.throwIfAborted();
  if(!evidence||typeof evidence!=='object'||!('schema' in evidence)||typeof evidence.schema!=='string'||
    !['last-bid-evidence/1','last-bid-exit/1','last-bid-burn/1'].includes(evidence.schema)||!('mode' in evidence)||evidence.mode!==mode(cluster))
    throw Error('Evidence belongs to another cluster');
  const data=stable(evidence);
  if(Buffer.byteLength(data)>MAX_BYTES)throw Error('Evidence exceeds persistence limit');
  const id=hash(evidence);
  if(remote(env)){
    const result=await redisCommand(env,['SET',key(id),data,'NX'],transport,deadline);
    deadline?.throwIfAborted();
    if(result!=='OK'&&result!==null)throw Error('Evidence persistence was not acknowledged');
    if(await redisCommand(env,['GET',key(id)],transport,deadline)!==data)throw Error('Evidence persistence could not be verified');
    deadline?.throwIfAborted();
    return id;
  }
  if(cluster!=='devnet')throw Error('Durable evidence required for a real sale');
  const dir=local(env);if(!dir)throw Error('Local devnet evidence not configured');
  await mkdir(dir,{recursive:true,mode:0o700});
  const output=join(dir,id+'.json'), temp=join(dir,id+'-'+randomUUID()+'.tmp');
  await writeFile(temp,data,{mode:0o600,flag:'wx'});
  try{
    try{await link(temp,output);}
    catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
    if(await readFile(output,'utf8')!==data)throw Error('Evidence persistence could not be verified');
  }finally{await unlink(temp).catch(()=>{});}
  return id;
}
export async function readArchivedEvidence(id:string,env:Env=process.env,transport=fetch,deadline?:AbortSignal) {
  deadline?.throwIfAborted();
  if(!validHash(id))return null;
  // Do not substitute a local record during a production storage outage.
  const durable=remote(env);
  let data:unknown;
  if(durable)data=await redisCommand(env,['GET',key(id)],transport,deadline);
  else{
    const dir=local(env);if(!dir)return null;
    try{data=await readFile(join(dir,id+'.json'),{encoding:'utf8',signal:deadline});}
    catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')data=null;else throw e;}
  }
  deadline?.throwIfAborted();
  if(data===null)return null;
  const evidence=decode(data,id);
  if(!evidence||(!durable&&evidence.mode!=='devnet-fixture'))throw Error('Archived evidence verification failed');
  return evidence;
}

export async function getEvidence(id:string,env:Env=process.env,transport=fetch,deadline?:AbortSignal) {
  if(deadline?.aborted||!validHash(id))return null;
  remote(env);
  try{return await readArchivedEvidence(id,env,transport,deadline);}
  catch{return null;}
}
