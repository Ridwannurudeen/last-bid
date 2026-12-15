import {SOL,USDC,TOKEN,TOKEN22,base58Width,pubkey,raw,micros} from './core.ts';
import {Net} from './providers.ts';
import {hasPumpInteraction,pumpAcquisition} from './pump-acquisition.ts';
import {parseIso} from './report.ts';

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
type FifoCost={costMicros:string|null;lotDates:string[];costSource:string|null;
  lots:{amount:string;costMicros:string|null;acquiredAt:string;source:string;signature:string;pool?:string}[]};

// This is an analytical estimate. It is not a US tax-lot selection or a claim that index history is complete.
export function fifo(events:Trade[], amount:bigint, includeUnpricedLots=false):FifoCost {
  const unknown:FifoCost={costMicros:null,lotDates:[],costSource:null,lots:[]};
  const ordered=[...events].sort((a,b)=>a.ts-b.ts||(a.position??0)-(b.position??0));
  const lots:{amount:bigint;cost:bigint|null;source:string;ts:number;signature:string;pool?:string}[]=[];
  if(ordered.some((e,i)=>i>0&&e.ts===ordered[i-1].ts&&
    (!Number.isSafeInteger(e.position)||!Number.isSafeInteger(ordered[i-1].position)||e.position===ordered[i-1].position)))return unknown;
  const ids=new Set<string>();
  for(const e of ordered) {
    if(ids.has(e.signature)||typeof e.delta!=='bigint'||!e.delta||!Number.isSafeInteger(e.ts))return unknown;
    ids.add(e.signature);
    if(e.delta>0n){
      // RPC history proves the paid quantity independently of the historical USD lookup.
      if(e.usd===null?e.source!=='rpc_derived':typeof e.usd!=='bigint'||e.usd<=0n)return unknown;
      lots.push({amount:e.delta,cost:e.usd,source:e.source,ts:e.ts,signature:e.signature,pool:e.pool});
      continue;
    }
    let toConsume=-e.delta;
    while(toConsume>0n&&lots.length){
      const lot=lots[0], take=lot.amount<=toConsume?lot.amount:toConsume;
      if(lot.cost!==null)lot.cost-=lot.cost*take/lot.amount;
      lot.amount-=take;toConsume-=take;
      if(!lot.amount)lots.shift();
    }
    if(toConsume)return unknown;
  }
  if(!lots.length||lots.reduce((a,b)=>a+b.amount,0n)!==amount)return unknown;
  const fullyPriced=lots.every(l=>l.cost!==null);
  if(!fullyPriced&&!includeUnpricedLots)return unknown;
  return {costMicros:fullyPriced?String(lots.reduce((sum,l)=>sum+(l.cost??0n),0n)):null,
    lotDates:[...new Set(lots.map(l=>new Date(l.ts).toISOString()))],costSource:fullyPriced?[...new Set(lots.map(l=>l.source))].join('+'):null,
    lots:lots.map(l=>({amount:String(l.amount),costMicros:l.cost===null?null:String(l.cost),acquiredAt:new Date(l.ts).toISOString(),source:l.source,signature:l.signature,...(l.pool?{pool:l.pool}:{})}))};
}

