import {SOL,USDC,TOKEN,pubkey,raw,micros} from './core.ts';
import {Net} from './providers.ts';

const JUP6='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const USDC_DECIMALS=6;
const LAMPORTS=1000000000n;

export function units(v:unknown, decimals:number):bigint|null {
  if(typeof v!=='string'||!Number.isInteger(decimals)||decimals<0||decimals>18||!/^\d{1,20}(\.\d{1,24})?$/.test(v))return null;
  const [whole,f='']=v.split('.');
  if(/[1-9]/.test(f.slice(decimals)))return null;
  const candidate=(whole+f.padEnd(decimals,'0').slice(0,decimals)).replace(/^0+(?=\d)/,'');
  return raw(candidate)?BigInt(candidate):null;
}
type Trade={signature:string; ts:number; delta:bigint; usd:bigint|null; source:string; pool?:string; position?:number};

// This is an analytical estimate. It is not a US tax-lot selection or a claim that index history is complete.
export function fifo(events:Trade[], amount:bigint) {
  const unknown={costMicros:null,lotDates:[],costSource:null,lots:[]};
  const ordered=[...events].sort((a,b)=>a.ts-b.ts||(a.position??0)-(b.position??0));
  const lots:{amount:bigint;cost:bigint;source:string;ts:number;signature:string;pool?:string}[]=[];
  if(ordered.some((e,i)=>i>0&&e.ts===ordered[i-1].ts&&((e.position==null||ordered[i-1].position==null)||e.position===ordered[i-1].position)))return unknown;
  const ids=new Set<string>();
  for(const e of ordered) {
    if(ids.has(e.signature)||!e.delta||!Number.isSafeInteger(e.ts))return unknown;
    ids.add(e.signature);
    if(e.delta>0n){if(e.usd===null||e.usd<=0n)return unknown;lots.push({amount:e.delta,cost:e.usd,source:e.source,ts:e.ts,signature:e.signature,pool:e.pool});continue;}
    let toConsume=-e.delta;
    while(toConsume>0n&&lots.length){
      const lot=lots[0], take=lot.amount<=toConsume?lot.amount:toConsume;
      lot.cost-=lot.cost*take/lot.amount;lot.amount-=take;toConsume-=take;
      if(!lot.amount)lots.shift();
    }
    if(toConsume)return unknown;
  }
  if(!lots.length||lots.reduce((a,b)=>a+b.amount,0n)!==amount)return unknown;
  return {costMicros:String(lots.reduce((a,b)=>a+b.cost,0n)),lotDates:[...new Set(lots.map(l=>new Date(l.ts).toISOString()))],costSource:[...new Set(lots.map(l=>l.source))].join('+'),lots:lots.map(l=>({amount:String(l.amount),costMicros:String(l.cost),acquiredAt:new Date(l.ts).toISOString(),source:l.source,signature:l.signature,...(l.pool?{pool:l.pool}:{})}))};
}

