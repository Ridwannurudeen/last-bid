import {base58Width,classify,hash,pubkey,raw,threshold,SOL} from './core.ts';

export interface IntendedAsset {wallet:string;mint:string;source:string;amount:string}
const lastMs=(observed:any,now:number)=> {
  const ms=typeof observed?.at==='string'?Date.parse(observed.at):NaN;
  return Number.isFinite(ms)&&ms<=now+2000&&ms>=now-90000;
};
const COINGECKO='https://pro-api.coingecko.com';
const exactSource=(value:unknown,origin:string,path:string,params:Record<string,string>)=>{
  if(typeof value!=='string')return false;
  try{
    const url=new URL(value),fields=Object.entries(params);
    return url.origin===origin&&url.pathname===path&&!url.username&&!url.password&&!url.hash&&
      url.searchParams.size===fields.length&&fields.every(([key,expected])=>url.searchParams.get(key)===expected);
  }
  catch{return false;}
};

// Pure pre-sign policy for subsequent integration. This never signs and is not exposed
// as an authorization endpoint. Inputs must be freshly collected by the server, not sent by a client.
export function reviewedSaleEvidence(e:any,expected:IntendedAsset,now=Date.now()){
  const asset=[expected.wallet,expected.mint,expected.source];
  if(!asset.every(pubkey)||!raw(expected.amount)||expected.amount==='0')return {accepted:false,reason:'invalid intended asset'};
  if(e?.schema!=='last-bid-evidence/1'||e.mode!=='mainnet-readonly'||!['wallet','mint','source','amount'].every(k=>e[k]===expected[k as keyof IntendedAsset]))return {accepted:false,reason:'asset scope mismatch'};
  if(!e.transfer||!e.quote||!e.pools||!e.trades||!e.purchase||classify(e)!=='eligible')return {accepted:false,reason:'unknown or disqualifying evidence'};
  if(![e.quote,e.pools,e.trades].every(x=>lastMs(x,now)))return {accepted:false,reason:'market evidence is stale'};
  if(!exactSource(e.quote.url,'https://api.jup.ag','/swap/v2/order',{inputMint:expected.mint,outputMint:SOL,amount:expected.amount})||
    (e.quote.kind==='no_route'?![200,400].includes(e.quote.status):e.quote.status!==200))return {accepted:false,reason:'Jupiter scope mismatch'};
  if(e.quote.kind==='dust'){
    const r=e.quote.price, check=Date.parse(r?.at??'');
    if(!exactSource(r?.url,COINGECKO,'/api/v3/simple/price',{ids:'solana',vs_currencies:'usd',include_last_updated_at:'true'})||
      !Number.isFinite(check)||check<now-600_000||check>now+10000||!raw(r.micros)||!raw(e.quote.outLamports)||!raw(e.quote.outMicros)||BigInt(r.micros)===0n||
      BigInt(e.quote.outLamports)*BigInt(r.micros)/1000000000n!==BigInt(e.quote.outMicros)||BigInt(e.quote.outMicros)>=threshold.dustMicros)return {accepted:false,reason:'SOL conversion or dust assertion mismatch'};
  }
  const root='/api/v3/onchain/networks/solana/tokens/'+expected.mint;
  const {observed,sources:poolSources}=e.pools;
  if(!Array.isArray(observed)||observed.length>8||observed.some(pool=>!pubkey(pool?.address)||!raw(pool.reserveMicros)||BigInt(pool.reserveMicros)>=threshold.poolMicros)||
    !Array.isArray(poolSources)||poolSources.length<(observed.length?2:1)||poolSources.length>Math.min(4,observed.length+1)||
    !poolSources.every((source,index)=>exactSource(source,COINGECKO,root+'/pools',{page:String(index+1)})))
    return {accepted:false,reason:'unverified CoinGecko pools'};
  const poolIds=observed.map(pool=>pool.address);
  const tradePaths=[root+'/trades',...poolIds.map((p:string)=>'/api/v3/onchain/networks/solana/pools/'+p+'/trades')];
  const latest=e.trades.latest===null?null:typeof e.trades.latest==='string'?Date.parse(e.trades.latest):NaN;
  const observedAt=Math.min(now,Date.parse(e.trades.at));
  if(new Set(poolIds).size!==poolIds.length||!Array.isArray(e.trades.sources)||e.trades.sources.length!==tradePaths.length||
    !tradePaths.every((path,index)=>exactSource(e.trades.sources[index],COINGECKO,path,{trading_period:'7d',include_anomalous:'true'}))||
    latest!==null&&(!Number.isFinite(latest)||latest>=observedAt-threshold.staleSecs*1000))
    return {accepted:false,reason:'unverified CoinGecko trades'};
  if(!['coingecko_trades','rpc_derived'].includes(e.purchase.source)||e.purchase.sourceAccount!==expected.source||
    !Array.isArray(e.purchase.signatures)||e.purchase.signatures.length===0||
    new Set(e.purchase.signatures).size!==e.purchase.signatures.length||!e.purchase.signatures.every((value:unknown)=>base58Width(value,64)))
    return {accepted:false,reason:'missing purchase proof'};
  if(e.thresholds?.dustMicros!==String(threshold.dustMicros)||e.thresholds?.poolMicros!==String(threshold.poolMicros)||e.thresholds?.staleSecs!==threshold.staleSecs)return {accepted:false,reason:'threshold policy mismatch'};
  return {accepted:true,evidenceHash:hash(e)};
}
