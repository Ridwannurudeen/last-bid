import {randomUUID} from 'node:crypto';
import {hasDurableEvidence,redisCommand,type Env} from './evidence-store.ts';

const windowMs=61_000;
const READ_WINDOW=`
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local ttl = redis.call('PTTL', KEYS[1])
if ttl == -1 or ttl > ${windowMs} then return 'unavailable' end
local cutoff = now - ${windowMs}
`;
const INSPECT=`
${READ_WINDOW}
if redis.call('ZCOUNT', KEYS[1], '(' .. now, '+inf') ~= 0 then return 'unavailable' end
return {redis.call('ZCOUNT', KEYS[1], '(' .. cutoff, now), ttl}
`;
const ADMIT=`
${READ_WINDOW}
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', cutoff)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then return 'limited' end
if redis.call('ZADD', KEYS[1], 'NX', now, ARGV[2]) ~= 1 then return 'unavailable' end
redis.call('PEXPIRE', KEYS[1], ${windowMs})
return 'allowed'
`;

type Upstream='rpc'|'jupiter';
type Cluster='mainnet-beta'|'devnet';
type Lane='preview'|'sale';
const key=(cluster:Cluster,kind:Upstream,lane:Lane)=>'last-bid:v1:upstream:'+cluster+':'+kind+(cluster==='devnet'?'':':'+lane);
const cap=(text:string|undefined)=>text&&/^[1-9][0-9]{0,3}$/.test(text)?Number(text):null;
function mustMeter(env:Env){
  return env.NODE_ENV==='production'||Boolean(env.LAST_BID_PUBLIC_ORIGIN||env.VERCEL||env.LAST_BID_ENABLE_MAINNET==='true');
}
function limits(cluster:Cluster,env:Env){
  if(cluster==='devnet'){
    const rpc=cap(env.LAST_BID_DEVNET_RPC_RPM);
    return rpc?{rpc:{preview:rpc,sale:rpc},jupiter:null}:null;
  }
  const rpcPreview=cap(env.LAST_BID_MAINNET_RPC_PREVIEW_RPM),rpcSale=cap(env.LAST_BID_MAINNET_RPC_SALE_RPM);
  const jupPreview=cap(env.LAST_BID_JUPITER_PREVIEW_RPM),jupSale=cap(env.LAST_BID_JUPITER_SALE_RPM);
  if(env.JUPITER_API_KEY&&!/^[!-~]+$/.test(env.JUPITER_API_KEY))return null;
  if(!rpcPreview||!rpcSale||!jupPreview||!jupSale||!env.JUPITER_API_KEY&&jupPreview+jupSale>30)return null;
  return {rpc:{preview:rpcPreview,sale:rpcSale},jupiter:{preview:jupPreview,sale:jupSale}};
}

export function upstreamPolicyConfigured(cluster:Cluster,env:Env=process.env){
  try{return !mustMeter(env)||Boolean(limits(cluster,env)&&hasDurableEvidence(env));}
  catch{return false;}
}

export async function inspectUpstreamBudget(signal:AbortSignal,env:Env=process.env,transport:typeof fetch=fetch){
  const cluster='mainnet-beta',caps=limits(cluster,env);
  const read=async(kind:Upstream,lane:Lane)=>{
    const windowLimit=caps?.[kind]?.[lane];
    if(signal.aborted||!windowLimit)throw Error('Upstream budget inspection is unavailable.');
    const result:unknown=await redisCommand(env,['EVAL',INSPECT,'1',key(cluster,kind,lane)],transport,signal);
    if(signal.aborted||!Array.isArray(result)||result.length!==2||result.some(n=>!Number.isSafeInteger(n)))
      throw Error('Upstream budget inspection is unavailable.');
    const [windowUsed,ttl]=result as [number,number];
    // A lower configured cap can take effect while older admissions are still active.
    if(windowUsed<0||windowUsed>9999||(ttl===-2?windowUsed!==0:ttl<0||ttl>windowMs))
      throw Error('Upstream budget inspection is unavailable.');
    return {windowUsed,windowLimit,windowMs};
  };
  const [rpcPreview,rpcSale,jupiterPreview,jupiterSale]=await Promise.all([
    read('rpc','preview'),read('rpc','sale'),read('jupiter','preview'),read('jupiter','sale')
  ]);
  return {rpc:{preview:rpcPreview,sale:rpcSale},jupiter:{preview:jupiterPreview,sale:jupiterSale}};
}

export function upstreamBudget(cluster:Cluster,lane:Lane,env:Env=process.env,transport:typeof fetch=fetch){
  const caps=limits(cluster,env);
  return async (kind:Upstream,signal:AbortSignal,destination:string)=>{
    if(signal.aborted)return false;
    if(!mustMeter(env))return true;
    const maximum=caps?.[kind]?.[lane];
    if(!maximum)return false;
    try{
      const url=new URL(destination);
      if(url.protocol!=='https:'||url.username||url.password||url.hash||kind==='jupiter'&&url.origin!=='https://api.jup.ag')return false;
      const result=await redisCommand(env,['EVAL',ADMIT,'1',key(cluster,kind,lane),String(maximum),randomUUID()],transport,signal);
      return result==='allowed'&&!signal.aborted;
    }catch{return false;}
  };
}
