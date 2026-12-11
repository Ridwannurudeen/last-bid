import {hash,pubkey,raw,SOL,threshold,TOKEN,TOKEN22} from '../../../src/core.ts';
import {parseIso} from '../../../src/report.ts';

const MAX_AGE_MS=10*60_000;
const MAX_MINTS=512;
const pro='https://pro-api.coingecko.com/api/v3/onchain/networks/solana';
const publicIndex='https://api.geckoterminal.com/api/v2/networks/solana';
const tradeQuery='/trades?trading_period=7d&include_anomalous=true';
const priceUrl='https://pro-api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true';
const object=(value:unknown):Record<string,unknown>=>
  value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const timestamp=(value:unknown)=>typeof value==='string'&&parseIso(value)!==null?value:null;

export function projectMintObservation(value:unknown){
  const {schema,mode,wallet,source,mint,amount,decimals,tokenProgram,checkedAt,transfer,quote,pools,trades}=object(value);
  const observedAt=timestamp(checkedAt);
  if(schema!=='last-bid-evidence/1'||mode!=='mainnet-readonly'||!pubkey(wallet)||!pubkey(source)||!pubkey(mint)||
    !raw(amount)||amount==='0'||typeof decimals!=='number'||!Number.isInteger(decimals)||decimals<0||decimals>255||
    tokenProgram!==TOKEN&&tokenProgram!==TOKEN22||!observedAt)return null;

  const q=object(quote), p=object(pools), t=object(trades), price=object(q.price);
  const exactQuote='https://api.jup.ag/swap/v2/order?'+new URLSearchParams({inputMint:mint,outputMint:SOL,amount});
  const quoteAt=q.url===exactQuote?timestamp(q.at):null;
  const priceAt=timestamp(price.at);
  const priced=quoteAt&&priceAt&&price.url===priceUrl&&Date.parse(priceAt)>=Date.parse(quoteAt)-600_000&&
    Date.parse(priceAt)<=Date.parse(quoteAt)+10_000&&q.status===200&&raw(q.outLamports)&&q.outLamports!=='0'&&
    raw(price.micros)&&price.micros!=='0'&&raw(q.outMicros)&&
    BigInt(q.outLamports)*BigInt(price.micros)/1_000_000_000n===BigInt(q.outMicros);
  let route:'unknown'|'no_route'|'sub_cent_route'|'sellable'='unknown';
  if(object(transfer).kind==='ok'){
    if(quoteAt&&q.kind==='no_route'&&(q.status===200||q.status===400))route='no_route';
    else if(priced&&q.kind==='dust'&&BigInt(q.outMicros as string)<threshold.dustMicros)route='sub_cent_route';
    else if(priced&&q.kind==='sellable'&&BigInt(q.outMicros as string)>=threshold.dustMicros)route='sellable';
  }

  const poolSources=Array.isArray(p.sources)&&p.sources.length>0&&p.sources.length<=4&&[pro,publicIndex].some(base=>
    (p.sources as unknown[]).every((url,i)=>url===base+'/tokens/'+mint+'/pools?page='+(i+1)))?p.sources as string[]:[];
  const poolsAt=poolSources.length?timestamp(p.at):null;
  const observed=Array.isArray(p.observed)?p.observed.map(object):null;
  const poolIds=observed?.map(pool=>pool.address)??[];
  const validPools=observed!==null&&poolsAt&&new Set(poolIds).size===poolIds.length&&
    observed.every(pool=>pubkey(pool.address)&&raw(pool.reserveMicros));
  const hasReserve=validPools&&observed.some(pool=>BigInt(pool.reserveMicros as string)>=threshold.poolMicros);
  const completeLow=validPools&&!hasReserve&&poolSources.length>=(observed.length?2:1)&&poolSources.length<=observed.length+1;
  const poolVerdict=p.kind==='low'&&completeLow?'low':p.kind==='live'&&hasReserve?'live':'unknown';
  const expectedTrades=[pro+'/tokens/'+mint+tradeQuery,...poolIds.filter(pubkey).map(id=>pro+'/pools/'+id+tradeQuery)];
  const activitySources=poolVerdict==='low'&&Array.isArray(t.sources)&&poolIds.length<=8&&
    t.sources.length===expectedTrades.length&&expectedTrades.every((url,i)=>url===(t.sources as unknown[])[i])?expectedTrades:[];
  const activityAt=activitySources.length?timestamp(t.at):null;
  const lastTradeAt=timestamp(t.latest);
  const recent=activityAt&&lastTradeAt&&t.kind==='recent'&&Date.parse(lastTradeAt)>=Date.parse(activityAt)-threshold.staleSecs*1000&&
    Date.parse(lastTradeAt)<=Date.parse(activityAt)+120_000;
  const stale=activityAt&&t.kind==='stale'&&(t.latest===null||
    lastTradeAt&&Date.parse(lastTradeAt)<Date.parse(activityAt)-threshold.staleSecs*1000);
  const pricedRoute=route==='sellable'||route==='sub_cent_route';
  const detail={schema:'last-bid-mint-market-feed/1',mint,observedAt,
    balance:{amountRaw:amount,decimals,tokenProgram},
    route:{verdict:route,observedAt:quoteAt,outLamports:pricedRoute?q.outLamports as string:null,outUsdMicros:pricedRoute?q.outMicros as string:null},
    pools:{verdict:poolVerdict,observedAt:poolsAt},
    activity:{verdict:recent?'recent':stale?'stale':'unknown',observedAt:activityAt,lastTradeAt:recent||stale?lastTradeAt:null},
    sourceUrls:[...(quoteAt?[exactQuote]:[]),...(pricedRoute?[priceUrl]:[]),...(poolsAt?poolSources:[]),...(activityAt?activitySources:[])],
    attribution:'Data by CoinGecko API'};
  return {...detail,observationHash:hash(detail)};
}

type Observation=NonNullable<ReturnType<typeof projectMintObservation>>;
// App Router may load the scan and feed through different bundles in one process.
const shared=globalThis as typeof globalThis & {lastBidMintObservations?:Map<string,Observation>};
const latest=shared.lastBidMintObservations??=new Map();

export function recordMintObservation(evidence:unknown){
  const observation=projectMintObservation(evidence);
  if(!observation)return;
  const existing=latest.get(observation.mint);
  if(existing&&Date.parse(existing.observedAt)>=Date.parse(observation.observedAt))return;
  latest.delete(observation.mint);
  if(latest.size>=MAX_MINTS)latest.delete(latest.keys().next().value!);
  latest.set(observation.mint,observation);
}

export function getMintObservation(mint:string,now=Date.now()){
  const observation=latest.get(mint);
  if(!observation)return null;
  const age=now-Date.parse(observation.observedAt);
  if(age< -2_000||age>MAX_AGE_MS){latest.delete(mint);return null;}
  return observation;
}