const WALLET_HISTORY_WINDOW_SECONDS=30*24*3600;
export function walletTradeWindows(now=Date.now(),windows=3){
  if(!Number.isFinite(now)||now<0||!Number.isInteger(windows)||windows<1||windows>6)throw Error('Invalid wallet history window');
  const last=Math.floor(now/1000);
  const date=(s:number)=>new Date(s*1000).toISOString().slice(0,19);
  return Array.from({length:windows},(_,i)=>{
    const end=last-i*WALLET_HISTORY_WINDOW_SECONDS;
    return {from:date(end-WALLET_HISTORY_WINDOW_SECONDS+1),to:date(end)};
  });
}
export function coinHistory(net:Net,wallet:string,windows=3):Promise<Awaited<ReturnType<typeof fetchCoinHistory>>> {
  return net.marketCache('wallet-history:'+wallet+':'+windows,async()=>{
    const r=await fetchCoinHistory(net,wallet,windows);
    return {...r,kind:r.complete?'known':'unknown'};
  });
}
export async function fetchCoinHistory(net:Net,wallet:string,windows=3,now=Date.now()) {
  const ranges=walletTradeWindows(now,windows);
  if(!net.credentials)return {complete:false,trades:[],pnl:'not requested: Analyst access needed',sources:[],coverage:[]};
  const within=async(range:{from:string;to:string})=>{
    const seen=new Set<string>();const sources:string[]=[];const rows:any[]=[];
    let cursor:string|null=null,complete=false;
    for(let page=0;page<4;page++){
      const r=await net.cg('/networks/solana/wallets/'+wallet+'/trades',{...range,per_page:'300',...(cursor?{cursor}:{})});
      sources.push(r.url);
      if(r.status!==200||!Array.isArray(r.payload?.data)||!Object.hasOwn(r.payload?.meta??{},'next_cursor'))break;
      const from=Date.parse(range.from+'Z'),to=Date.parse(range.to+'Z')+999;
      const attrs=r.payload.data.map((x:any)=>x?.attributes);
      if(attrs.some((x:any)=>{const ms=Date.parse(x?.block_timestamp);return !Number.isFinite(ms)||ms<from||ms>to;}))break;
      rows.push(...attrs);
      const next:unknown=r.payload.meta.next_cursor;
      if(next===null){complete=true;break;}
      if(typeof next!=='string'||!next||seen.has(next))break;
      seen.add(next);cursor=next;
    }
    return {sources,rows,coverage:{...range,complete,rows:rows.length,pages:sources.length}};
  };
  const p=net.cg('/wallets/'+wallet+'/pnl',{networks:'solana'});
  const pages=[];
  // Bound fanout even in a six-window research probe.
  for(let i=0;i<ranges.length;i+=3)pages.push(...await Promise.all(ranges.slice(i,i+3).map(within)));
  const pnl=await p;
  return {complete:pages.every(x=>x.coverage.complete),trades:pages.flatMap(x=>x.rows),sources:pages.flatMap(x=>x.sources),
    coverage:pages.map(x=>x.coverage),pnl:pnl.status===200&&validWalletPnl(pnl.payload,wallet)?'available; not used as cost authority':'unavailable',pnlSource:pnl.url};
}
// The PnL endpoint returns one JSON:API resource, not a row array.
export function validWalletPnl(body:any,wallet:string) {
  const d=body?.data, a=d?.attributes;
  return !!a&&d.type==='wallet_pnl'&&d.id===wallet&&a.wallet_address===wallet&&
    Array.isArray(a.networks)&&a.networks.every((row:any)=>row?.network==='solana')&&
    Array.isArray(a.token_stats)&&a.token_stats.every((row:any)=>row?.network==='solana'&&pubkey(row.address));
}
export function indexedRows(h:Awaited<ReturnType<typeof coinHistory>>,wallet:string,a:any) {
  const relevant=h.trades.filter(x=>x&& (x.from_token_address===a.mint||x.to_token_address===a.mint));
  const events:Trade[]=[];const buys:string[]=[];
  let ambiguous=false;
  for(const x of relevant) {
    const incoming=x.to_token_address===a.mint, outgoing=x.from_token_address===a.mint;
    // Use tokens' actual direction, not buy/sell (which is pool-relative).
    const v=units(incoming?x.to_token_amount:x.from_token_amount,a.decimals), ts=Date.parse(x.block_timestamp), usd=micros(x.volume_in_usd);
    if(x.tx_from_address!==wallet||incoming===outgoing||!v||!Number.isFinite(ts)||typeof x.tx_hash!=='string'||x.is_anomalous!==false){ambiguous=true;continue;}
    if(incoming&&[SOL,USDC].includes(x.from_token_address)&&usd!==null&&usd>0n)buys.push(x.tx_hash);
    if(incoming&&![SOL,USDC].includes(x.from_token_address)){ambiguous=true;continue;}
    events.push({signature:x.tx_hash,ts,delta:incoming?v:-v,usd,source:'coingecko_trades',pool:pubkey(x.pool_address)?x.pool_address:undefined});
  }
  return {buys:[...new Set(buys)],cost:h.complete&&!ambiguous?fifo(events,BigInt(a.amount)):fifo([],BigInt(a.amount))};
}

