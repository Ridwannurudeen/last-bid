import {compareMarket,Net} from './providers.ts';
import {coinHistory,confirmIndexedPurchase,indexedRows,purchasedMints,rpcHistory,fifo,type RpcHistoryCoverage} from './history.ts';
import {classify, gate, hash, pubkey, threshold} from './core.ts';

export const SOURCE_HISTORY_LIMIT=64;
export interface ScanOptions {cap?:number; fallback?:boolean; signal?:AbortSignal; source?:string; cursor?:string; publicMode?:'inventory'|'estimates'; rpcHistoryLimit?:number; displayEvidence?:boolean; displayMarket?:boolean; discover?:'purchased'}
export async function scan(net:Net,wallet:string,options:ScanOptions={}) {
  if(!pubkey(wallet))throw Error('Provide a 32-byte Solana public address');
  if(options.rpcHistoryLimit!==undefined&&(!options.fallback||!pubkey(options.source)||!Number.isInteger(options.rpcHistoryLimit)||
    options.rpcHistoryLimit<1||options.rpcHistoryLimit>SOURCE_HISTORY_LIMIT))throw Error('An expanded RPC history budget requires one exact source account.');
  if(options.discover!==undefined&&(options.discover!=='purchased'||options.cursor!==undefined||options.source!==undefined||options.publicMode||options.fallback))
    throw Error('Purchase discovery is its own read: it takes no cursor, source account, fallback or public mode.');
  const diagnostic=options.publicMode==='estimates';
  const displayEvidence=!!(options.source&&options.displayEvidence);
  const displayMarket=displayEvidence||options.displayMarket===true;
  if(options.publicMode&&net.credentials)throw Error('Public diagnostics require a keyless CoinGecko client');
  const mode=options.publicMode?'public-diagnostic':'mainnet-readonly';
  const interrupted=()=>options.signal?.aborted===true||net.signal?.aborted===true;
  const begin=Date.now();
  options.signal?.throwIfAborted();
  const accounts=await net.accounts(wallet);
  const remaining=accounts.filter(a=>(!options.source||a.address===options.source)&&(!options.cursor||a.address>options.cursor))
    .sort((a,b)=>a.address<b.address?-1:a.address===b.address?0:1);
  // Purchase discovery is a separate read: it never uses or returns the address-ordered cursor.
  let ordered=remaining,discovery:any=null,h0:Awaited<ReturnType<typeof coinHistory>>|null=null;
  if(options.discover==='purchased'){
    ordered=[];
    discovery={kind:'purchased',windowDays:90,accountsTotal:accounts.length,unavailable:null as string|null,historyComplete:false,coverage:[] as unknown[],purchasedMints:[] as unknown[],accountsMatched:0,accountsReturned:0,reconciledAccounts:[] as string[]};
    if(!net.credentials)discovery.unavailable='Purchase history is not enabled on this server.';
    else{
      h0=await coinHistory(net,wallet,3).catch(()=>null);
      if(!h0||!h0.trades.length&&!h0.complete)discovery.unavailable='Indexed wallet trades could not be read, so purchase history is unknown.';
      if(h0){
        const bought=purchasedMints(h0.trades,wallet);
        const held=new Set(accounts.map(a=>a.mint));
        ordered=accounts.filter(a=>bought.has(a.mint))
          .sort((a,b)=>bought.get(b.mint)!.latest-bought.get(a.mint)!.latest||(a.address<b.address?-1:a.address===b.address?0:1));
        Object.assign(discovery,{historyComplete:h0.complete,coverage:h0.coverage,accountsMatched:ordered.length,
          purchasedMints:[...bought].filter(([mint])=>held.has(mint)).sort((a,b)=>b[1].latest-a[1].latest).slice(0,500).map(([mint,e])=>({mint,latestAt:new Date(e.latest).toISOString(),trades:e.trades}))});
      }
    }
  }
  const scope=ordered.slice(0,options.cap??20);  // Do not request wallet history for an exact source the RPC did not verify as owned.
  const historyRequest=h0&&scope.length?Promise.resolve(h0):scope.length?coinHistory(net,wallet,options.fallback&&!options.source?6:3):
    Promise.resolve({complete:false,trades:[],pnl:'not requested: no verified source in this page',sources:[],coverage:[],pnlSource:undefined});
  if(!displayEvidence)await historyRequest;
  const mintCount=new Map<string,number>();
  for(const a of accounts)mintCount.set(a.mint,1+(mintCount.get(a.mint)??0));
  const rows:any[]=[];
  const markets=displayMarket&&scope.length&&!interrupted()?await net.tokenMarkets(scope.map(a=>a.mint)):null;
  let sourceRpc:{coverage:RpcHistoryCoverage;reason:string|null}|null=null;
  for(const a of scope){
    if(interrupted())break;
    const transfer=await net.transfer(a,wallet);
    const marketRead=displayMarket?(markets?.get(a.mint)??await net.tokenMarket(a.mint)):null;
    const {solUsdRate,...quote}=transfer.kind==='ok'?await net.quote(a.mint,a.amount,diagnostic,displayMarket):
      {kind:'unknown',reason:'Transferability unverified',solUsdRate:undefined};
    let pools:any={kind:'unknown',reason:'Not queried: no actionable no-route or dust quote'};
    let trades:any={kind:'unknown',reason:'Not queried: no actionable no-route or dust quote'};
    if(['dust','no_route'].includes(quote.kind)){
      pools=await net.pools(a.mint);
      if(pools.kind==='low')trades=await net.trades(a.mint,Date.now(),(pools.observed??[]).map((p:any)=>p.address));
    }
    const sameMint=displayEvidence?accounts.filter(x=>x.mint===a.mint):null;
    const walletAmount=sameMint?sameMint.every(x=>x.decimals===a.decimals&&x.program===a.program)?
      sameMint.reduce((total,x)=>total+BigInt(x.amount),0n):null:undefined;
    const h=await historyRequest;
    const indexed=indexedRows(h,wallet,a,walletAmount);
    const indexedPurchaseObserved=indexed.buys.length>0;
    const prospectiveSale=transfer.kind==='ok'&&['dust','no_route'].includes(quote.kind)&&pools.kind==='low'&&trades.kind==='stale';
    const eligibleIndexed=prospectiveSale&&indexedPurchaseObserved?await confirmIndexedPurchase(net,wallet,a,indexed.candidates):null;
    const displayCandidates=prospectiveSale?indexed.displayCandidates.filter(c=>c.usdMicros===null):indexed.displayCandidates;
    const displayIndexed=displayEvidence&&displayCandidates.length&&!eligibleIndexed?
      await confirmIndexedPurchase(net,wallet,a,displayCandidates,true):eligibleIndexed;
    // Wallet-wide lots can inform the screen. A receipt's basis must reconcile to its source account.
    let cost=!options.source&&mintCount.get(a.mint)===1?indexed.cost:fifo([],BigInt(a.amount));
    const legacyFallback=options.fallback&&(cost.costMicros===null||!indexedPurchaseObserved||prospectiveSale&&!eligibleIndexed)&&a.program&&
      (diagnostic||net.credentials||['dust','no_route'].includes(quote.kind));
    const history=legacyFallback||displayEvidence&&options.fallback?await rpcHistory(net,wallet,a,options.rpcHistoryLimit,diagnostic):null;
    const chain=legacyFallback?history:null;
    if(chain){
      if(cost.costMicros===null)cost=chain.cost;
      if(options.rpcHistoryLimit!==undefined)sourceRpc={coverage:chain.coverage,reason:chain.reason};
    }
    const purchase=eligibleIndexed?{kind:'purchased',source:'coingecko_trades',sourceAccount:a.address,signatures:[eligibleIndexed]}:
      chain?.buys.length?{kind:'purchased',source:'rpc_derived',sourceAccount:a.address,signatures:chain.buys}:
      {kind:'unknown',reason:indexedPurchaseObserved?'Wallet trades found. A purchase into this account has not been verified.':'No matched buy in the examined records; may be incomplete'};
    const status=classify({transfer,quote,pools,trades,purchase});
    const evidence={schema:'last-bid-evidence/1',mode,wallet,mint:a.mint,source:a.address,amount:a.amount,decimals:a.decimals,tokenProgram:a.program,
      ...(diagnostic?{usdReferences:chain?.usdReferences??[]}:{}),
      ...(chain?.rpcPurchases?.length?{rpcPurchases:chain.rpcPurchases}:{}),
      transfer,quote,pools,trades,purchase,cost,thresholds:{dustMicros:String(threshold.dustMicros),poolMicros:String(threshold.poolMicros),staleSecs:threshold.staleSecs},checkedAt:new Date().toISOString()};
    const indexedDetail=indexed.displayCandidates.find(c=>c.signature===displayIndexed);
    const costBasis=displayEvidence?{walletEstimate:{...indexed.walletEstimate,complete:h.complete,coverage:h.coverage,sources:h.sources},
      confirmedPurchase:indexedDetail?{...indexedDetail,source:'coingecko_trades',sourceAccount:a.address}:history?.purchases[0]??null,
      remainingLots:history?{...history.remainingLots,coverage:history.coverage,reason:history.reason}:null}:null;
    const display=marketRead?{marketComparison:compareMarket(a,quote,marketRead,solUsdRate??null)}:{};
    rows.push({...a,status,transfer,quote,pools,trades,purchase,indexedPurchaseObserved,...cost,evidence,evidenceHash:hash(evidence),...display,...(displayEvidence?{costBasis}:{})});
  }
  const h=await historyRequest;
  const incomplete=interrupted()?{reason:'interrupted' as const,retryable:true as const}:null;
  if(incomplete&&!rows.length)throw Error('Wallet scan was interrupted. Try again.');
  const nextCursor=!discovery&&rows.length&&rows.length<remaining.length?rows.at(-1)?.address??null:null;
  return {wallet,mode,rows,tokenAccounts:accounts.length,scanned:rows.length,complete:!incomplete&&!discovery&&!options.source&&!options.cursor&&rows.length===accounts.length,nextCursor,
    ...(incomplete?{incomplete}:{}),
    ...(discovery?{discovery:{...discovery,accountsReturned:rows.length,reconciledAccounts:rows.filter(r=>r.purchase.kind==='purchased').map(r=>r.address)}}:{}),
    history:{complete:h.complete,coverage:h.coverage,pnl:h.pnl,sources:h.sources,pnlSource:h.pnlSource??null,
      ...(options.rpcHistoryLimit!==undefined?{sourceRpc}:{})},
    notes:['This scan is read-only. Nothing is signed or sent from a scan; a sale needs its own review and your wallet.',
      ...(incomplete?['The scan was interrupted. Some holdings or checks may be missing.']:[]),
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
    if(bucket==='b'){bucketB++;if(r.indexedPurchaseObserved??(r.purchase.source==='coingecko_trades'))purchaseHits++;}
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
  const diagnostic=report.mode==='public-diagnostic';
  const usable=!diagnostic&&report.complete&&denominator>0n&&knownRows>0&&quoteMissing===0;
  return {wallet:report.wallet,usable,passes:usable&&b*5n>=denominator,scanned:report.scanned,tokenAccounts:report.tokenAccounts,knownRows,
    lossProxyMicros:{a:String(a),b:String(b),c:String(c),unverified:String(unverifiedCostBudget),knownCostDenominator:String(denominator)},
    purchaseRecord:{indexed:diagnostic?null:purchaseHits,noRouteOrDust:bucketB,needsRpcFallback:diagnostic?null:bucketB>0&&purchaseHits*10<bucketB*7},quoteMissing,
    fullyEligibleRows:eligibleRows,positiveNetRows:null,positiveNetStatus:'Not measured. A current transaction fee, vault reimbursement and exact payout are required.',tradeWindows:report.history?.coverage??[]};
}
export function probeSummary(reports:any[],owner:string|null) {
  const summaries=reports.map(summarize);
  return {...gate(summaries,owner,5),wallets:summaries,
    limitation:'The screening denominator is a known-cost estimate. Unpriced assets count as unknown; a no-route response is not a universal proof of no market. A result cannot represent the market.'};
}
