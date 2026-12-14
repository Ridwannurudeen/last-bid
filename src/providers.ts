import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {SOL,USDC,TOKEN,TOKEN22,raw,micros,threshold,pubkey} from './core.ts';
const now=()=>new Date().toISOString();
const paused=(n:number)=>new Promise(r=>setTimeout(r,n));
const absolute=(base:string,path:string,params:Record<string,string>)=>base+path+'?'+new URLSearchParams(params);
const sourceCache=new Map<string,{until:number,value:any}>();
const metadataMintExtensions=new Set(['metadataPointer','tokenMetadata']);
const accountExtensions=new Set(['immutableOwner']);
const numberSource=Symbol('JSON number source');
const exactFields=['price_usd','total_reserve_in_usd','h24'];
function decimal(value:unknown){
  if(typeof value!=='string')return null;
  const m=/^(\d{1,256})(?:\.(\d{1,256}))?(?:e([+-]?\d{1,3}))?$/i.exec(value);
  if(!m)return null;
  const fraction=m[2]??'',coefficient=BigInt(m[1]+fraction),scale=BigInt(fraction.length)-BigInt(m[3]??0);
  return scale<0n?{coefficient:coefficient*10n**(-scale),scale:0n}:{coefficient,scale};
}
function decimalText(value:unknown){
  const text=typeof value==='object'&&value!==null&&numberSource in value?value[numberSource]:value;
  return typeof text==='string'&&decimal(text)?text:null;
}
function formatDecimal(coefficient:bigint,scale:bigint){
  if(scale===0n)return String(coefficient);
  const digits=String(coefficient).padStart(Number(scale)+1,'0'),split=digits.length-Number(scale);
  const fraction=digits.slice(split).replace(/0+$/,'');
  return digits.slice(0,split)+(fraction?'.'+fraction:'');
}
type SpotRate={source:'coingecko';usd:string;at:string;url:string};
type ScanQuote={kind:string;reason?:string;at?:string;url?:string;status?:number;outLamports?:string;outMicros?:string;
  price?:{micros:string;at:string;url:string};solUsdRate?:SpotRate};
