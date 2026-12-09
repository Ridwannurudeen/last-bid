import {classify,hash,pubkey,raw,threshold,SOL} from './core.ts';

export interface IntendedAsset {wallet:string;mint:string;source:string;amount:string}
const lastMs=(observed:any,now:number)=> {
  const ms=typeof observed?.at==='string'?Date.parse(observed.at):NaN;
  return Number.isFinite(ms)&&ms<=now+2000&&ms>=now-90000;
};
const trustedCoinGecko=(urls:unknown,expected:string|string[])=>Array.isArray(urls)&&urls.length>0&&urls.every(x=>{
  try{const u=new URL(x);return u.protocol==='https:'&&u.hostname==='pro-api.coingecko.com'&&(Array.isArray(expected)?expected.includes(u.pathname):u.pathname===expected)&&!u.username&&!u.password&&!u.port;}
  catch{return false;}
});

// Pure pre-sign policy for subsequent integration. This never signs and is not exposed
// as an authorization endpoint. Inputs must be freshly collected by the server, not sent by a client.
export function reviewedSaleEvidence(e:any,expected:IntendedAsset,now=Date.now()){
  const asset=[expected.wallet,expected.mint,expected.source];
  if(!asset.every(pubkey)||!raw(expected.amount)||expected.amount==='0')return {accepted:false,reason:'invalid intended asset'};
  if(e?.schema!=='last-bid-evidence/1'||e.mode!=='mainnet-readonly'||!['wallet','mint','source','amount'].every(k=>e[k]===expected[k as keyof IntendedAsset]))return {accepted:false,reason:'asset scope mismatch'};
  if(!e.transfer||!e.quote||!e.pools||!e.trades||!e.purchase||classify(e)!=='eligible')return {accepted:false,reason:'unknown or disqualifying evidence'};
  if(![e.quote,e.pools,e.trades].every(x=>lastMs(x,now)))return {accepted:false,reason:'market evidence is stale'};
  let q:URL;try{q=new URL(e.quote.url);}catch{return {accepted:false,reason:'Jupiter source missing'};}
  if(q.protocol!=='https:'||q.hostname!=='api.jup.ag'||q.pathname!=='/swap/v2/order'||q.username||q.password||q.port||q.searchParams.get('inputMint')!==expected.mint||q.searchParams.get('outputMint')!==SOL||q.searchParams.get('amount')!==expected.amount||q.searchParams.has('taker'))return {accepted:false,reason:'Jupiter scope mismatch'};
  if(e.quote.kind==='dust'){
    const r=e.quote.price, check=Date.parse(r?.at??'');
    let priced:URL;try{priced=new URL(r.url);}catch{return {accepted:false,reason:'SOL conversion missing'};}
    if(priced.protocol!=='https:'||priced.hostname!=='pro-api.coingecko.com'||priced.pathname!=='/api/v3/simple/price'||priced.searchParams.get('ids')!=='solana'||!Number.isFinite(check)||check<now-600_000||check>now+10000||!raw(r.micros)||!raw(e.quote.outLamports)||!raw(e.quote.outMicros)||BigInt(r.micros)===0n||
      BigInt(e.quote.outLamports)*BigInt(r.micros)/1000000000n!==BigInt(e.quote.outMicros)||BigInt(e.quote.outMicros)>=threshold.dustMicros)return {accepted:false,reason:'SOL conversion or dust assertion mismatch'};
  }
  const root='/api/v3/onchain/networks/solana/tokens/'+expected.mint;
  const poolIds=Array.isArray(e.pools.observed)?e.pools.observed.map((p:any)=>p.address):[];
  const tradePaths=[root+'/trades',...poolIds.map((p:string)=>'/api/v3/onchain/networks/solana/pools/'+p+'/trades')];
  if(!poolIds.every(pubkey)||!trustedCoinGecko(e.pools.sources,root+'/pools')||!trustedCoinGecko(e.trades.sources,tradePaths)||
    tradePaths.some(path=>!e.trades.sources.some((x:string)=>new URL(x).pathname===path)))return {accepted:false,reason:'unverified CoinGecko source'};
  if(!['coingecko_trades','rpc_derived'].includes(e.purchase.source)||!Array.isArray(e.purchase.signatures)||!e.purchase.signatures.length)return {accepted:false,reason:'missing purchase proof'};
  if(e.thresholds?.dustMicros!==String(threshold.dustMicros)||e.thresholds?.poolMicros!==String(threshold.poolMicros)||e.thresholds?.staleSecs!==threshold.staleSecs)return {accepted:false,reason:'threshold policy mismatch'};
  return {accepted:true,evidenceHash:hash(e)};
}
