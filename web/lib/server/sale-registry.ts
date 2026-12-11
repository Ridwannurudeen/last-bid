import {pubkey,raw} from '../../../src/core.ts';
import {redisCommand,type Cluster,type Env} from './evidence-store.ts';

type Sale={saleId:string,wallet:string,mint:string,slot:string,signature:string,source:string,evidenceHash:string,conflict?:true};
export type SaleCheckpoint={cluster:Cluster,program:string,mint:string,start:bigint,slot:number,count:bigint};

// Each sale contributes one ID and one lexicographic membership, even when
// the wallet sells repeatedly. An interrupted write cannot attest completeness.
const CHECK=`
if redis.call('HEXISTS', KEYS[1], 'conflict') == 1 then return 'unverified' end
local fields = redis.call('HLEN', KEYS[1])
local count = redis.call('ZCARD', KEYS[2])
local first = redis.call('HGET', KEYS[1], 'first')
local last = redis.call('HGET', KEYS[1], 'last')
if fields ~= 0 or count ~= 0 then
  if fields ~= count + 2 or count == 0 or redis.call('ZCOUNT', KEYS[2], 0, 0) ~= count then return 'unverified' end
  if not first or not last or not string.match(first, '^[1-9]%d*$') or not string.match(last, '^[1-9]%d*$')
    or tonumber(first) > tonumber(last) then return 'unverified' end
end
`;
const STORE=`
local old = redis.call('HGET', KEYS[1], ARGV[1])
local member = redis.call('ZSCORE', KEYS[2], ARGV[2])
if ARGV[5] == 'conflict' or (old and (old ~= ARGV[3] or not member)) or (member and not old) then
  redis.call('HSET', KEYS[1], 'conflict', '1')
  return 'unverified'
end
`+CHECK+`
if old then return 'recorded' end
if not first or tonumber(first) > tonumber(ARGV[4]) then first = ARGV[4] end
if not last or tonumber(last) < tonumber(ARGV[4]) then last = ARGV[4] end
redis.call('HSET', KEYS[1], 'first', first, 'last', last, ARGV[1], ARGV[3])
redis.call('ZADD', KEYS[2], 0, ARGV[2])
return 'recorded'
`;
const LOOKUP=CHECK+`
if count ~= tonumber(ARGV[1]) or tonumber(first) < tonumber(ARGV[2]) or tonumber(last) > tonumber(ARGV[3]) then return 'unverified' end
local prefix = ARGV[4] .. ':'
local matches = redis.call('ZRANGEBYLEX', KEYS[2], '[' .. prefix, '(' .. ARGV[4] .. ';', 'LIMIT', 0, 1)
if #matches == 0 then return 'clear' end
return 'prior'
`;

function keys(cluster:Cluster,program:string,mint:string){
  const scope='last-bid:v1:sales:{'+cluster+':'+program+':'+mint+'}';
  return [scope+':records',scope+':sellers'];
}

export async function recordFinalizedSale(cluster:Cluster,program:string,sale:Sale,signal:AbortSignal,env:Env=process.env,transport:typeof fetch=fetch){
  const {saleId,wallet,mint,slot,signature,source,evidenceHash}=sale;
  if(signal.aborted||!pubkey(program)||!pubkey(mint)||!pubkey(wallet)||!pubkey(source)||!raw(saleId)||
    !raw(slot)||slot==='0'||!Number.isSafeInteger(Number(slot))||!/^[a-f0-9]{64}$/.test(evidenceHash)||
    !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature))return false;
  try{
    const result=await redisCommand(env,['EVAL',STORE,'2',...keys(cluster,program,mint),saleId,wallet+':'+saleId,
      [wallet,signature,source,slot,evidenceHash].join(':'),slot,sale.conflict?'conflict':'record'],transport,signal);
    return result==='recorded'&&!signal.aborted;
  }catch{return false;}
}

export async function indexedSeller(checkpoint:SaleCheckpoint,buyer:string,signal:AbortSignal,env:Env=process.env,transport:typeof fetch=fetch){
  const {cluster,program,mint,start,slot,count}=checkpoint;
  if(signal.aborted||!pubkey(program)||!pubkey(mint)||!pubkey(buyer)||!Number.isSafeInteger(slot)||start<=0n||
    start>BigInt(slot)||count<1n||count>BigInt(Number.MAX_SAFE_INTEGER))return 'unverified';
  try{
    const result=await redisCommand(env,['EVAL',LOOKUP,'2',...keys(cluster,program,mint),String(count),String(start),String(slot),buyer],transport,signal);
    return !signal.aborted&&(result==='prior'||result==='clear')?result:'unverified';
  }catch{return 'unverified';}
}