function balanceDelta(tx:any,wallet:string,mint:string,onlyIndex?:number):bigint|null {
  let total=0n;
  for(const [items,sign] of [[tx.meta?.preTokenBalances,-1n],[tx.meta?.postTokenBalances,1n]] as const) {
    if(!Array.isArray(items))return null;
    for(const b of items){
      if(b.mint!==mint||(onlyIndex!==undefined&&b.accountIndex!==onlyIndex))continue;
      if(b.owner!==wallet) {if(onlyIndex!==undefined)return null;continue;}
      if(!raw(b.uiTokenAmount?.amount))return null;
      total+=sign*BigInt(b.uiTokenAmount.amount);
    }
  }
  return total;
}
const SYSTEM='11111111111111111111111111111111';
const aux=(i:any)=>i.program==='spl-associated-token-account'||i.program==='compute-budget'||i.programId==='ComputeBudget111111111111111111111111111111';
const lamports=(v:any)=>Number.isSafeInteger(v)&&v>0?BigInt(v):raw(v)?BigInt(v):null;
function nativeSwapPayment(tx:any,wallet:string,ixs:any[],swapIndex:number){
  const fund=ixs.filter(i=>i.programId===SYSTEM&&i.parsed?.type==='transfer');
  if(fund.length!==1)return null;
  const info=fund[0].parsed.info;
  const d=info?.destination;
  const exact=lamports(info?.lamports);
  if(info?.source!==wallet||!pubkey(d)||!exact)return null;
  const index=tx.transaction.message.accountKeys.findIndex((k:any)=>k.pubkey===d);
  if(index<0)return null;
  const balances=[...tx.meta.preTokenBalances,...tx.meta.postTokenBalances];
  const known=balances.some((b:any)=>b.accountIndex===index&&b.owner===wallet&&b.mint===SOL);
  const created=ixs.some((i:any)=>i.program==='spl-associated-token-account'&&i.parsed?.info?.account===d&&i.parsed.info.wallet===wallet&&i.parsed.info.mint===SOL);
  if(!known&&!created)return null;
  if(ixs.filter(i=>i.programId===TOKEN&&i.parsed?.type==='syncNative'&&i.parsed.info?.account===d).length!==1)return null;
  if(ixs.some(i=>i.programId!==JUP6&&i!==fund[0]&&!aux(i)&&
      !(i.programId===TOKEN&&i.parsed?.info?.account===d&&
      (i.parsed.type==='syncNative'||(i.parsed.type==='closeAccount'&&i.parsed.info.destination===wallet)))))return null;
  const group=tx.meta?.innerInstructions?.find((r:any)=>r.index===swapIndex);
  if(!Array.isArray(group?.instructions)||group.instructions.some((i:any)=>i.parsed?.info?.destination===d))return null;
  let paid=0n;
  for(const i of group.instructions){
    if(i.parsed?.info?.source!==d)continue;
    const q=i.parsed.info;
    if(i.programId!==TOKEN||!['transfer','transferChecked'].includes(i.parsed.type)||q.mint&&q.mint!==SOL)return null;
    const v=q.tokenAmount?.amount??q.amount;
    if(!raw(v))return null;
    paid+=BigInt(v);
  }
  return paid===exact?paid:null;
}

