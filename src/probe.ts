import {Net} from './providers.ts';
import {coinHistory,indexedRows,rpcHistory,fifo} from './history.ts';
import {classify, gate, hash, pubkey, threshold} from './core.ts';

export interface ScanOptions {cap?:number; fallback?:boolean; signal?:AbortSignal; source?:string; cursor?:string}
export async function scan(net:Net,wallet:string,options:ScanOptions={}) {
  if(!pubkey(wallet))throw Error('Provide a 32-byte Solana public address');
  const begin=Date.now();
  const accounts=await net.accounts(wallet);
  const remaining=accounts.filter(a=>(!options.source||a.address===options.source)&&(!options.cursor||a.address>options.cursor))
    .sort((a,b)=>a.address<b.address?-1:a.address===b.address?0:1);
  const scope=remaining.slice(0,options.cap??20);
  // Do not request wallet history for an exact source the RPC did not verify as owned.
  const h=scope.length?await coinHistory(net,wallet,options.fallback&&!options.source?6:3):
    {complete:false,trades:[],pnl:'not requested: no verified source in this page',sources:[],coverage:[],pnlSource:undefined};
  const mintCount=new Map<string,number>();
  for(const a of accounts)mintCount.set(a.mint,1+(mintCount.get(a.mint)??0));
  const rows:any[]=[];
  for(const a of scope){
    if(options.signal?.aborted)break;
    const transfer=await net.transfer(a,wallet);
    const quote=transfer.kind==='ok'?await net.quote(a.mint,a.amount):{kind:'unknown',reason:'Transferability unverified'};
    let pools:any={kind:'unknown',reason:'Not queried: no actionable no-route or dust quote'};
    let trades:any={kind:'unknown',reason:'Not queried: no actionable no-route or dust quote'};
    if(['dust','no_route'].includes(quote.kind)){
      pools=await net.pools(a.mint);
      if(pools.kind==='low')trades=await net.trades(a.mint,Date.now(),(pools.observed??[]).map((p:any)=>p.address));
    }
    const indexed=indexedRows(h,wallet,a);
    let cost=mintCount.get(a.mint)===1?indexed.cost:fifo([],BigInt(a.amount));
    let chain:any=null;
    // Limited to positive, exact accounting proof. Discover mode uses more requests than a judge preview.
    if(options.fallback&&(cost.costMicros===null||!indexed.buys.length)&&a.program&&
      (net.credentials||['dust','no_route'].includes(quote.kind))){
      chain=await rpcHistory(net,wallet,a,12);
      if(cost.costMicros===null)cost=chain.cost;
    }
    const purchase=indexed.buys.length?{kind:'purchased',source:'coingecko_trades',signatures:indexed.buys}:
      chain?.buys.length?{kind:'purchased',source:'rpc_derived',signatures:chain.buys}:
      {kind:'unknown',reason:'No matched buy in the examined records; may be incomplete'};
    const status=classify({transfer,quote,pools,trades,purchase});
    const evidence={schema:'last-bid-evidence/1',mode:'mainnet-readonly',wallet,mint:a.mint,source:a.address,amount:a.amount,decimals:a.decimals,tokenProgram:a.program,
      transfer,quote,pools,trades,purchase,cost,thresholds:{dustMicros:String(threshold.dustMicros),poolMicros:String(threshold.poolMicros),staleSecs:threshold.staleSecs},checkedAt:new Date().toISOString()};
    rows.push({...a,status,transfer,quote,pools,trades,purchase,...cost,evidence,evidenceHash:hash(evidence)});
  }
  const nextCursor=rows.length&&rows.length<remaining.length?rows.at(-1)?.address??null:null;
  return {wallet,mode:'mainnet-readonly',rows,tokenAccounts:accounts.length,scanned:rows.length,complete:!options.source&&!options.cursor&&rows.length===accounts.length,nextCursor,
    history:{complete:h.complete,coverage:h.coverage,pnl:h.pnl,sources:h.sources,pnlSource:h.pnlSource??null},
    notes:['This probe is read-only. Mainnet sales stay disabled unless the verified market gate passes.',
      'Unpriced assets and incomplete records remain unknown. Evidence covers the named venues and time window only.',
      'Dollar estimates are screening estimates, not filing-ready tax figures.',
      !net.credentials?'CoinGecko Analyst not configured: no seven-day or indexed-buy inference.':'CoinGecko Analyst request enabled; inspect source states for each row.',
      ...(nextCursor?['This page is limited. Load more to check the rest of the wallet.']:[])],
    timings:{elapsedMs:Date.now()-begin}};
}
export function summarize(report:any){
  let b=0n, denominator=0n, a=0n,c=0n, unverifiedCostBudget=0n, quoteMissing=0, purchaseHits=0, bucketB=0, knownRows=0, eligibleRows=0;
  for(const r of report.rows) {
    const bucket=r.transfer.kind==='blocked'?'c':r.transfer.kind!=='ok'?'other':r.quote.kind==='sellable'?'a':['dust','no_route'].includes(r.quote.kind)?'b':'other';
    if(bucket==='b'){bucketB++;if(r.purchase.source==='coingecko_trades')purchaseHits++;}
    if(r.status==='eligible')eligibleRows++;
    if(bucket==='other')quoteMissing++;
    if(r.costMicros===null)continue;
    knownRows++;
    const cost=BigInt(r.costMicros);
    const proceeds=r.quote.outMicros!=null?BigInt(r.quote.outMicros):0n;
    const gap=cost>proceeds?cost-proceeds:0n;
    // No quoted proceeds => full cost is unpriced exposure, not a realized loss.
    // Charge that exposure to denominator outside B rather than silently omit it.
    denominator+=gap;
    if(bucket==='a')a+=gap;else if(bucket==='b')b+=gap;else if(bucket==='c')c+=gap;else unverifiedCostBudget+=gap;
  }
  const usable=report.complete&&denominator>0n&&knownRows>0&&quoteMissing===0;
  return {wallet:report.wallet,usable,passes:usable&&b*5n>=denominator,scanned:report.scanned,tokenAccounts:report.tokenAccounts,knownRows,
    lossProxyMicros:{a:String(a),b:String(b),c:String(c),unverified:String(unverifiedCostBudget),knownCostDenominator:String(denominator)},
    purchaseRecord:{indexed:purchaseHits,noRouteOrDust:bucketB,needsRpcFallback:bucketB>0&&purchaseHits*10<bucketB*7},quoteMissing,
    fullyEligibleRows:eligibleRows,positiveNetRows:null,positiveNetStatus:'Not measured. A current transaction fee, vault reimbursement and exact payout are required.',tradeWindows:report.history?.coverage??[]};
}
export function probeSummary(reports:any[],owner:string|null) {
  const summaries=reports.map(summarize);
  return {...gate(summaries,owner,5),wallets:summaries,
    limitation:'The screening denominator is a known-cost estimate. Unpriced assets count as unknown; a no-route response is not a universal proof of no market. A result cannot represent the market.'};
}
