import {isIP} from 'node:net';
import {PACKET_DATA_SIZE,VersionedTransaction} from '@solana/web3.js';
import {base58Width} from '../../../src/core.ts';
import {allowedBurnSendPrograms,allowedReceiptSendPrograms,allowedSendPrograms} from './exit.ts';
import {boundedBody} from './market.ts';

// Browsers are refused by the public mainnet RPC, so the sale flow's own reads and sends go through here.
const METHODS=['getGenesisHash','getLatestBlockhash','isBlockhashValid','getFeeForMessage','simulateTransaction','sendTransaction','getSignatureStatuses','getTransaction'];

function sameSite(req:Request,configured:string|undefined){
  const origin=req.headers.get('origin');
  if(!origin)return false;
  try{
    const site=new URL(configured||origin);
    if(site.origin!==origin)return false;
    const local=['localhost','127.0.0.1','[::1]'].includes(site.hostname);
    if(site.protocol!=='https:'&&!(local&&site.protocol==='http:'))return false;
    return Boolean(configured)||site.host===(req.headers.get('host')??new URL(req.url).host);
  }catch{return false;}
}

const minute=60_000,maxIps=512;
const budgets=new Map<string,{calls:number[];sends:number[]}>();
function allowed(req:Request,send:boolean){
  // As in preview-budget, nginx overwrites X-Real-IP. Missing/invalid IPs share one bucket.
  const address=req.headers.get('x-real-ip');
  const ip=address&&isIP(address)?address:'unverified';
  const now=Date.now(),cutoff=now-minute;
  let budget=budgets.get(ip);
  if(!budget){
    if(budgets.size>=maxIps){
      for(const [key,b] of budgets)if(b.calls[b.calls.length-1]<=cutoff)budgets.delete(key);
      if(budgets.size>=maxIps)return false;
    }
    budget={calls:[],sends:[]};
    budgets.set(ip,budget);
  }
  // Exact rolling windows; at most 60 + 6 timestamps per IP.
  for(const times of [budget.calls,budget.sends])while(times.length&&times[0]<=cutoff)times.shift();
  if(budget.calls.length>=60)return false;
  budget.calls.push(now);
  if(send){
    if(budget.sends.length>=6)return false;
    budget.sends.push(now);
  }
  return true;
}

function permittedTransaction(params:unknown){
  if(!Array.isArray(params)||params.length!==2||params[1]?.encoding!=='base64'||typeof params[0]!=='string')return false;
  try{
    const bytes=Buffer.from(params[0],'base64');
    if(bytes.length>PACKET_DATA_SIZE||bytes.toString('base64')!==params[0])return false;
    const tx=VersionedTransaction.deserialize(bytes);
    if(!bytes.equals(tx.serialize()))return false;
    return allowedSendPrograms(tx)||allowedReceiptSendPrograms(tx)||allowedBurnSendPrograms(tx);
  }catch{return false;}
}

// The reclaim UI checks signed bytes and computes actual wallet deltas from this confirmed response.
function permittedLookup(params:unknown){
  if(!Array.isArray(params)||params.length!==2)return false;
  const [signature,options]=params;
  return base58Width(signature,64)&&signature!=='1'.repeat(64)&&
    options?.encoding==='base64'&&options.commitment==='confirmed'&&
    options.maxSupportedTransactionVersion===0&&Object.keys(options).length===3;
}

export async function rpcProxy(req:Request,rpcUrl:string,transport:typeof fetch=fetch,publicOrigin=process.env.LAST_BID_PUBLIC_ORIGIN){
  if(!sameSite(req,publicOrigin))return Response.json({error:'Not allowed.'},{status:403});
  const j=await boundedBody(req);
  if(!allowed(req,j?.method==='sendTransaction'))return Response.json({error:'Too many requests.'},{status:429});
  if(!j||typeof j.method!=='string'||!METHODS.includes(j.method))return Response.json({error:'RPC method not allowed.'},{status:400});
  if(j.method==='sendTransaction'&&!permittedTransaction(j.params))return Response.json({error:'Transaction not allowed.'},{status:400});
  if(j.method==='getTransaction'&&!permittedLookup(j.params))return Response.json({error:'Transaction lookup not allowed.'},{status:400});
  const r=await transport(rpcUrl,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(9000),
    headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:j.id??1,method:j.method,params:Array.isArray(j.params)?j.params:[]})});
  return new Response(await r.text(),{status:r.status,headers:{'content-type':'application/json','cache-control':'no-store'}});
}