// Require direct signer, a known Jupiter swap, matching account balance increase, and actual USDC/wSOL payment.
// Native SOL buys require a matching wrapped funding and inner Jupiter debit; raw lamport deltas are insufficient.
export function rpcSwap(tx:any,wallet:string,a:any) {
  const m=tx?.transaction?.message; if(!m||tx?.meta?.err!==null||!Number.isSafeInteger(tx.blockTime))return null;
  if(!Array.isArray(m.accountKeys)||!m.accountKeys.some((k:any)=>k.pubkey===wallet&&k.signer===true))return null;
  const index=m.accountKeys.findIndex((k:any)=>k.pubkey===a.address); if(index<0)return null;
  const ixs=m.instructions;if(!Array.isArray(ixs)||ixs.filter((i:any)=>i.programId===JUP6).length!==1)return null;
  // Restrict parsed top-level instructions to known ancillary programs so unrelated
  // transfers in a second application do not masquerade as payment.
  const delta=balanceDelta(tx,wallet,a.mint,index), usdc=balanceDelta(tx,wallet,USDC), wsol=balanceDelta(tx,wallet,SOL);
  if(!delta||balanceDelta(tx,wallet,a.mint)!==delta||usdc===null||wsol===null)return null;
  if(delta>0n&&usdc===0n&&wsol===0n){
    const spent=nativeSwapPayment(tx,wallet,ixs,ixs.findIndex((i:any)=>i.programId===JUP6));
    return spent?{delta,spent,paidMint:SOL,ts:tx.blockTime*1000}:null;
  }
  if(ixs.some((i:any)=>i.programId!==JUP6&&!aux(i)))return null;
  if(delta>0n&& !((usdc<0n&&wsol===0n)||(wsol<0n&&usdc===0n)))return null;
  if(delta<0n&& !((usdc>0n&&wsol===0n)||(wsol>0n&&usdc===0n)))return null;
  return {delta,spent: delta>0n?-(usdc||wsol):null,paidMint:usdc!==0n?USDC:SOL,ts:tx.blockTime*1000};
}

async function historicPrice(net:Net,mint:string,ts:number):Promise<bigint|null> {
  if(!net.credentials)return null;
  const coin=mint===SOL?'solana':'usd-coin';
  const date=new Date(ts).toISOString().slice(0,10);
  const url='https://pro-api.coingecko.com/api/v3/coins/'+coin+'/history?'+new URLSearchParams({date,localization:'false'});
  const r=await net.json(url,{headers:net.headers});
  return r.status===200?micros(r.payload?.market_data?.current_price?.usd):null;
}

export async function rpcHistory(net:Net,wallet:string,a:any,limit=12) {
  const events:Trade[]=[];const buys:string[]=[];
  let all=false;
  try {
    const sigs=await net.rpc('getSignaturesForAddress',[a.address,{limit:limit+1,commitment:'finalized'}]);
    if(!Array.isArray(sigs))throw Error('Missing history');
    all=sigs.length<=limit;
    for(const s of sigs.slice(0,limit)){
      if(s.err)continue;
      let tx:unknown;
      try{
        // Parsed v1 has the same account/signature view; strict swap proof below
        // still checks exact owner, account, executed consideration and amount.
        tx=await net.rpc('getTransaction',[s.signature,{encoding:'jsonParsed',maxSupportedTransactionVersion:1,commitment:'finalized'}]);
      }catch{all=false;continue;}
      const event=rpcSwap(tx,wallet,a);
      if(!event){all=false;continue;}
      let usd:bigint|null=null;
      if(event.spent!==null){
        buys.push(s.signature);
        const price=await historicPrice(net,event.paidMint,event.ts);
        if(price!==null&&price>0n)usd=event.spent*price/(event.paidMint===USDC?10n**BigInt(USDC_DECIMALS):LAMPORTS);
      }
      events.push({signature:s.signature,ts:event.ts,delta:event.delta,usd,source:'rpc_derived'});
    }
  } catch {all=false;}
  return {buys,cost:all?fifo(events,BigInt(a.amount)):fifo([],BigInt(a.amount)),reason:all?null:'RPC history incomplete or contains unsupported transfers/swaps'};
}
