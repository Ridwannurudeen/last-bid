import {pubkey} from '../../../src/core.ts';
import {redisCommand,type Env} from './evidence-store.ts';

// Redis TIME keeps the calendar authoritative across issuer instances. Each
// program has one ledger binding both days' totals to its commissioned limits.
const READ_LEDGER=`
local day = math.floor(now / 86400)
local fields = redis.call('HLEN', KEYS[1])
if fields ~= 8 or redis.call('PTTL', KEYS[1]) ~= -1 then return 'unavailable' end
local raw = redis.call('HMGET', KEYS[1], 'day', 'debit', 'new', 'nextDebit', 'nextNew', 'maxPrice', 'maxDebit', 'maxNew')
if raw[6] ~= ARGV[1] or raw[7] ~= ARGV[2] or raw[8] ~= ARGV[3] then return 'unavailable' end
local maxDebit, maxNew = tonumber(raw[7]), tonumber(raw[8])
local old = {}
for i = 1, 5 do
  if not raw[i] or (raw[i] ~= '0' and not string.match(raw[i], '^[1-9]%d*$')) then return 'unavailable' end
  old[i] = tonumber(raw[i])
  if not old[i] or old[i] > 9007199254740991 then return 'unavailable' end
end
if old[1] < 1 or old[1] > day or old[2] > maxDebit or old[3] > maxNew or old[4] > old[2] or old[5] > old[3]
  or (old[2] == 0 and old[3] ~= 0) or (old[4] == 0 and old[5] ~= 0) then return 'unavailable' end
local usedDebit, usedNew = 0, 0
local nextDebit, nextNew = 0, 0
if old[1] == day then
  usedDebit, usedNew, nextDebit, nextNew = old[2], old[3], old[4], old[5]
elseif old[1] == day - 1 then
  usedDebit, usedNew = old[4], old[5]
end
`;
const INITIALIZE=`
local now = tonumber(redis.call('TIME')[1])
if redis.call('EXISTS', KEYS[1]) == 0 then
  redis.call('HSET', KEYS[1], 'day', math.floor(now / 86400), 'debit', '0', 'new', '0', 'nextDebit', '0', 'nextNew', '0',
    'maxPrice', ARGV[1], 'maxDebit', ARGV[2], 'maxNew', ARGV[3])
  return 'initialized'
end
${READ_LEDGER}
return 'exists'
`;
const INSPECT=`
local now = tonumber(redis.call('TIME')[1])
${READ_LEDGER}
return {day, usedDebit, usedNew, nextDebit, nextNew}
`;
const VALIDATE_CHANGE=`
local now = tonumber(redis.call('TIME')[1])
${READ_LEDGER}
local debitLimit, mintLimit = tonumber(ARGV[5]), tonumber(ARGV[6])
if usedDebit > debitLimit or nextDebit > debitLimit or usedNew > mintLimit or nextNew > mintLimit then
  return 'below-reservations'
end
`;
const CHECK_CHANGE=VALIDATE_CHANGE+`
return {'checked', KEYS[1], ARGV[4], ARGV[5], ARGV[6], day, usedDebit, usedNew, nextDebit, nextNew}
`;
const APPLY_CHANGE=VALIDATE_CHANGE+`
redis.call('HSET', KEYS[1], 'day', day, 'debit', string.format('%.0f', usedDebit),
  'new', string.format('%.0f', usedNew), 'nextDebit', string.format('%.0f', nextDebit),
  'nextNew', string.format('%.0f', nextNew), 'maxPrice', ARGV[4], 'maxDebit', ARGV[5], 'maxNew', ARGV[6])
local policy = redis.call('HMGET', KEYS[1], 'maxPrice', 'maxDebit', 'maxNew')
return {'applied', KEYS[1], policy[1], policy[2], policy[3], day, usedDebit, usedNew, nextDebit, nextNew}
`;
const RESERVE=`
local now = tonumber(redis.call('TIME')[1])
local expiry = tonumber(ARGV[7])
if expiry < now or expiry > now + 600 then return 'unavailable' end
${READ_LEDGER}
local crosses = math.floor(expiry / 86400) > day
local price, debit, new = tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6])
if price > tonumber(raw[6]) or debit > maxDebit - usedDebit or new > maxNew - usedNew then return 'limited' end
if crosses then
  if debit > maxDebit - nextDebit or new > maxNew - nextNew then return 'limited' end
  nextDebit, nextNew = nextDebit + debit, nextNew + new
end
redis.call('HSET', KEYS[1], 'day', day, 'debit', string.format('%.0f', usedDebit + debit),
  'new', string.format('%.0f', usedNew + new), 'nextDebit', string.format('%.0f', nextDebit),
  'nextNew', string.format('%.0f', nextNew))
return 'reserved'
`;

const maxInteger=BigInt(Number.MAX_SAFE_INTEGER);
function limit(value:string|undefined){
  if(!value||!/^[1-9][0-9]{0,15}$/.test(value))return null;
  const parsed=BigInt(value);
  return parsed<=maxInteger?parsed:null;
}

