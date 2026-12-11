import {hash,pubkey,raw} from './core.ts';
import {probeSummary} from './probe.ts';
import {CLI_WALLET_TRADE_PAGE_LIMIT,walletTradeParams,walletTradeWindows,type fetchCoinHistory} from './history.ts';
const RECEIPT_SCHEMA='last-bid-probe-release-gate/3';
const MAX_AGE=14*86400_000;
const stamp=(x:unknown)=>typeof x==='string'?Date.parse(x):NaN;
const isFresh=(x:unknown,now:number)=>{const t=stamp(x);return Number.isFinite(t)&&t<=now+30_000&&t>=now-MAX_AGE;};
const validDigest=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const amount=(x:unknown):x is string=>typeof x==='string'&&/^\d{1,36}$/.test(x);

type History=Pick<Awaited<ReturnType<typeof fetchCoinHistory>>,'complete'|'coverage'|'sources'>;
function coveredHistory(history:History,wallet:string,now:number) {
  if(history?.complete!==true||!Array.isArray(history.coverage)||history.coverage.length!==6||!Array.isArray(history.sources))return false;
  const {coverage,sources}=history;
  const end=coverage[0]?.to+'Z';
  if(!isFresh(end,now)||new Set(sources).size!==sources.length)return false;
  const windows=walletTradeWindows(Date.parse(end),6);
  const prefix='https://pro-api.coingecko.com/api/v3/onchain/networks/solana/wallets/'+wallet+'/trades?';
  let index=0;
  for(const [i,{from,to}] of windows.entries()){
    const w=coverage[i];
    if(w?.complete!==true||w.from!==from||w.to!==to||!Number.isInteger(w.pages)||w.pages<1||w.pages>CLI_WALLET_TRADE_PAGE_LIMIT||
      !Number.isSafeInteger(w.rows)||w.rows<0||w.rows>w.pages*300)return false;
    for(let page=0;page<w.pages;page++){
      const source=sources[index++];
      if(typeof source!=='string'||!source.startsWith(prefix))return false;
      const params=new URLSearchParams(walletTradeParams({from,to}));
      if(page){
        const cursor=new URLSearchParams(source.slice(prefix.length)).get('cursor');
        if(!cursor)return false;
        params.set('cursor',cursor);
      }
      if(source!==prefix+params)return false;
    }
  }
  return index===sources.length;
}

export function gateReceiptFromProbe(result:any,owner:string,now=Date.now()){
  if(!pubkey(owner)||result?.schema!=='last-bid-probe/1'||!isFresh(result.checkedAt,now)||!Array.isArray(result.report)||result.report.length!==5)throw Error('Verify the complete, current five-wallet probe.');
  const seen=new Set<string>();
  let oldest=stamp(result.checkedAt);
  for(const r of result.report){
    if(!pubkey(r?.wallet)||seen.has(r.wallet)||r.mode!=='mainnet-readonly'||r.complete!==true||!Array.isArray(r.rows)||r.rows.length!==r.scanned||r.rows.length!==r.tokenAccounts)throw Error('Incomplete or duplicate wallet inventory.');
    if(!coveredHistory(r.history,r.wallet,now))throw Error('Missing or incomplete CoinGecko Pro indexed trade coverage.');
    oldest=Math.min(oldest,stamp(r.history.coverage[0].to+'Z'));
    seen.add(r.wallet);
    const ids=new Set<string>();
    for(const row of r.rows){
      const e=row?.evidence;
      if(!e||!pubkey(row.address)||ids.has(row.address)||!pubkey(row.mint)||!raw(row.amount)||e.schema!=='last-bid-evidence/1'||e.mode!==r.mode||e.wallet!==r.wallet||e.source!==row.address||e.mint!==row.mint||e.amount!==row.amount||!isFresh(e.checkedAt,now)||hash(e)!==row.evidenceHash)throw Error('Probe evidence scope, freshness or hash mismatch.');
      if(!e.transfer||!e.quote||!e.purchase||row.costMicros!==e.cost?.costMicros||hash(e.transfer)!==hash(row.transfer)||hash(e.quote)!==hash(row.quote)||hash(e.purchase)!==hash(row.purchase))throw Error('Probe report differs from source evidence.');
      if(row.costMicros!==null&&!amount(row.costMicros))throw Error('Malformed probe cost.');
      oldest=Math.min(oldest,stamp(e.checkedAt));
      ids.add(row.address);
    }
  }
  const summary=probeSummary(result.report,owner);
  if(summary.status!=='PASS')throw Error('Five-wallet gate has not passed.');
  return {
    schema:RECEIPT_SCHEMA,checkedAt:new Date(oldest).toISOString(),ownerHash:hash(owner),
    privateReportHash:hash(result),wallets:summary.wallets.map((w,i)=>({
      addressHash:hash(w.wallet), accounts:w.tokenAccounts, complete:w.usable,coverageHash:hash(result.report[i].history),
      bMicros:w.lossProxyMicros.b, denominatorMicros:w.lossProxyMicros.knownCostDenominator
    })),
  };
}
export function validateGateReceipt(receipt:any,digest:string,owner:string,now=Date.now()){
  try{
    if(!pubkey(owner)||!validDigest(digest)||receipt?.schema!==RECEIPT_SCHEMA||!isFresh(receipt.checkedAt,now)||!validDigest(receipt.privateReportHash)||receipt.ownerHash!==hash(owner)||hash(receipt)!==digest||!Array.isArray(receipt.wallets)||receipt.wallets.length!==5)return false;
    const ids=new Set<string>();
    let pass=0;
    for(const a of receipt.wallets){
      if(!validDigest(a?.addressHash)||!validDigest(a.coverageHash)||ids.has(a.addressHash)||a.complete!==true||!Number.isSafeInteger(a.accounts)||a.accounts<=0||!amount(a.bMicros)||!amount(a.denominatorMicros))return false;
      const d=BigInt(a.denominatorMicros), b=BigInt(a.bMicros);
      if(d<=0n||b>d)return false;
      if(b*5n>=d)pass++;
      ids.add(a.addressHash);
    }
    return ids.has(receipt.ownerHash)&&pass>=3;
  }catch{return false;}
}