function extensionNames(value:unknown):string[]|null {
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.some(x=>!x||typeof x.extension!=='string'||!x.extension))return null;
  const names=value.map(x=>x.extension as string);
  return new Set(names).size===names.length?names:null;
}
export class Net {
  credentials=false;
  rpcUrl:string;
  headers:Record<string,string>;
  jup:Record<string,string>;
  request:typeof fetch;
  signal?:AbortSignal;
  spacing:number;
  nextQuote=0;
  cacheScope:string|null;
  price:(SpotRate&{micros:string})|null=null;
  private allowProRequest?:(signal:AbortSignal)=>Promise<boolean>;
  private allowUpstreamRequest?:(kind:'rpc'|'jupiter',signal:AbortSignal,destination:string)=>Promise<boolean>;
  constructor(env:Record<string,string|undefined>=process.env,request=fetch,signal?:AbortSignal,
    allowProRequest?:(signal:AbortSignal)=>Promise<boolean>,allowUpstreamRequest?:Net['allowUpstreamRequest']) {
    this.credentials=Boolean(env.COINGECKO_API_KEY);
    this.rpcUrl=env.RPC_URL||'https://api.mainnet-beta.solana.com';
    this.headers=env.COINGECKO_API_KEY?{'x-cg-pro-api-key':env.COINGECKO_API_KEY}:{};
    this.jup=env.JUPITER_API_KEY?{'x-api-key':env.JUPITER_API_KEY}:{};
    this.request=request;this.signal=signal;this.allowProRequest=allowProRequest;
    this.allowUpstreamRequest=allowUpstreamRequest;
    const p=Number(env.LAST_BID_JUPITER_MIN_SPACING_MS??0);
    this.spacing=Number.isFinite(p)?Math.min(10000,Math.max(0,p)):0;
    this.cacheScope=request===fetch?createHash('sha256').update(env.COINGECKO_API_KEY||'public-gt').digest('hex'):null;
  }
  async json(url:string,opts:RequestInit={},exactNumbers?:readonly string[]) {
    try {
      const timeout=AbortSignal.timeout(8500);
      const signal=this.signal?AbortSignal.any([this.signal,timeout]):timeout;
      const pro=url.startsWith('https://pro-api.coingecko.com/');
      const upstream=url===this.rpcUrl?'rpc':url.startsWith('https://api.jup.ag/')?'jupiter':null;
      if(pro&&this.allowProRequest&&!await this.allowProRequest(signal))return {status:429,payload:null,at:now()};
      if(upstream&&this.allowUpstreamRequest&&!await this.allowUpstreamRequest(upstream,signal,url))return {status:429,payload:null,at:now()};
      const r=await this.request(url,{cache:'no-store',...opts,...(pro||upstream?{redirect:'error' as const}:{}),signal});
      const payload=exactNumbers?r.text().then(text=>JSON.parse(text,(key,value:unknown,context?:{source:string})=>
        typeof value==='number'&&context&&exactNumbers.includes(key)?{[numberSource]:context.source}:value)):r.json();
      return {status:r.status,payload:await payload.catch(()=>null),at:now()};
    } catch {return {status:0,payload:null,at:now()};}
  }
  async rpc(method:string,params:any[]) {
    const source=new URL(this.rpcUrl).origin;
    for(let i=0;i<2;i++){
      this.signal?.throwIfAborted();
      const r=await this.json(this.rpcUrl,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
      this.signal?.throwIfAborted();
      if(r.status===200&&r.payload&&Object.hasOwn(r.payload,'result'))return r.payload.result;
      if(r.status!==429&&r.status!==503&&r.status!==0)break;
      if(i===0)await delay(500,undefined,{signal:this.signal});
    }
    throw Error('RPC '+method+' unavailable ('+source+')');
  }
  cg(path:string,params:Record<string,string>={},publicFallback=false,exactNumbers?:readonly string[]) {
    const gt=publicFallback&&!this.credentials;
    const url=absolute(gt?'https://api.geckoterminal.com/api/v2':'https://pro-api.coingecko.com/api/v3', (gt?'':'/onchain')+path,params);
    return this.json(url,{headers:gt?{}:this.headers},exactNumbers).then(r=>({...r,url}));
  }
  async pace(){
    if(!this.spacing)return;
    const now=Date.now(),fire=Math.max(now,this.nextQuote);
    this.nextQuote=fire+this.spacing;
    if(fire>now)await paused(fire-now);
  }
  async quoteUSDC(mint:string,amount:string) {
    await this.pace();
    const url=absolute('https://api.jup.ag','/swap/v2/order',{inputMint:mint,outputMint:USDC,amount});
    return parseQuote(await this.json(url,{headers:this.jup}),mint,amount,url);
  }
  async solUsd(publicDiagnostic=false){
    if(!this.credentials&&!publicDiagnostic)return null;
    if(this.price&&Date.now()-Date.parse(this.price.at)<60000)return this.price;
    const url=absolute(this.credentials?'https://pro-api.coingecko.com':'https://api.coingecko.com','/api/v3/simple/price',{ids:'solana',vs_currencies:'usd',include_last_updated_at:'true'});
    const r=await this.json(url,{headers:this.headers},['usd']);
    const c=r.payload?.solana,usd=decimalText(c?.usd),value=decimal(usd);
    if(!this.credentials&&typeof c?.usd==='string')return null;
    const ts=c?.last_updated_at;
    if(r.status!==200||!usd||!value||!value.coefficient||!Number.isSafeInteger(ts)||ts*1000<Date.now()-10*60*1000||ts*1000>Date.now()+10000)return null;
    this.price={source:'coingecko',usd,micros:String(value.coefficient*1000000n/10n**value.scale),url,at:new Date(ts*1000).toISOString()};
    return this.price;
  }
  async quote(mint:string,amount:string,publicDiagnostic=false,displayEvidence=false):Promise<ScanQuote> {
    await this.pace();
    const url=absolute('https://api.jup.ag','/swap/v2/order',{inputMint:mint,outputMint:SOL,amount});
    const r=await this.json(url,{headers:this.jup});
    const route=parseRoute(r,mint,SOL,amount,url);
    if(route.kind!=='quoted')return route;
    const rate=await this.solUsd(publicDiagnostic||displayEvidence);
    const display=displayEvidence&&rate?{solUsdRate:{source:rate.source,usd:rate.usd,at:rate.at,url:rate.url}}:{};
    const bid={outLamports:route.outAmount,url,at:r.at,status:r.status,...display};
    if(!rate||rate.micros==='0'||!this.credentials&&!publicDiagnostic)
      return {kind:'unknown',reason:'Jupiter returned a SOL route, but a fresh CoinGecko SOL/USD conversion is unavailable.',...bid};
    const price={micros:rate.micros,url:rate.url,at:rate.at};
    const outMicros=BigInt(route.outAmount)*BigInt(price.micros)/1000000000n;
    return {kind:outMicros<threshold.dustMicros?'dust':'sellable',outMicros:String(outMicros),price,...bid};
  }
  private parseTokenMarket(data:any,mint:string,url:string,at:string,status:number){
    const source=this.credentials?'coingecko' as const:'geckoterminal' as const;
    const a=data?.attributes;
    const available=status===200&&data?.id==='solana_'+mint&&data?.type==='token'&&a?.address===mint;
    const timestamp=available?a.last_trade_timestamp:null;
    const seconds=typeof timestamp==='string'&&/^\d{1,12}$/.test(timestamp)?Number(timestamp):timestamp;
    const lastTradeAt=Number.isSafeInteger(seconds)&&seconds>0&&seconds*1000<=Date.parse(at)+120000?new Date(seconds*1000).toISOString():null;
    return {available,source,url,at,status,priceUsd:available?decimalText(a.price_usd):null,
      indexedPoolReservesUsd:available?decimalText(a.total_reserve_in_usd):null,
      volume24hUsd:available?decimalText(a.volume_usd?.h24):null,lastTradeAt};
  }
  async tokenMarket(mint:string) {
    const r=await this.cg('/networks/solana/tokens/'+mint,{},true,exactFields);
    return this.parseTokenMarket(r.payload?.data,mint,r.url,r.at,r.status);
  }
  async tokenMarkets(mints:string[]) {
    const unique=[...new Set(mints.filter(pubkey))];
    const out=new Map<string,Awaited<ReturnType<Net['tokenMarket']>>>();
    if(!unique.length)return out;
    if(unique.length===1){
      out.set(unique[0],await this.tokenMarket(unique[0]));
      return out;
    }
    for(let i=0;i<unique.length;i+=30){
      const chunk=unique.slice(i,i+30);
      const r=await this.cg('/networks/solana/tokens/multi/'+chunk.join(','),{},true,exactFields);
      const list=r.status===200&&Array.isArray(r.payload?.data)?r.payload.data:[];
      for(const item of list){
        const addr=item?.attributes?.address;
        if(typeof addr==='string'&&chunk.includes(addr)&&!out.has(addr)){
          const parsed=this.parseTokenMarket(item,addr,r.url,r.at,r.status);
          if(parsed.available)out.set(addr,parsed);
        }
      }
      for(const mint of chunk){
        if(!out.has(mint))out.set(mint,await this.tokenMarket(mint));
      }
    }
    return out;
  }
  async accounts(wallet:string) {
    const sets=await Promise.all([TOKEN,TOKEN22].map(async program=>{
      const r=await this.rpc('getTokenAccountsByOwner',[wallet,{programId:program},{encoding:'jsonParsed',commitment:'finalized'}]);
      if(!Array.isArray(r?.value))throw Error('Missing token account inventory');
      return r.value.map((x:any)=>{
        const i=x?.account?.data?.parsed?.info;
        if(!pubkey(x?.pubkey)||!pubkey(i?.mint)||i?.owner!==wallet||x.account.owner!==program||!raw(i?.tokenAmount?.amount))throw Error('Malformed token account inventory');
        return {address:x.pubkey,mint:i.mint,amount:i.tokenAmount.amount,decimals:i.tokenAmount.decimals,program,state:i.state,delegate:i.delegate??null,closeAuthority:i.closeAuthority??null,lamports:x.account.lamports,tokenExtensions:extensionNames(i.extensions)};
      });}));
    return sets.flat().filter(x=>BigInt(x.amount)>0n);
  }
  async transfer(a:any,wallet:string) {
    if(a.state!=='initialized'||a.mint===SOL||a.delegate|| (a.closeAuthority&&a.closeAuthority!==wallet))return {kind:'blocked',reason:'Frozen, delegated, wrapped SOL, or separately controlled close authority'};
    if(a.program===TOKEN)return {kind:'ok'};
    if(a.program!==TOKEN22)return {kind:'unknown',reason:'Unsupported token program'};
    if(a.tokenExtensions===null)return {kind:'unknown',reason:'Token-2022 account extensions could not be decoded'};
    if((a.tokenExtensions??[]).some((name:string)=>!accountExtensions.has(name)))return {kind:'blocked',reason:'Token-2022 account has unsupported extensions'};
    try{
      const m=await this.rpc('getAccountInfo',[a.mint,{encoding:'jsonParsed',commitment:'finalized'}]); const e=m?.value?.data?.parsed?.info;
      if(!e||m.value.owner!==TOKEN22)return {kind:'unknown',reason:'Token-2022 mint unavailable'};
      const names=extensionNames(e.extensions);
      if(names===null)return {kind:'unknown',reason:'Token-2022 mint extensions could not be decoded'};
      return names.some(name=>!metadataMintExtensions.has(name))
        ?{kind:'blocked',reason:'Token-2022 mint has unsupported extensions',extensions:names}
        :{kind:'ok',extensions:names};
    } catch {return {kind:'unknown',reason:'Token-2022 mint unavailable'};}
  }
  async marketCache(key:string,lookup:()=>Promise<any>){
    const k=this.cacheScope?this.cacheScope+'|'+key:null;
    const current=k?sourceCache.get(k):null;
    if(current&&current.until>Date.now())return current.value;
    const value=await lookup();
    if(k&&value.kind!=='unknown'){
      if(sourceCache.size>=256)sourceCache.delete(sourceCache.keys().next().value!);
      sourceCache.set(k,{until:Date.now()+20000,value});
    }
    return value;
  }
  async pools(mint:string){return this.marketCache('pools:'+mint,()=>this.fetchPools(mint));}
  async fetchPools(mint:string) {
    const observed:any[]=[]; const seen=new Set<string>(); const sources:string[]=[];
    for(let page=1; page<=4;page++) {
      const r=await this.cg('/networks/solana/tokens/'+mint+'/pools',{page:String(page)},true);
      sources.push(r.url);
      if(r.status!==200||!Array.isArray(r.payload?.data))return {kind:'unknown',reason:'Pool index unavailable (HTTP '+r.status+')',sources};
      if(!r.payload.data.length)return {kind:'low',observed,sources,at:r.at};
      for(const row of r.payload.data){
        const id=row?.attributes?.address, pair=row?.relationships;
        const matches=[pair?.base_token?.data?.id,pair?.quote_token?.data?.id].includes('solana_'+mint);
        const reserve=micros(row?.attributes?.reserve_in_usd);
        if(!pubkey(id)||!matches||seen.has(id)||reserve===null)return {kind:'unknown',reason:'Pool identity, pagination or reserve data unverified',sources};
        seen.add(id); observed.push({address:id,reserveMicros:String(reserve)});
        if(reserve>=threshold.poolMicros)return {kind:'live',observed,sources,at:r.at};
      }
    }
    return {kind:'unknown',reason:'Pool pagination limit reached',observed,sources};
  }
  async trades(mint:string,clock=Date.now(),poolIds:string[]=[]){
    return this.marketCache('trades:'+mint+':'+poolIds.join(','),()=>this.fetchTrades(mint,clock,poolIds));
  }
  async fetchTrades(mint:string,clock=Date.now(),poolIds:string[]=[]) {
    if(!this.credentials)return {kind:'unknown',reason:'Public GeckoTerminal feed cannot verify seven days of trade history'};
    if(poolIds.length>8||poolIds.some(p=>!pubkey(p))||new Set(poolIds).size!==poolIds.length)return {kind:'unknown',reason:'Pool activity verification exceeds the safe scan budget'};
    const tokenPath='/networks/solana/tokens/'+mint+'/trades';
    const paths=[tokenPath,...poolIds.map(p=>'/networks/solana/pools/'+p+'/trades')];
    const results=await Promise.all(paths.map(path=>this.cg(path,{trading_period:'7d',include_anomalous:'true'})));
    const sources=results.map(r=>r.url);
    const available=results.filter(r=>r.status===200&&Array.isArray(r.payload?.data)&&r.payload.data.length<=300);
    const timestamps=available.flatMap(r=>r.payload.data.map((row:any)=>{
      const timestamp=row?.attributes?.block_timestamp;
      return typeof timestamp==='string'?Date.parse(timestamp):NaN;
    }));
    const verified=timestamps.filter(t=>Number.isFinite(t)&&t<=clock+120000);
    const latest=verified.length?Math.max(...verified):null;
    const at=available.map(r=>r.at).sort()[0];
    if(latest!==null&&latest>=clock-threshold.staleSecs*1000)
      return {kind:'recent',latest:new Date(latest).toISOString(),at,sources};
    if(available.length!==results.length)return {kind:'unknown',reason:'At least one trade index request was unavailable',sources};
    if(verified.length!==timestamps.length)return {kind:'unknown',reason:'Malformed trade timestamps',sources};
    if(results.some(r=>r.payload?.meta?.next_cursor!==null))
      return {kind:'unknown',reason:'Trade index did not confirm complete coverage for the requested period',sources};
    return {kind:'stale',latest:latest===null?null:new Date(latest).toISOString(),at,sources};
  }
}

export function compareMarket(a:{address:string;mint:string;amount:string;decimals:number},quote:ScanQuote,
  market:Awaited<ReturnType<Net['tokenMarket']>>,solUsd:SpotRate|null) {
  const price=decimal(market.priceUsd),rate=decimal(solUsd?.usd);
  const outLamports=raw(quote.outLamports)?quote.outLamports:null;
  const kind=outLamports!==null?'quoted':quote.kind==='no_route'?'no_route':'unknown';
  const bid={kind,source:'jupiter' as const,
    outLamports,url:quote.url??null,at:quote.at??null,status:quote.status??null};
  const observationGapMs=market.available&&bid.kind==='quoted'&&bid.at?Math.abs(Date.parse(market.at)-Date.parse(bid.at)):null;
  const mark=price&&raw(a.amount)&&Number.isInteger(a.decimals)&&a.decimals>=0&&a.decimals<=255?
    {coefficient:price.coefficient*BigInt(a.amount),scale:price.scale+BigInt(a.decimals)}:null;
  const bidValue=rate&&outLamports!==null?{coefficient:rate.coefficient*BigInt(outLamports),scale:rate.scale+9n}:null;
  const markUsd=mark?formatDecimal(mark.coefficient,mark.scale):null;
  const bidUsd=bidValue?formatDecimal(bidValue.coefficient,bidValue.scale):null;
  let relation:'equal'|'bid_below_mark'|'bid_above_mark'|null=null;
  if(mark&&bidValue){
    const x=bidValue.coefficient*10n**mark.scale,y=mark.coefficient*10n**bidValue.scale;
    relation=x===y?'equal':x<y?'bid_below_mark':'bid_above_mark';
  }
  const agreement=relation===null?'unavailable':relation==='equal'?'agree':'disagree';
  return {sourceAccount:a.address,mint:a.mint,amountRaw:a.amount,decimals:a.decimals,market,bid,solUsd,observationGapMs,markUsd,bidUsd,agreement,relation};
}

export function parseRoute(r:any,mint:string,output:string,amount:string,url:string) {
  const p=r.payload; const trace={url,at:r.at,status:r.status};
  if(r.status===200&&p?.inputMint===mint&&p?.outputMint===output&&p?.inAmount===amount&&raw(p?.outAmount)&&Array.isArray(p?.routePlan)&&p.routePlan.length>0&&p.errorCode==null) return {kind:'quoted' as const,outAmount:p.outAmount as string,...trace};
  // Match only explicit routing failures from Jupiter, never an invalid mint or infrastructure error.
  const codes=['NO_ROUTES_FOUND','COULD_NOT_FIND_ANY_ROUTE'];
  const exactErrors=['No routes found','Could not find any route',...codes];
  if([200,400].includes(r.status)&&(codes.includes(p?.errorCode)||(r.status===400&&exactErrors.includes(p?.error))))return {kind:'no_route' as const,...trace};
  return {kind:'unknown' as const,reason:'Unverified quote response (HTTP '+r.status+')',...trace};
}
export function parseQuote(r:any,mint:string,amount:string,url:string) {
  const v=parseRoute(r,mint,USDC,amount,url);
  return v.kind==='quoted'?{...v,kind:BigInt(v.outAmount!)<threshold.dustMicros?'dust':'sellable',outMicros:v.outAmount}:v;
}
