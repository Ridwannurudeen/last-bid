import {hasDurableEvidence,redisCommand,type Env} from './evidence-store.ts';

// Each lane can consume at most two windows during any rolling minute.
// The combined maximum is 400 admissions, leaving headroom below Analyst's 500/min allowance.
// Charge every attempt before fetch. Today plus 31 prior UTC days covers any
// calendar month without assuming the provider's reset timezone. Each lane
// reserves 200k of Analyst's 500k credits independently of the other.
const minuteLimit=100;
const creditLimit=200_000;
const minuteMs=60_000;
const creditWindowMs=32*86_400_000;
const lanes=['preview','sale'] as const;
type Lane=typeof lanes[number];
const keys=(lane:Lane)=>{
  const key='last-bid:v1:coingecko:'+lane;
  return [key,'{'+key+'}:credits'];
};
const READ_USAGE=`
local used = redis.call('GET', KEYS[1])
if used and not string.match(used, '^[1-9]%d*$') then return 'limited' end
local today = math.floor(tonumber(redis.call('TIME')[1]) / 86400)
local days = redis.call('HGETALL', KEYS[2])
if #days ~= 2 * redis.call('HLEN', KEYS[2]) then return 'limited' end
local total = 0
local expired = {}
for i = 1, #days, 2 do
  if not string.match(days[i], '^[1-9]%d*$') or not string.match(days[i+1], '^[1-9]%d*$') then return 'limited' end
  local day = tonumber(days[i])
  if day > today then return 'limited' end
  if day <= today - 32 then
    expired[#expired + 1] = days[i]
  else
    total = total + tonumber(days[i+1])
  end
end
`;
const INSPECT=`
${READ_USAGE}
local windowTtl = redis.call('PTTL', KEYS[1])
local creditsTtl = redis.call('PTTL', KEYS[2])
if (used and (windowTtl < 0 or windowTtl > ${minuteMs} or creditsTtl < 0))
  or (#days > 0 and (creditsTtl < 0 or creditsTtl > ${creditWindowMs})) then return 'limited' end
return {tonumber(used or '0'), windowTtl, total, creditsTtl}
`;
const ADMIT=`
${READ_USAGE}
if (used and tonumber(used) >= tonumber(ARGV[1])) or total >= tonumber(ARGV[3]) then return 'limited' end
for i = 1, #expired do redis.call('HDEL', KEYS[2], expired[i]) end
redis.call('HINCRBY', KEYS[2], today, 1)
redis.call('EXPIRE', KEYS[2], 32 * 86400)
if used then
  redis.call('INCR', KEYS[1])
else
  redis.call('SET', KEYS[1], '1', 'PX', ARGV[2])
end
return 'allowed'
`;

export async function inspectCoingeckoBudget(signal:AbortSignal,env:Env=process.env,transport:typeof fetch=fetch){
  const usage=await Promise.all(lanes.map(async lane=>{
    const result:unknown=await redisCommand(env,['EVAL',INSPECT,'2',...keys(lane)],transport,signal);
    if(signal.aborted||!Array.isArray(result)||result.length!==4||result.some(n=>typeof n!=='number'||!Number.isSafeInteger(n)))
      throw Error('CoinGecko credit inspection is unavailable.');
    const [windowUsed,windowTtl,creditsUsed,creditsTtl]=result as [number,number,number,number];
    if(windowUsed<0||creditsUsed<windowUsed||(windowUsed===0?windowTtl!==-2:windowTtl<0||windowTtl>minuteMs)||
      (creditsTtl===-2?creditsUsed!==0:creditsTtl<0||creditsTtl>creditWindowMs))throw Error('CoinGecko credit inspection is unavailable.');
    return {windowUsed,windowLimit:minuteLimit,windowResetMs:windowTtl===-2?null:windowTtl,
      creditsUsed,creditLimit,creditsObserved:creditsTtl!==-2};
  }));
  return {preview:usage[0],sale:usage[1]};
}

export function coingeckoBudget(lane:Lane,env:Env=process.env,transport:typeof fetch=fetch){
  return async (signal:AbortSignal)=>{
    if(signal.aborted)return false;
    try{
      if(!hasDurableEvidence(env))return env.NODE_ENV!=='production'&&!env.LAST_BID_PUBLIC_ORIGIN&&!env.VERCEL;
      const result=await redisCommand(env,['EVAL',ADMIT,'2',...keys(lane),String(minuteLimit),String(minuteMs),String(creditLimit)],transport,signal);
      return result==='allowed'&&!signal.aborted;
    }catch{return false;}
  };
}
