import {Net} from '../../../src/providers.ts';
import {scan} from '../../../src/probe.ts';
import {pubkey} from '../../../src/core.ts';
import {coingeckoBudget} from './coingecko-budget.ts';
import {upstreamBudget} from './upstream-budget.ts';
import {recordMintObservation} from './mint-feed.ts';

const inflight=new Map<string,Promise<any>>();
const cache=new Map<string,{data:any,until:number}>();
const scanEnv={...process.env,RPC_URL:process.env.LAST_BID_MAINNET_RPC_URL||process.env.MAINNET_RPC_URL||process.env.RPC_URL};
const cacheMax=32;
const budget=coingeckoBudget('preview');
const upstream=upstreamBudget('mainnet-beta','preview');
export const unavailable=(message:string,status=503)=>Response.json({error:message},{status,headers:{'cache-control':'no-store'}});
export function walletFrom(req:Request) {const w=new URL(req.url).searchParams.get('wallet');return pubkey(w)?w:null;}
export function limitedInput(x:unknown) {return typeof x==='object'&&x!==null&&!Array.isArray(x)?x as Record<string,unknown>:null;}
export async function boundedBody(req:Request,limit=4096,signal?:AbortSignal) {
  const size=Number(req.headers.get('content-length')??0);
  if(size>limit||!req.body||req.body.locked||signal?.aborted)return null;
  const reader=req.body.getReader();
  const cancel=()=>{void reader.cancel().catch(()=>null);};
  signal?.addEventListener('abort',cancel,{once:true});
  try {
    const chunks:Uint8Array[]=[];let total=0;
    for(;;){const r=await reader.read();if(r.done)break;if((total+=r.value.length)>limit){cancel();return null;}chunks.push(r.value);}
    return signal?.aborted?null:limitedInput(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } catch{return null;}
  finally{signal?.removeEventListener('abort',cancel);reader.releaseLock();}
}
export async function mainnet(wallet:string,cursor?:string,source?:string,discover?:'purchased'){
  if(cursor&&source)throw new Error('Choose a page or a source account.');
  if(discover&&(cursor||source))throw new Error('Purchase discovery takes no page or source account.');
  const key=wallet+(discover?':discover:'+discover:source?':source:'+source:cursor?':cursor:'+cursor:'');
  const found=cache.get(key); if(found&&found.until>Date.now())return found.data;
  if(inflight.has(key))return inflight.get(key);
  if(inflight.size>=2)throw new Error('Queue full');
  const signal=AbortSignal.timeout(42_000);
  const net=new Net(scanEnv,fetch,signal,budget,upstream);
  const promise=scan(net,wallet,{cap:source?1:8,cursor,source,discover,fallback:!!source,displayEvidence:!!source,displayMarket:!source,signal}).then(data=>{
    for(const row of data.rows)recordMintObservation(row.evidence);
    if(cache.size>=cacheMax)cache.delete(cache.keys().next().value!);
    cache.set(key,{data,until:Date.now()+60_000});return data;
  }).finally(()=>inflight.delete(key));
  inflight.set(key,promise);return promise;
}
export function localEvidence(hash:string) {
  for(const entry of cache.values()){
    if(entry.until<Date.now())continue;
    const row=entry.data.rows.find((row:any)=>row.evidenceHash===hash);if(row)return row.evidence;
  }
  return null;
}