const WALLET_HISTORY_WINDOW_SECONDS=30*24*3600;
export const CLI_WALLET_TRADE_PAGE_LIMIT=16;
const INDEX_CLOCK_ALLOWANCE_MS=30_000;
export function walletTradeWindows(now=Date.now(),windows=3){
  if(!Number.isFinite(now)||now<0||!Number.isInteger(windows)||windows<1||windows>6)throw Error('Invalid wallet history window');
  const last=Math.floor(now/1000);
  const date=(s:number)=>new Date(s*1000).toISOString().slice(0,19);
  return Array.from({length:windows},(_,i)=>{
    const end=last-i*WALLET_HISTORY_WINDOW_SECONDS;
    return {from:date(end-WALLET_HISTORY_WINDOW_SECONDS+1),to:date(end)};
  });
}
export function walletTradeParams(range:{from:string;to:string}){
  return {from:String(Date.parse(range.from+'Z')/1000),to:String(Date.parse(range.to+'Z')/1000),per_page:'300'};
}
function tradeTimestamp(value:unknown):number|null{
  if(typeof value!=='string')return null;
  const match=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/.exec(value);
  if(!match||parseIso(match[1]+'Z')===null)return null;
  const fraction=match[2]??'';
  // FIFO uses integer milliseconds. Do not round a trade to a different instant.
  if(/[1-9]/.test(fraction.slice(3)))return null;
  const ms=Date.parse(match[1]+'.'+fraction.slice(0,3).padEnd(3,'0')+match[3]);
  return Number.isSafeInteger(ms)?ms:null;
}
export function coinHistory(net:Net,wallet:string,windows=3):Promise<Awaited<ReturnType<typeof fetchCoinHistory>>> {
  return net.marketCache('wallet-history:'+wallet+':'+windows,async()=>{
    const r=await fetchCoinHistory(net,wallet,windows);
    return {...r,kind:r.complete?'known':'unknown'};
  });
}
export async function fetchCoinHistory(net:Net,wallet:string,windows=3,now=Date.now()-INDEX_CLOCK_ALLOWANCE_MS) {
  const ranges=walletTradeWindows(now,windows);
  if(!net.credentials)return {complete:false,trades:[] as any[],pnl:'not requested: Analyst access needed',sources:[],coverage:[]};
  const within=async(range:{from:string;to:string})=>{
    const seen=new Set<string>();const sources:string[]=[];const rows:any[]=[];
    let cursor:string|null=null,complete=false;
    const maxPages=windows===6?CLI_WALLET_TRADE_PAGE_LIMIT:4;
    for(let page=0;page<maxPages;page++){
      const r=await net.cg('/networks/solana/wallets/'+wallet+'/trades',{...walletTradeParams(range),...(cursor?{cursor}:{})});
      sources.push(r.url);
      if(r.status!==200||!Array.isArray(r.payload?.data)||!Object.hasOwn(r.payload?.meta??{},'next_cursor'))break;
      const from=Date.parse(range.from+'Z'),to=Date.parse(range.to+'Z')+999;
      const dated=[];
      for(const row of r.payload.data){
        const attrs=row?.attributes;
        const ms=tradeTimestamp(attrs?.block_timestamp);
        if(ms===null||ms<from||ms>to)break;
        dated.push({...attrs,block_timestamp:new Date(ms).toISOString()});
      }
      if(dated.length!==r.payload.data.length)break;
      rows.push(...dated);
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
// Mints the wallet itself bought with SOL or USDC in the indexed trades. This says the wallet bought the mint,
// never that a particular token account received it; only confirmIndexedPurchase reconciles an account.
export function purchasedMints(trades:readonly any[],wallet:string){
  const found=new Map<string,{latest:number;signatures:Set<string>}>();
  for(const x of trades){
    if(!x||x.tx_from_address!==wallet||x.is_anomalous!==false||typeof x.tx_hash!=='string'||![SOL,USDC].includes(x.from_token_address)||
      !pubkey(x.to_token_address)||[SOL,USDC].includes(x.to_token_address))continue;
    const at=Date.parse(x.block_timestamp);
    if(!Number.isFinite(at)||at<=0)continue;
    const entry=found.get(x.to_token_address)??{latest:0,signatures:new Set<string>()};
    entry.latest=Math.max(entry.latest,at);entry.signatures.add(x.tx_hash);
    found.set(x.to_token_address,entry);
  }
  return new Map([...found].map(([mint,e])=>[mint,{latest:e.latest,trades:e.signatures.size}] as const));
}
type IndexedAcquisition={signature:string;slot:number;blockTime:number;amount:string;usdMicros:string|null;paidMint:string};
export type IndexedPurchase=IndexedAcquisition&{usdMicros:string};
export function indexedRows(h:Awaited<ReturnType<typeof coinHistory>>,wallet:string,a:any,walletAmount:bigint|null=BigInt(a.amount),
  finalizedOutflows:Pick<Trade,'signature'|'ts'|'delta'>[]=[]) {
  const relevant=h.trades.filter(x=>x&& (x.from_token_address===a.mint||x.to_token_address===a.mint));
  const events:Trade[]=finalizedOutflows.map(event=>({...event,usd:null,source:'finalized_receipt'}));const buys:string[]=[];
  const candidates:IndexedPurchase[]=[];
  const displayCandidates:(IndexedAcquisition&{paidAmount:string})[]=[];
  const counts=new Map<string,number>();
  for(const x of relevant)if(typeof x.tx_hash==='string')counts.set(x.tx_hash,(counts.get(x.tx_hash)??0)+1);
  let ambiguous=false;
  for(const x of relevant) {
    const incoming=x.to_token_address===a.mint, outgoing=x.from_token_address===a.mint;
    // Use tokens' actual direction, not buy/sell (which is pool-relative).
    const v=units(incoming?x.to_token_amount:x.from_token_amount,a.decimals), ts=Date.parse(x.block_timestamp), usd=micros(x.volume_in_usd);
    if(x.tx_from_address!==wallet||incoming===outgoing||!v||!Number.isFinite(ts)||typeof x.tx_hash!=='string'||x.is_anomalous!==false){ambiguous=true;continue;}
    if(incoming&&[SOL,USDC].includes(x.from_token_address)){
      const usdMicros=usd!==null&&usd>0n?String(usd):null;
      if(usdMicros!==null)buys.push(x.tx_hash);
      const paid=units(x.from_token_amount,x.from_token_address===SOL?9:USDC_DECIMALS);
      if(paid&&counts.get(x.tx_hash)===1&&base58Width(x.tx_hash,64)&&Number.isSafeInteger(x.block_number)&&x.block_number>0&&
        typeof x.block_timestamp==='string'&&ts>0&&Number.isSafeInteger(ts/1000)){
        const acquisition={signature:x.tx_hash,slot:x.block_number,blockTime:ts/1000,amount:String(v),paidMint:x.from_token_address};
        displayCandidates.push({...acquisition,usdMicros,paidAmount:String(paid)});
        if(usdMicros!==null)candidates.push({...acquisition,usdMicros});
      }
    }
    if(incoming&&![SOL,USDC].includes(x.from_token_address)){ambiguous=true;continue;}
    events.push({signature:x.tx_hash,ts,delta:incoming?v:-v,usd,source:'coingecko_trades',pool:pubkey(x.pool_address)?x.pool_address:undefined});
  }
  const cost=fifo(h.complete&&!ambiguous&&walletAmount!==null?events:[],walletAmount??0n);
  return {buys:[...new Set(buys)],candidates,displayCandidates,cost,walletEstimate:{amount:walletAmount===null?null:String(walletAmount),...cost}};
}

async function finalizedTransaction(net:Net,row:{signature:string;slot:number;blockTime?:number|null}){
  const tx=await net.rpc('getTransaction',[row.signature,{encoding:'jsonParsed',maxSupportedTransactionVersion:1,commitment:'finalized'}]);
  const status=tx?.meta?.status;
  if(tx?.slot!==row.slot||!Array.isArray(tx.transaction?.signatures)||tx.transaction.signatures[0]!==row.signature||
    tx.meta?.err!==null||(status!==undefined&&(status?.Ok!==null||Object.keys(status).length!==1))||
    (tx.confirmationStatus!==undefined&&tx.confirmationStatus!=='finalized')||
    !Number.isSafeInteger(tx.blockTime)||tx.blockTime<=0||tx.blockTime*1000>Date.now()+30_000||
    (row.blockTime!=null&&row.blockTime!==tx.blockTime))return null;
  return tx;
}

type SourceAccount={address:string;mint:string;program:string;decimals:number};
type ParsedBalance={accountIndex:number;mint:string;owner:string;programId:string;uiTokenAmount:{amount:string;decimals:number}};
type ParsedPurchase={transaction:{message:{accountKeys:{pubkey:string;signer:boolean;writable:boolean;source?:string}[]}};
  meta:{preBalances:number[];postBalances:number[];preTokenBalances:ParsedBalance[];postTokenBalances:ParsedBalance[]}};
function validSource(wallet:string,a:SourceAccount){
  return pubkey(wallet)&&pubkey(a.address)&&wallet!==a.address&&pubkey(a.mint)&&[TOKEN,TOKEN22].includes(a.program)&&
    Number.isInteger(a.decimals)&&a.decimals>=0&&a.decimals<=255;
}
function sourceChange(tx:ParsedPurchase,wallet:string,a:SourceAccount){
  const keys=tx.transaction.message?.accountKeys;
  if(!Array.isArray(keys)||keys.some(k=>!pubkey(k?.pubkey))||new Set(keys.map(k=>k.pubkey)).size!==keys.length||
    !keys.some(k=>k.pubkey===wallet&&k.signer===true&&(k.source===undefined||k.source==='transaction')))return null;
  const source=keys.findIndex(k=>k.pubkey===a.address);
  if(source<0||keys[source].writable!==true)return null;
  const balances=[];
  for(const rows of [tx.meta.preTokenBalances,tx.meta.postTokenBalances]){
    if(!Array.isArray(rows))return null;
    const amounts=new Map<number,bigint>(),seen=new Set<number>();
    for(const b of rows){
      const i=b?.accountIndex;
      if(!Number.isInteger(i)||i<0||i>=keys.length||seen.has(i))return null;
      seen.add(i);
      if(b.mint===a.mint&&!pubkey(b.owner))return null;
      if(i!==source&&(b.owner!==wallet||b.mint!==a.mint))continue;
      if(b.owner!==wallet||b.mint!==a.mint||b.programId!==a.program||
        b.uiTokenAmount?.decimals!==a.decimals||!raw(b.uiTokenAmount.amount))return null;
      amounts.set(i,BigInt(b.uiTokenAmount.amount));
    }
    balances.push(amounts);
  }
  const [before,after]=balances;
  const post=after.get(source);
  if(post===undefined||(!before.has(source)&&(!Array.isArray(tx.meta.preBalances)||tx.meta.preBalances[source]!==0)))return null;
  // A transfer between the wallet's token accounts cannot establish which account received a purchase.
  for(const i of new Set([...before.keys(),...after.keys()]))if(i!==source&&before.get(i)!==after.get(i))return null;
  const pre=before.get(source)??0n;
  return {pre,post,delta:post-pre};
}

export async function confirmIndexedPurchase(net:Net,wallet:string,account:SourceAccount,candidates:readonly IndexedAcquisition[],includeUnpriced=false):Promise<string|null>{
  if(!validSource(wallet,account)||account.decimals>18)return null;
  const unique=new Map<string,IndexedAcquisition|null>();
  for(const c of candidates)unique.set(c.signature,unique.has(c.signature)?null:c);
  const newest=[...unique.values()].filter((c):c is IndexedAcquisition=>!!c&&base58Width(c.signature,64)&&
    Number.isSafeInteger(c.slot)&&c.slot>0&&Number.isSafeInteger(c.blockTime)&&c.blockTime>0&&
    raw(c.amount)&&c.amount!=='0'&&(c.usdMicros===null?includeUnpriced:raw(c.usdMicros)&&c.usdMicros!=='0')&&[SOL,USDC].includes(c.paidMint))
    .sort((a,b)=>b.slot-a.slot);
  for(const row of newest.slice(0,4)){
    if(net.signal?.aborted)return null;
    const tx=await finalizedTransaction(net,row).catch(()=>null);
    if(net.signal?.aborted)return null;
    if(tx&&sourceChange(tx,wallet,account)?.delta===BigInt(row.amount))return row.signature;
  }
  return null;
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
function paymentDeltas(tx:ParsedPurchase,wallet:string){
  const {preTokenBalances,postTokenBalances,preBalances,postBalances}=tx.meta;
  const keys=tx.transaction.message.accountKeys;
  const accounts=new Map<number,string>();
  for(const b of [...preTokenBalances,...postTokenBalances]){
    if(b.owner===wallet&&(b.mint===USDC||b.mint===SOL))accounts.set(b.accountIndex,b.mint);
  }
  let usdc=0n,wsol=0n;
  for(const [i,mint] of accounts){
    if(!Number.isInteger(i)||!pubkey(keys[i]?.pubkey))return null;
    let delta=0n;
    for(const [rows,native,sign] of [[preTokenBalances,preBalances,-1n],[postTokenBalances,postBalances,1n]] as const){
      const matches=rows.filter(b=>b.accountIndex===i);
      if(!matches.length){
        if(!Array.isArray(native)||native[i]!==0)return null;
        continue;
      }
      const b=matches[0];
      if(matches.length!==1||b.owner!==wallet||b.mint!==mint||b.programId!==TOKEN||
        b.uiTokenAmount?.decimals!==(mint===SOL?9:USDC_DECIMALS)||!raw(b.uiTokenAmount.amount))return null;
      delta+=sign*BigInt(b.uiTokenAmount.amount);
    }
    if(delta!==0n&&keys[i].writable!==true)return null;
    if(mint===USDC)usdc+=delta;else wsol+=delta;
  }
  return {usdc,wsol};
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
  if(index<0||tx.transaction.message.accountKeys[index].writable!==true)return null;
  const balances=[...tx.meta.preTokenBalances,...tx.meta.postTokenBalances].filter((b:ParsedBalance)=>b.accountIndex===index);
  if(balances.some((b:ParsedBalance)=>b.owner!==wallet||b.mint!==SOL))return null;
  if(!balances.length){
    if(![tx.meta.preBalances,tx.meta.postBalances].every(side=>Array.isArray(side)&&side[index]===0))return null;
    if(!ixs.slice(0,swapIndex).some(i=>i.program==='spl-associated-token-account'&&['create','createIdempotent'].includes(i.parsed?.type)&&
      i.parsed.info?.account===d&&i.parsed.info.wallet===wallet&&i.parsed.info.mint===SOL))return null;
    if(!ixs.slice(swapIndex+1).some(i=>i.programId===TOKEN&&i.parsed?.type==='closeAccount'&&
      i.parsed.info?.account===d&&i.parsed.info.destination===wallet))return null;
  }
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
  const delta=balanceDelta(tx,wallet,a.mint,index);
  if(!delta||balanceDelta(tx,wallet,a.mint)!==delta)return null;
  const payment=paymentDeltas(tx,wallet);
  if(!payment)return null;
  const {usdc,wsol}=payment;
  if(delta>0n&&usdc===0n&&wsol===0n){
    const spent=nativeSwapPayment(tx,wallet,ixs,ixs.findIndex((i:any)=>i.programId===JUP6));
    return spent?{delta,spent,paidMint:SOL,ts:tx.blockTime*1000}:null;
  }
  if(ixs.some((i:any)=>i.programId!==JUP6&&!aux(i)))return null;
  if(delta>0n&& !((usdc<0n&&wsol===0n)||(wsol<0n&&usdc===0n)))return null;
  if(delta<0n&& !((usdc>0n&&wsol===0n)||(wsol>0n&&usdc===0n)))return null;
  return {delta,spent: delta>0n?-(usdc||wsol):null,paidMint:usdc!==0n?USDC:SOL,ts:tx.blockTime*1000};
}

async function historicPrice(net:Net,mint:string,ts:number,publicDiagnostic:boolean) {
  if((!net.credentials&&!publicDiagnostic)||!Number.isSafeInteger(ts)||ts<=0||ts>Date.now())return null;
  const coin=mint===SOL?'solana':'usd-coin';
  const date=new Date(ts).toISOString().slice(0,10);
  const host=net.credentials?'https://pro-api.coingecko.com':'https://api.coingecko.com';
  const url=host+'/api/v3/coins/'+coin+'/history?'+new URLSearchParams({date,localization:'false'});
  const r=await net.json(url,{headers:net.headers});
  const usd=r.payload?.market_data?.current_price?.usd;
  if(r.status!==200||r.payload?.id!==coin||typeof usd!=='number')return null;
  const price=micros(usd);
  return price!==null&&price>0n?{price,url,date,at:r.at}:null;
}

let pumpAddressHelper:Promise<typeof import('../web/lib/pump-addresses.ts')|null>|undefined;

export const DEFAULT_RPC_HISTORY_LIMIT=12;
export type RpcHistoryCoverage={limit:number;listed:number;examined:number;truncated:boolean};
type RpcPurchase={source:'rpc_derived';sourceAccount:string;signature:string;slot:number;blockTime:number;amount:string;paidMint:string;paidAmount:string};
export async function rpcHistory(net:Net,wallet:string,a:SourceAccount&{amount:string},limit=DEFAULT_RPC_HISTORY_LIMIT,publicDiagnostic=false) {
  const events:Trade[]=[];const purchases:RpcPurchase[]=[];
  const usdReferences:{signature:string;url:string;date:string;at:string;micros:string}[]=[];
  const rpcPurchases:{signature:string;venue:'pump'|'pumpswap';grossSwapDebitLamports:string;consideration:'gross_swap_debit'}[]=[];
  const coverage:RpcHistoryCoverage={limit,listed:0,examined:0,truncated:false};
  const current=raw(a.amount)?BigInt(a.amount):0n;
  let all=false,expectedPost=current;
  try {
    if(!current||!validSource(wallet,a)||!Number.isInteger(limit)||limit<1||limit>999||net.signal?.aborted)throw Error('Invalid history scope');
    const sigs=await net.rpc('getSignaturesForAddress',[a.address,{limit:limit+1,commitment:'finalized'}]);
    if(!Array.isArray(sigs))throw Error('Missing history');
    coverage.listed=sigs.length;
    coverage.truncated=sigs.length>limit;
    all=!coverage.truncated;
    // Include the extra row in duplicate detection before crediting any acquisition.
    const counts=new Map<string,number>();
    let newerSlot=Infinity,newerTime=Infinity;
    for(const row of sigs){
      if(typeof row?.signature==='string')counts.set(row.signature,(counts.get(row.signature)??0)+1);
      if(!Number.isSafeInteger(row?.slot)||row.slot<=0||row.slot>newerSlot)all=false;
      else newerSlot=row.slot;
      if(row?.blockTime!=null){
        if(!Number.isSafeInteger(row.blockTime)||row.blockTime<=0||row.blockTime>newerTime)all=false;
        else newerTime=row.blockTime;
      }
    }
    for(const s of sigs.slice(0,limit)){
      if(net.signal?.aborted){all=false;break;}
      if(!base58Width(s?.signature,64)||counts.get(s.signature)!==1||!Number.isSafeInteger(s.slot)||s.slot<=0||
        (s.confirmationStatus!==undefined&&s.confirmationStatus!=='finalized')){
        all=false;continue;
      }
      if(s.err!==null){
        // Explicitly failed transactions cannot change token balances.
        const failed=typeof s.err==='string'?s.err.length>0:typeof s.err==='object'&&!Array.isArray(s.err)&&Object.keys(s.err).length>0;
        if(!failed)all=false;
        continue;
      }
      try{
        // Parsed v1 has the same account/signature view; strict swap proof below
        // still checks exact owner, account, executed consideration and amount.
        coverage.examined++;
        const tx=await finalizedTransaction(net,s);
        const change=tx&&sourceChange(tx,wallet,a);
        if(!change){all=false;continue;}
        let event:ReturnType<typeof rpcSwap>=null;
        if(hasPumpInteraction(tx)){
          pumpAddressHelper??=import('../web/lib/pump-addresses.ts').catch(()=>null);
          const addresses=await pumpAddressHelper;
          const purchase=addresses?pumpAcquisition(tx,wallet,a,s.signature,addresses.pumpAddresses):null;
          if(purchase&&purchase.delta===change.delta){
            event=purchase;
            rpcPurchases.push({signature:s.signature,venue:purchase.venue,grossSwapDebitLamports:String(purchase.spent),consideration:purchase.consideration});
          }
        }else event=rpcSwap(tx,wallet,a);
        if(!event||event.delta!==change.delta){all=false;continue;}
        const newer=events.at(-1);
        if(change.post!==expectedPost||newer&&(s.slot===newer.position||event.ts>newer.ts))all=false;
        expectedPost=change.pre;
        let usd:bigint|null=null;
        if(event.spent!==null){
          purchases.push({source:'rpc_derived',sourceAccount:a.address,signature:s.signature,slot:s.slot,blockTime:tx.blockTime,
            amount:String(event.delta),paidMint:event.paidMint,paidAmount:String(event.spent)});
          const reference=await historicPrice(net,event.paidMint,event.ts,publicDiagnostic);
          if(reference){
            const {price,url,date,at}=reference;
            const value=event.spent*price/(event.paidMint===USDC?10n**BigInt(USDC_DECIMALS):LAMPORTS);
            if(value>0n)usd=value;
            usdReferences.push({signature:s.signature,url,date,at,micros:String(price)});
          }
        }
        events.push({signature:s.signature,ts:event.ts,position:s.slot,delta:event.delta,usd,source:'rpc_derived'});
      }catch{all=false;}
    }
  } catch {all=false;}
  if(net.signal?.aborted||expectedPost!==0n)all=false;
  const remaining=fifo(all?events:[],current,true);
  const retained=new Set(remaining.lots.map(lot=>lot.signature));
  return {buys:net.signal?.aborted?[]:purchases.map(p=>p.signature),purchases,coverage,
    cost:remaining.costMicros===null?fifo([],current):remaining,
    remainingLots:{amount:String(current),...remaining,priceReferences:usdReferences.filter(reference=>retained.has(reference.signature))},
    reason:!remaining.lots.length?'RPC history incomplete or contains unsupported transfers/swaps':
      remaining.costMicros===null?'A historical USD reference is unavailable for a remaining lot':null,
    ...(rpcPurchases.length?{rpcPurchases}:{}),...(publicDiagnostic?{usdReferences}:{})};
}
