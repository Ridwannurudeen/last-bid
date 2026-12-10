import {createHash} from 'node:crypto';
import {SOL,USDC,TOKEN,TOKEN22,raw,micros,threshold,pubkey} from './core.ts';
const now=()=>new Date().toISOString();
const paused=(n:number)=>new Promise(r=>setTimeout(r,n));
const absolute=(base:string,path:string,params:Record<string,string>)=>base+path+'?'+new URLSearchParams(params);
const sourceCache=new Map<string,{until:number,value:any}>();
const metadataMintExtensions=new Set(['metadataPointer','tokenMetadata']);
const accountExtensions=new Set(['immutableOwner']);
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
  price:{micros:string;at:string;url:string}|null=null;
  constructor(env:Record<string,string|undefined>=process.env,request=fetch,signal?:AbortSignal) {
    this.credentials=Boolean(env.COINGECKO_API_KEY);
    this.rpcUrl=env.RPC_URL||'https://api.mainnet-beta.solana.com';
    this.headers=env.COINGECKO_API_KEY?{'x-cg-pro-api-key':env.COINGECKO_API_KEY}:{};
    this.jup=env.JUPITER_API_KEY?{'x-api-key':env.JUPITER_API_KEY}:{};
    this.request=request;this.signal=signal;
    const p=Number(env.LAST_BID_JUPITER_MIN_SPACING_MS??0);
    this.spacing=Number.isFinite(p)?Math.min(10000,Math.max(0,p)):0;
    this.cacheScope=request===fetch?createHash('sha256').update(env.COINGECKO_API_KEY||'public-gt').digest('hex'):null;
  }
  async json(url:string,opts:RequestInit={}) {
    try {
      const timeout=AbortSignal.timeout(8500);
      const signal=this.signal?AbortSignal.any([this.signal,timeout]):timeout;
      const r=await this.request(url,{cache:'no-store',...opts,signal});
      return {status:r.status,payload:await r.json().catch(()=>null),at:now()};
    } catch {return {status:0,payload:null,at:now()};}
  }
  async rpc(method:string,params:any[]) {
    const source=new URL(this.rpcUrl).origin;
    for(let i=0;i<2;i++){
      const r=await this.json(this.rpcUrl,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
      if(r.status===200&&r.payload&&Object.hasOwn(r.payload,'result'))return r.payload.result;
      if(r.status!==429&&r.status!==503&&r.status!==0)break;
      await paused(500+i*500);
    }
    throw Error('RPC '+method+' unavailable ('+source+')');
  }
  cg(path:string,params:Record<string,string>={},publicFallback=false) {
    const gt=publicFallback&&!this.credentials;
    const url=absolute(gt?'https://api.geckoterminal.com/api/v2':'https://pro-api.coingecko.com/api/v3', (gt?'':'/onchain')+path,params);
    return this.json(url,{headers:gt?{}:this.headers}).then(r=>({...r,url}));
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
  async solUsd(){
    if(this.price&&Date.now()-Date.parse(this.price.at)<60000)return this.price;
    if(!this.credentials)return null;
    const url=absolute('https://pro-api.coingecko.com','/api/v3/simple/price',{ids:'solana',vs_currencies:'usd',include_last_updated_at:'true'});
    const r=await this.json(url,{headers:this.headers});
    const c=r.payload?.solana;
    const value=micros(c?.usd);
    const ts=c?.last_updated_at;
    if(r.status!==200||value===null||value===0n||!Number.isInteger(ts)||ts*1000<Date.now()-10*60*1000||ts*1000>Date.now()+10000)return null;
    this.price={micros:String(value),url,at:new Date(ts*1000).toISOString()};
    return this.price;
  }
  async quote(mint:string,amount:string) {
    await this.pace();
    const url=absolute('https://api.jup.ag','/swap/v2/order',{inputMint:mint,outputMint:SOL,amount});
    const r=await this.json(url,{headers:this.jup});
    const route=parseRoute(r,mint,SOL,amount,url);
    if(route.kind!=='quoted')return route;
    const price=await this.solUsd();
    if(!price)return {kind:'unknown',reason:'Jupiter returned a SOL route, but a fresh CoinGecko SOL/USD conversion is unavailable.',outLamports:route.outAmount,url,at:r.at,status:r.status};
    const outMicros=BigInt(route.outAmount!)*BigInt(price.micros)/1000000000n;
    return {kind:outMicros<threshold.dustMicros?'dust':'sellable',outMicros:String(outMicros),outLamports:route.outAmount,price,url,at:r.at,status:r.status};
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
    const results=await Promise.all(paths.map(path=>this.cg(path,{trading_period:'7d',per_page:'1',include_anomalous:'true'})));
    const sources=results.map(r=>r.url);
    if(results.some(r=>r.status!==200||!Array.isArray(r.payload?.data)))return {kind:'unknown',reason:'At least one trade index request was unavailable',sources};
    const ts=results.flatMap(r=>r.payload.data.map((x:any)=>Date.parse(x?.attributes?.block_timestamp)));
    if(ts.some((t:number)=>!Number.isFinite(t)||t>clock+120000))return {kind:'unknown',reason:'Malformed trade timestamps',sources};
    const latest=ts.length?Math.max(...ts):null;
    const at=results.map(r=>r.at).sort()[0];
    const recent=latest!==null&&latest>=clock-threshold.staleSecs*1000;
    if(!recent&&results.some(r=>r.payload?.meta?.next_cursor!==null))
      return {kind:'unknown',reason:'Trade index did not confirm complete coverage for the requested period',sources};
    return {kind:recent?'recent':'stale',latest:latest===null?null:new Date(latest).toISOString(),at,sources};
  }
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
