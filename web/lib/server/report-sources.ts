import {micros,pubkey,raw} from '../../../src/core.ts';
import {fetchCoinHistory,indexedRows,units,walletTradeWindows} from '../../../src/history.ts';
import {Net} from '../../../src/providers.ts';
import {parseIso,receiptLots,verifiedEvidence} from '../../../src/report.ts';
import type {Currency,ChainReceipt,DisposalReceipt,EstimateBasisInput,RefPrice} from '../../../src/report.ts';
import {coingeckoBudget} from './coingecko-budget.ts';

const HOST='https://pro-api.coingecko.com/api/v3';
const HOUR=3_600_000;
const DAY=24*HOUR;
const MAX_AGE=90*60_000;
type Candle={at:string;open:number;high:number;low:number;close:number;volume:number};
type Fetcher=(u:string,i:RequestInit)=>Promise<Response>;
export type WalletEstimate=EstimateBasisInput&{allocations:{signature:string;amount:string}[]};
const cache=new Map<string,{at:number;body:unknown}>();
const budget=coingeckoBudget('preview');

// Select the latest observed reference at or before the on-chain sale time.
// Never interpolate a future point or substitute today's price.
export function selectPrice(body:any,url:string,at:number,maxAge=MAX_AGE):RefPrice|null{
  if(!Array.isArray(body?.prices)||!Number.isSafeInteger(at))return null;
  let best:number|null=null,bestPrice:bigint|null=null,conflict=false;
  for(const p of body.prices){
    if(!Array.isArray(p)||p.length!==2||!Number.isSafeInteger(p[0])||p[0]>at||p[0]<at-maxAge)continue;
    const val=micros(p[1]);
    if(val===null||val<=0n)continue;
    if(best===null||p[0]>best){best=p[0];bestPrice=val;conflict=false;}
    else if(p[0]===best&&val!==bestPrice)conflict=true;
  }
  return best===null||conflict?null:{at:new Date(best).toISOString(),priceMicros:String(bestPrice),url};
}
export function poolCandles(body:any,mint:string,soldAt:number):Candle[]|null{
  if(![body?.meta?.base?.address,body?.meta?.quote?.address].includes(mint))return null;
  const list=body?.data?.attributes?.ohlcv_list;
  if(!Array.isArray(list)||list.length>1000)return null;
  const buckets=new Map<number,Candle>();
  for(const row of list) {
    if(!Array.isArray(row)||row.length!==6)continue;
    const [t,open,high,low,close,volume]=row;
    if(!row.every(n=>typeof n==='number'&&Number.isFinite(n))||!Number.isSafeInteger(t)||t<0||t*1000+DAY>soldAt||
      t%86400!==0||low<=0||low>Math.min(open,close)||high<Math.max(open,close)||volume<=0)continue;
    if(buckets.has(t))return null;
    buckets.set(t,{at:new Date(t*1000).toISOString(),open,high,low,close,volume});
  }
  return Array.from(buckets).sort(([a],[b])=>a-b).map(([,v])=>v);
}
export class MarketSources{
  private readonly key:string|undefined; private readonly fetcher:Fetcher;
  private readonly admit:(signal:AbortSignal)=>Promise<boolean>;
  private readonly requestSignal?:AbortSignal;
  private readonly deadline=Date.now()+18_000; private budget=23;
  private readonly walletHistories=new Map<string,Promise<Awaited<ReturnType<typeof fetchCoinHistory>>>>();
  private readonly localCache=new Map<string,Promise<{url:string;body:unknown}>>();
  constructor(key=process.env.COINGECKO_API_KEY,fetcher:Fetcher=fetch,admit=budget,requestSignal?:AbortSignal){
    this.key=key;this.fetcher=fetcher;this.admit=admit;this.requestSignal=requestSignal;
  }
  private signal(maxMs:number){
    const timeout=AbortSignal.timeout(Math.min(maxMs,Math.max(1,this.deadline-Date.now())));
    return this.requestSignal?AbortSignal.any([this.requestSignal,timeout]):timeout;
  }
  private get(path:string,params:Record<string,string>){
    const url=HOST+path+'?'+new URLSearchParams(params);
    const inflight=this.localCache.get(url);
    if(inflight)return inflight;
    const run=(async()=>{
      const prior=this.fetcher===fetch?cache.get(url):undefined;
      if(prior&&Date.now()-prior.at<5*60_000)return {url,body:prior.body};
      if(!this.key||this.budget--<=0||this.deadline<=Date.now()||this.requestSignal?.aborted)return {url,body:null};
      try{
        const signal=this.signal(4500);
        if(!await this.admit(signal))return {url,body:null};
        const r=await this.fetcher(url,{headers:{'x-cg-pro-api-key':this.key},redirect:'error',cache:'no-store',signal});
        if(!r.ok)return {url,body:null};
        const body=await r.json();
        if(this.fetcher===fetch){
          if(cache.size>=96)cache.delete(cache.keys().next().value!);
          cache.set(url,{at:Date.now(),body});
        }
        return {url,body};
      }catch{return {url,body:null};}
    })();
    this.localCache.set(url,run);
    return run;
  }
  async settle(at:number,currency:Currency){
    if(!Number.isSafeInteger(at))return null;
    const hourBucket=Math.floor(at/HOUR)*HOUR;
    const from=String(Math.floor((hourBucket-5*HOUR)/1000));
    const to=String(Math.floor(hourBucket/1000));
    const r=await this.get('/coins/solana/market_chart/range',{vs_currency:currency,from,to,interval:'hourly'});
    return selectPrice(r.body,r.url,at);
  }
  async dayFx(day:string,currency:Currency){
    const at=parseIso(day+'T00:00:00Z');
    if(at===null||currency==='usd')return null;
    const [usd,selected]=await Promise.all([this.settle(at,'usd'),this.settle(at,currency)]);
    return usd&&selected&&usd.at===selected.at?{usd,selected}:null;
  }
  async walletEstimate(r:DisposalReceipt,decimals:number|null,currency:Currency,otherDisposals:DisposalReceipt[]=[]):Promise<WalletEstimate|null>{
    if(!this.key||decimals===null||!Number.isInteger(decimals)||decimals<0||decimals>18||this.deadline<=Date.now()||this.requestSignal?.aborted)return null;
    const disposalAt=parseIso(r.kind==='jupiter-exit'?r.swap.at:r.burn.at);
    if(disposalAt===null)return null;
    const historyKey=r.wallet+':'+disposalAt;
    let pending=this.walletHistories.get(historyKey);
    if(!pending){
      const signal=this.signal(10_000);
      const net=new Net({COINGECKO_API_KEY:this.key},this.fetcher as typeof fetch,signal,this.admit);
      pending=fetchCoinHistory(net,r.wallet,3,disposalAt).catch(()=>({complete:false,trades:[],pnl:'unavailable',sources:[],coverage:[]}));
      this.walletHistories.set(historyKey,pending);
    }
    const h=await pending;
    if(!h.complete)return null;
    const disposalSig=r.kind==='jupiter-exit'?r.swapSignature:r.signature;
    const priorTrades=[];
    for(const trade of h.trades){
      if(trade.tx_hash===r.signature||trade.tx_hash===disposalSig||
        (trade.from_token_address!==r.mint&&trade.to_token_address!==r.mint))continue;
      const at=Date.parse(trade.block_timestamp);
      if(!Number.isSafeInteger(at)||at===disposalAt)return null;
      if(at<disposalAt)priorTrades.push(trade);
    }
    const historyStart=Date.parse(walletTradeWindows(disposalAt,3)[2].from+'Z');
    const finalizedOutflows=[];
    for(const other of otherDisposals){
      const at=parseIso(other.kind==='jupiter-exit'?other.swap.at:other.burn.at);
      if(at===null||at===disposalAt)return null;
      if(at<historyStart||at>disposalAt)continue;
      const signature=other.kind==='jupiter-exit'?other.swapSignature:other.signature;
      const indexed=priorTrades.filter(trade=>trade.tx_hash===signature);
      if(indexed.length){
        // The finalized receipt and index describe one disposal. Count it once.
        const [trade]=indexed;
        if(indexed.length!==1||trade.from_token_address!==r.mint||Date.parse(trade.block_timestamp)!==at||
          units(trade.from_token_amount,decimals)!==BigInt(other.amount))return null;
      }else finalizedOutflows.push({signature,ts:at,delta:-BigInt(other.amount)});
    }
    const rows=indexedRows({...h,trades:priorTrades},r.wallet,{mint:r.mint,decimals},BigInt(r.amount),finalizedOutflows);
    const est=rows.walletEstimate;
    if(!est.costMicros||!raw(est.costMicros)||est.costMicros==='0')return null;
    const acquiredAt=est.lotDates.length===1?est.lotDates[0].slice(0,10):null;
    const allocations=est.lots.map(({signature,amount})=>({signature,amount}));
    if(currency==='usd')return {usdMicros:est.costMicros,acquiredAt,allocations};
    if(!acquiredAt)return null;
    const fx=await this.dayFx(acquiredAt,currency);
    if(!fx)return null;
    const converted=String(BigInt(est.costMicros)*BigInt(fx.selected.priceMicros)/BigInt(fx.usd.priceMicros));
    if(!raw(converted)||converted==='0')return null;
    return {usdMicros:est.costMicros,acquiredAt,currency,micros:converted,allocations};
  }
  async pool(receipt:ChainReceipt,evidence:any,lots:ReturnType<typeof receiptLots>){
    const lotPool=lots.map(l=>l.pool).find(pubkey);
    const observed=evidence?.pools?.observed;
    const pool=lotPool??(Array.isArray(observed)?observed.map(p=>p?.address).find(pubkey):null);
    if(!pubkey(pool))return {status:'unavailable',note:'No exact pool address in canonical evidence.'};
    const soldAt=parseIso(receipt.soldAt);
    if(soldAt===null)return {status:'unavailable',note:'The disposal timestamp is unknown.'};
    const candlesAt=(address:string,at:number,limit:string)=>this.get('/onchain/networks/solana/pools/'+address+'/ohlcv/day',
      {aggregate:'1',before_timestamp:String(Math.floor(at/1000)),limit,currency:'usd',token:receipt.mint,include_empty_intervals:'false'});
    const r=await candlesAt(pool,soldAt-DAY,'180');
    const candles=(poolCandles(r.body,receipt.mint,soldAt)??[]).slice(-180);
    const highest=candles.length?candles.reduce((a,x)=>x.high>a.high?x:a):null;
    const additional=new Map<string,Promise<{candle:Candle|null;url:string|null}>>();
    const acquisition=await Promise.all(lots.filter(x=>x.acquiredAt).map(async l=>{
      const address=l.pool??pool, day=l.acquiredAt!.slice(0,10), start=parseIso(day+'T00:00:00Z');
      const nearby=address===pool?candles.find(x=>x.at.slice(0,10)===day):null;
      if(nearby)return {acquiredAt:l.acquiredAt,pool:address,dayCandle:nearby,url:r.url};
      if(start===null||start+DAY>soldAt)return {acquiredAt:l.acquiredAt,pool:address,dayCandle:null,url:null};
      const cacheKey=address+':'+day;
      let pending=additional.get(cacheKey);
      if(!pending&&additional.size<3){
        pending=candlesAt(address,start+DAY-1000,'1').then(res=>({
          candle:poolCandles(res.body,receipt.mint,soldAt)?.find(x=>x.at.slice(0,10)===day)??null,url:res.url}));
        additional.set(cacheKey,pending);
      }
      const result=pending?await pending:null;
      // Daily OHLCV may include other transactions after the acquisition during that same UTC day.
      return {acquiredAt:l.acquiredAt,pool:address,dayCandle:result?.candle??null,url:result?.url??null};
    }));
    return {status:candles.length?'observed':'unavailable',pool,mint:receipt.mint,url:r.url,currency:'usd',
      windowStart:candles[0]?.at??null,windowEnd:candles.at(-1)?.at??null,highestObserved:highest,lastObserved:candles.at(-1)??null,
      acquisition,candles,note:'The peak and last marks belong to one named pool. Acquisition context may use its independently recorded pool. A bounded sample is not a lifetime high, exact purchase price, current liquidity or proof of token death.'};

  }
}

export async function referenceInputs(receipt:ChainReceipt,data:any,market:MarketSources,currency:Currency) {
  if(receipt.cluster==='devnet')return {evidence:verifiedEvidence(receipt,data),price:null,fx:new Map(),marketContext:null};
  const evidence=verifiedEvidence(receipt,data), lots=receiptLots(evidence,receipt);
  const at=parseIso(receipt.soldAt);
  const days=currency==='usd'?[]:[...new Set(lots.filter(x=>x.acquiredAt&&x.costMicros!==null).map(x=>x.acquiredAt!.slice(0,10)))].slice(0,4);
  const [price,marketContext,entries]=await Promise.all([
    at===null?Promise.resolve(null):market.settle(at,currency),
    market.pool(receipt,evidence,lots),
    Promise.all(days.map(async d=>[d,await market.dayFx(d,currency)] as const)),
  ]);
  const fx=new Map(entries.flatMap(([k,v])=>v?[[k,v] as const]:[]));
  return {evidence,price,fx,marketContext};
}