export function treasuryLimits(env:Env=process.env){
  const price=limit(env.LAST_BID_MAX_SALE_PRICE_LAMPORTS);
  const debit=limit(env.LAST_BID_DAILY_TREASURY_DEBIT_LAMPORTS);
  const mints=limit(env.LAST_BID_DAILY_NEW_MINTS);
  return price&&debit&&mints&&price<=debit?{price,debit,mints}:null;
}

type Exposure={program:string,price:bigint,lamports:bigint,newMints:number,expiry:bigint};
type Reservation='reserved'|'limited'|'unavailable';
type Limits=NonNullable<ReturnType<typeof treasuryLimits>>;
const ledgerArgs=(program:string,limits:Limits)=>
  ['1','last-bid:v1:mainnet-budget:'+program,String(limits.price),String(limits.debit),String(limits.mints)];

function reservations(result:unknown,limits:Limits){
  if(!Array.isArray(result)||result.length!==5||result.some(n=>typeof n!=='number'||!Number.isSafeInteger(n)||n<0)||result[0]===0)
    return null;
  const [day,debit,mints,nextDebit,nextMints]=result as [number,number,number,number,number];
  if(debit>limits.debit||mints>limits.mints||nextDebit>debit||nextMints>mints||debit===0&&mints!==0||nextDebit===0&&nextMints!==0)
    return null;
  return {day,debit,mints,nextDebit,nextMints};
}

export async function inspectTreasuryLedger(program:string,signal:AbortSignal,env:Env=process.env,transport:typeof fetch=fetch){
  const limits=treasuryLimits(env);
  if(signal.aborted||!pubkey(program)||!limits)throw Error('Configure the approved Mainnet treasury policy and program.');
  const result:unknown=await redisCommand(env,['EVAL',INSPECT,...ledgerArgs(program,limits)],transport,signal);
  const totals=reservations(result,limits);
  if(signal.aborted||!totals)throw Error('Treasury ledger inspection is unavailable.');
  return totals;
}

export async function changeTreasuryPolicy(program:string,proposed:Limits,apply:boolean,signal:AbortSignal,env:Env=process.env,transport:typeof fetch=fetch){
  const limits=treasuryLimits(env);
  if(signal.aborted||!pubkey(program)||!limits)throw Error('Configure the approved Mainnet treasury policy and program.');
  const {price,debit,mints}=proposed;
  if(typeof apply!=='boolean'||[price,debit,mints].some(n=>typeof n!=='bigint'||n<=0n||n>maxInteger)||price>debit)
    throw Error('Invalid proposed treasury policy.');
  if(price===limits.price&&debit===limits.debit&&mints===limits.mints)throw Error('Proposed treasury policy is unchanged.');
  const args=ledgerArgs(program,limits);
  const target=[String(price),String(debit),String(mints)];
  const result:unknown=await redisCommand(env,['EVAL',apply?APPLY_CHANGE:CHECK_CHANGE,...args,...target],transport,signal);
  if(result==='below-reservations')throw Error('Proposed treasury limits are below active reservations.');
  const status:'checked'|'applied'=apply?'applied':'checked';
  const totals=Array.isArray(result)?reservations(result.slice(5),limits):null;
  if(signal.aborted||!Array.isArray(result)||result[0]!==status||result[1]!==args[1]||target.some((n,i)=>n!==result[i+2])||
    !totals||totals.debit>debit||totals.mints>mints)throw Error('Treasury policy change could not be verified.');
  return {status,...totals};
}

export async function initializeTreasuryLedger(program:string,signal:AbortSignal,env:Env=process.env,transport:typeof fetch=fetch){
  const limits=treasuryLimits(env);
  if(signal.aborted||!pubkey(program)||!limits)throw Error('Configure the approved Mainnet treasury policy and program.');
  const result=await redisCommand(env,['EVAL',INITIALIZE,...ledgerArgs(program,limits)],transport,signal);
  if(signal.aborted||result!=='initialized'&&result!=='exists')throw Error('Treasury ledger initialization could not be verified.');
  return result;
}

export async function reserveTreasury(exposure:Exposure,signal:AbortSignal,env:Env=process.env,transport:typeof fetch=fetch):Promise<Reservation>{
  const limits=treasuryLimits(env);
  const {program,price,lamports,newMints,expiry}=exposure;
  if(signal.aborted||!limits||!pubkey(program)||price<=0n||lamports<price||!Number.isSafeInteger(newMints)||newMints<0||expiry<=0n||expiry>maxInteger)
    return 'unavailable';
  if(price>limits.price||lamports>limits.debit||BigInt(newMints)>limits.mints)return 'limited';
  try{
    const result=await redisCommand(env,['EVAL',RESERVE,...ledgerArgs(program,limits),
      String(price),String(lamports),String(newMints),String(expiry)],transport,signal);
    if(signal.aborted)return 'unavailable';
    return result==='reserved'||result==='limited'?result:'unavailable';
  }catch{return 'unavailable';}
}
