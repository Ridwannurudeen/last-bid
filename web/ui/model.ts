export type Cluster='devnet'|'mainnet-beta';
export const clusterName=(c:Cluster)=>c==='devnet'?'Devnet':'Mainnet';
export const explorer=(type:'tx'|'address',value:string,c:Cluster)=>'https://explorer.solana.com/'+type+'/'+encodeURIComponent(value)+(c==='devnet'?'?cluster=devnet':'');
export type Status='eligible'|'sellable'|'blocked'|'unknown'|'market_signal'|'no_purchase_record';
export type Check={kind:string; reason?:string; latest?:string|null; outMicros?:string;outLamports?:string;price?:{url?:string};source?:string;signatures?:string[]; url?:string; sources?:string[]; observed?:{address:string;reserveMicros:string}[]; at?:string};
export type Row={mint:string;address:string;amount:string;decimals:number;status:Status;transfer:Check;quote:Check;pools:Check;trades:Check;purchase:Check;costMicros:string|null;evidenceHash?:string|null;lotDates?:string[];costSource?:string|null; symbol?:string; label?:string;marketComparison?:MarketComparison};
export type Scan={wallet:string;mode:'mainnet-readonly'|'devnet';rows:Row[];notes:string[];nextCursor?:string|null;tokenAccounts?:number;history?:{sources?:string[]}};
export type Summary={priceLamports:string;feeLamports:string;rentRefundLamports:string;networkFeeLamports:string};
export type Offer={base64:string;blockhash:string;lastValidBlockHeight:number;mint:string;source:string;amount:string;summary:Summary;evidenceHash:string;configVersion:string};
export type SaleSource={mint:string;source:string};
export type SalePacket={base64:string;blockhash:string;lastValidBlockHeight:number;lookupTable:string;networkFeeLamports:string;items:Offer[]};
export type Draft={cluster:Cluster;wallet:string;programId:string;transactions:Offer[];remaining?:SaleSource[];packet?:SalePacket};
export type Receipt={cluster:Cluster;signature:string;wallet:string;mint:string;source:string;amount:string;decimals:number;finalizedAt:string;evidenceHash:string;summary:Summary};

export type ResaleOffer={cluster:Cluster;wallet:string;programId:string;base64:string;blockhash:string;lastValidBlockHeight:number;mint:string;source:string;amount:string;summary:{priceLamports:string;networkFeeLamports:string;buyerAtaRentLamports:string}};
export type VaultRow={mint:string;amount:string;address:string;tokenProgram?:string;resaleAvailableAt:string|null};
export type Vault={mode:Cluster;programId:string;vaultAuthority:string;sequence:string;totalSales?:string;resalePriceLamports:string;paused:boolean;vault:VaultRow[]};
export function resaleAvailableTime(value:unknown){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value))return null;
  const time=Date.parse(value);
  return Number.isFinite(time)&&new Date(time).toISOString().replace(/\.000Z$/,'Z')===value.replace(/\.000Z$/,'Z')?time:null;
}
export type Config={clusters:Record<Cluster,{enabled:boolean;programId?:string}>;maxAssets:number};

export const statusLabel:Record<Status,string>={eligible:'Matches checks',sellable:'Buyer found via Jupiter',blocked:'Transfer blocked',unknown:'Unverified',market_signal:'Market activity',no_purchase_record:'No purchase record'};
function example(symbol:string,label:string,status:Status,amount:string,costMicros:string|null,quote:Check,pools:Check,trades:Check,purchase:Check):Row {
  return {symbol,label,mint:symbol,address:'',status,amount,decimals:4,costMicros,quote,pools,trades,purchase,transfer:{kind:'ok'}};
}
export const examples:Row[]=[
  example('RUST','Rust Club','eligible','1250000000','482000000',{kind:'no_route'},{kind:'low',observed:[{address:'Example pool',reserveMicros:'4200000'}]},{kind:'stale',latest:'2026-10-19T13:31:00Z'},{kind:'purchased'}),
  example('SPOOL','Spool Token','eligible','42000000','67340000',{kind:'dust',outMicros:'3000'},{kind:'low',observed:[]},{kind:'stale',latest:null},{kind:'purchased'}),
  example('TIDE','Moon Tide','sellable','1780000','126000000',{kind:'sellable',outMicros:'49210000'},{kind:'live',observed:[{address:'Example pool',reserveMicros:'167774000000'}]},{kind:'recent',latest:'2026-12-09T14:00:00Z'},{kind:'purchased'}),
  example('AIRDROP','Unsolicited token','no_purchase_record','820000000',null,{kind:'no_route'},{kind:'low',observed:[]},{kind:'stale',latest:null},{kind:'no_purchase'}),
  example('ORBIT','Orbital Unit','unknown','700000',null,{kind:'unknown',reason:'The quote provider did not return usable data.'},{kind:'unknown'},{kind:'unknown'},{kind:'unknown'}),
];

export const cut=(s:string)=>s.length>16?s.slice(0,6)+'…'+s.slice(-5):s;
export function isUInt(value:unknown):value is string {
  return typeof value==='string' && /^(0|[1-9]\d{0,19})$/.test(value) && BigInt(value)<=18446744073709551615n;
}
export function units(value:string,decimals:number){
  if(!isUInt(value)||!Number.isInteger(decimals)||decimals<0||decimals>24)return '—';
  const padded=value.padStart(decimals+1,'0');
  if(!decimals)return padded;
  const frac=padded.slice(-decimals).replace(/0+$/,'');
  return padded.slice(0,-decimals)+(frac?'.'+frac:'');
}
export function burnBalance(value:string,decimals:number|null){
  if(!isUInt(value)||value==='0'||decimals===null||!Number.isInteger(decimals)||decimals<0||decimals>255)return null;
  return decimals>24?value+' raw units ('+decimals+' decimals)':units(value,decimals);
}
export function money(value:string|null|undefined) {
  if(!isUInt(value))return 'Unknown';
  if(value==='0')return '$0.00';
  const n=BigInt(value);
  if(n<10000n)return '<$0.01';
  const c=(n+5000n)/10000n;
  return '$'+(c/100n).toLocaleString('en-US')+'.'+String(c%100n).padStart(2,'0');
}
export function net(s:Summary) {
  if(![s.priceLamports,s.rentRefundLamports,s.feeLamports,s.networkFeeLamports].every(isUInt))throw new Error('Unverified sale terms');
  return BigInt(s.priceLamports)+BigInt(s.rentRefundLamports)-BigInt(s.feeLamports)-BigInt(s.networkFeeLamports);
}
export function sols(l:bigint|string) {
  const x=BigInt(l);
  const padded=String(x<0n?-x:x).padStart(10,'0');
  const fractional=padded.slice(-9).replace(/0+$/,'');
  return (x<0n?'−':'')+padded.slice(0,-9)+(fractional?'.'+fractional:'')+' SOL';
}
// Treat formula-looking values as text for spreadsheet safety.
export function csvCell(s:string) {return '"'+(/^[=+\-@\s]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';}
export function receiptCsv(items:Receipt[]) {
  return [['Network','Finalized (observed UTC)','Wallet','Mint','Token account','Raw units','Decimals','Price (lamports)','Account rent returned (lamports)','Vault/transaction program charge (lamports)','Network fee (lamports)','Evidence hash','Signature'],
    ...items.map(r=>['Solana '+clusterName(r.cluster),r.finalizedAt,r.wallet,r.mint,r.source,r.amount,String(r.decimals),r.summary.priceLamports,r.summary.rentRefundLamports,r.summary.feeLamports,r.summary.networkFeeLamports,r.evidenceHash,r.signature])].map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
export type ExitTerms={accountDepositLamports?:string;quote:{outLamports:string;minOutLamports:string|null;networkFeeLamports:string;feesComplete:boolean};closeFeeLamports:string;burnAlternative:{feeLamports:string}};
// Sell-and-close against burn-and-close. Both return the same account deposit, so it cancels.
export function exitComparison(e:ExitTerms){
  const sale=(out:string)=>BigInt(out)-BigInt(e.quote.networkFeeLamports)-BigInt(e.closeFeeLamports)+BigInt(e.burnAlternative.feeLamports);
  const advantage=sale(e.quote.outLamports),atMinimum=e.quote.minOutLamports===null?null:sale(e.quote.minOutLamports);
  // Selling only wins outright if it still wins at the slippage floor.
  return {advantage,atMinimum,
    verdict:!e.quote.feesComplete?'unknown' as const:advantage>0n?(atMinimum!==null&&atMinimum<=0n?'depends' as const:'sell' as const):advantage===0n?'tie' as const:'burn' as const};
}
// How much unstated cost would erase the advantage: selling ahead ties at exactly that many extra
// lamports on the sale; burning ahead needs the alternative to cost more than that beyond the sale.
export function breakEven(advantage:bigint){
  return advantage>0n?{side:'sell' as const,lamports:advantage}:advantage<0n?{side:'burn' as const,lamports:-advantage}:{side:'tie' as const,lamports:0n};
}
export function breakEvenText(b:ReturnType<typeof breakEven>){
  const n=b.lamports.toLocaleString('en-US')+' '+(b.lamports===1n?'lamport':'lamports');
  return b.side==='sell'?'Selling stays ahead unless the sale carries unstated costs; it ties at '+n.replace(' lamport',' extra lamport')+' of cost.':
    b.side==='burn'?'Selling wins only if the alternative\'s remaining costs exceed the sale\'s by more than '+n+'.':'Selling and burning come out even, so any unstated cost decides it.';
}
export type SimulationView={status:'passed'|'failed'|'unavailable';solChangeLamports?:string|null;saleSolChangeLamports?:string|null;otherAccountsRefundLamports?:string|null;otherAccountsDepositLamports?:string|null;otherAccountsRefundPump?:boolean;accountsUnresolved?:boolean;accountsReason?:string;sourceClosed?:boolean;reason?:string;
  closeDestination?:string|null;feeLamports?:string|null;accountOperations?:{kind:string;account:string;lamports:string}[]};
// A closed source is already reflected in the swap's wallet change. The burn would also return the deposit.
// When the other accounts could not be attributed there is no figure; the raw wallet change is never used.
export function simulatedAdvantage(e:ExitTerms,s:SimulationView){
  const deposit=s.sourceClosed?e.accountDepositLamports:'0';
  if(s.status!=='passed'||s.accountsUnresolved||s.solChangeLamports==null||!isUInt(deposit))return null;
  return BigInt(s.saleSolChangeLamports??s.solChangeLamports)-BigInt(deposit)-BigInt(e.closeFeeLamports)+BigInt(e.burnAlternative.feeLamports);
}
// The plain-language lines for accounts the swap closes or opens besides the holder's and the source.
export function simulationExtras(s:SimulationView){
  const refund=s.otherAccountsRefundLamports,deposit=s.otherAccountsDepositLamports;
  return [
    ...(refund&&isUInt(refund)&&BigInt(refund)>0n?[s.otherAccountsRefundPump===true?
      'Selling would also trigger a '+sols(refund)+' refund from your pump.fun volume account. You can claim that refund without selling, so it isn\'t counted as this token\'s value.':
      'This sale would also refund '+sols(refund)+' from a separate account in your name. That refund isn\'t this token\'s value, so it isn\'t counted.']:[]),
    ...(deposit&&isUInt(deposit)&&BigInt(deposit)>0n?['This sale would put '+sols(deposit)+' into a new account in your name that you can close later. It isn\'t counted as a cost.']:[]),
  ];
}
export function minimumAdvantage(e:ExitTerms,s?:SimulationView){
  const quote=exitComparison(e),observed=s?simulatedAdvantage(e,s):null;
  if(quote.atMinimum===null||observed===null||observed>=quote.advantage)return quote.atMinimum;
  return quote.atMinimum+observed-quote.advantage;
}
// The answer to show: a failed simulation is never a win, and a passed one outranks the quote,
// except that a win which fails at the slippage floor still depends on the fill.
export function shownVerdict(e:ExitTerms,s?:SimulationView){
  const v=exitComparison(e).verdict;
  if(s?.status==='failed')return 'failed' as const;
  if(s&&(s.status==='unavailable'||s.solChangeLamports==null||s.accountsUnresolved))return 'unknown' as const;
  const m=s&&v!=='unknown'?simulatedAdvantage(e,s):null;
  if(m===null)return s?.sourceClosed?'unknown' as const:v;
  const by=m>0n?'sell' as const:m<0n?'burn' as const:'tie' as const,floor=minimumAdvantage(e,s);
  return by==='sell'&&floor!==null&&floor<=0n?'depends' as const:by;
}
export function exitAnswer(e:ExitTerms,s?:SimulationView,rate?:SolRate|null,now=Date.now()){
  const verdict=s?shownVerdict(e,s):'unknown';
  const margin=s&&verdict!=='unknown'?simulatedAdvantage(e,s):null;
  const headline={sell:'Selling was estimated to return more.',burn:'Burning was estimated to return more.',tie:'Selling and burning were estimated to cost the same.',depends:'The final price could change the answer.',failed:'This sale failed simulation.',unknown:'There is no clear answer for this balance.'}[verdict];
  const usd=margin===null?'':marginDollars(margin,rate,now);
  const amount=margin===null?'The difference is unknown.':verdict==='depends'?sols(margin)+' ahead in simulation'+usd+'. Selling loses its advantage at the minimum output.':margin===0n?'0 SOL difference'+usd+'.':sols(margin<0n?-margin:margin)+(margin>0n?' ahead of burning':' ahead of selling')+usd+'.';
  const certainty=verdict==='failed'?'The unsigned sale would not go through as quoted.':!e.quote.feesComplete?'Fees are incomplete, so the better choice is unknown.':
    s?.status!=='passed'?'Unsigned simulation was unavailable.':s.accountsUnresolved?'The simulation passed, but its other accounts could not be attributed'+(s.accountsReason?' ('+s.accountsReason.replace(/\.$/,'')+')':'')+', so no figure is shown.':margin===null?'The unsigned simulation did not report the wallet’s SOL change.':
    'The unsigned simulation passed. No sale has been made.'+(e.quote.minOutLamports===null?' Jupiter gave no minimum output.':'');
  return {verdict,headline,amount,certainty};
}
export function previewGaps(e:ExitTerms,market:{available:boolean;reason?:string},s:SimulationView){
  return [
    ...(e.quote.feesComplete?[]:['Jupiter did not state every fee or who pays it.']),
    ...(e.quote.minOutLamports===null?['Jupiter stated no minimum output.']:[]),
    ...(s.status==='unavailable'?['Simulation unavailable: '+s.reason]:s.status==='passed'&&s.accountsUnresolved?['The simulation\'s other accounts could not be attributed'+(s.accountsReason?': '+s.accountsReason:'.')]:s.status==='passed'&&s.solChangeLamports==null?['The simulation did not report the wallet\'s SOL change.']:[]),
    ...(market.available?[]:['Market data unavailable: '+market.reason]),
    'No cleaner\'s actual burn terms were read. Burning is assumed to cost one '+BigInt(e.burnAlternative.feeLamports).toLocaleString('en-US')+'-lamport signature and return the same deposit.',
  ];
}
export function fineMoney(value:string|null|undefined){
  if(!isUInt(value))return 'Unknown';
  const n=BigInt(value);
  if(n>=10000n)return money(value);
  return n===0n?'$0.00':'$'+(Number(n)/1e6).toPrecision(2);
}
type SolRate={solUsdMicros?:string|null;solUsdAt?:string|null};
export function solRateExpires(rate:SolRate|null|undefined,now=Date.now()){
  const timestamp=Date.parse(rate?.solUsdAt??'');
  return isUInt(rate?.solUsdMicros)&&rate.solUsdMicros!=='0'&&timestamp>=now-600000&&timestamp<=now+10000?timestamp+600001:null;
}
export function marginDollars(lamports:bigint,rate:SolRate|null|undefined,now=Date.now()){
  if(solRateExpires(rate,now)===null)return '';
  const micros=(lamports<0n?-lamports:lamports)*BigInt(rate!.solUsdMicros!)/1000000000n;
  return micros===0n&&lamports!==0n?' (under $0.000001)':isUInt(String(micros))?' (about '+fineMoney(String(micros))+')':'';
}
export const recordedMargin=(r:Recorded)=>r.feeLamports===null?null:BigInt(r.outLamports)-BigInt(r.feeLamports);
export type Recorded={name:string;symbol:string;mint:string;amount:string;decimals:number;costMicros:string|null;costSource:string|null;
  bidMicros:string;quotedAt:string;outLamports:string;feeLamports:string|null;simulated:'ok'|'failed';checkedAt:string;
  market:{priceUsd:string|null;reserveUsd:string;volume24hUsd:string;at:string};lesson:string};
// Three balances from one public wallet: the 10 Dec scan and the 11 Dec unsigned simulation
// (census/historical-gate-2026-12-10.json, census/execution-check-2026-12-11.json).
// The market fields are separate 12 Dec observations. The census has no saved response for that read.
export const recorded:Recorded[]=[
  {name:'Solana Inu',symbol:'SI',mint:'6VeWFMeM1d8jzwpfDbmtKBeBo858TTARZo2fiwzK4p5J',amount:'22782531489555220',decimals:9,costMicros:'555788810',costSource:'Verified Solana swap, priced with CoinGecko history',
    bidMicros:'2844',quotedAt:'2026-12-10T10:09:05Z',outLamports:'47682',feeLamports:'6138',simulated:'ok',checkedAt:'2026-12-11T19:19:47Z',
    market:{priceUsd:null,reserveUsd:'2.01',volume24hUsd:'0.0',at:'2026-12-12T06:10Z'},lesson:'The 12 Dec market observation showed no price. The 11 Dec quote beat the reported fees, so selling was estimated to return more than burning.'},
  {name:'Super Inu Protocol',symbol:'SI',mint:'Da5eYVWVGDrruccvTfoCVjisyDJ3fLzwjXCTdujwbcCW',amount:'28736608626127',decimals:6,costMicros:'329392609',costSource:'CoinGecko wallet trades',
    bidMicros:'122',quotedAt:'2026-12-10T10:09:54Z',outLamports:'2045',feeLamports:'8708',simulated:'ok',checkedAt:'2026-12-11T19:19:57Z',
    market:{priceUsd:null,reserveUsd:'0.0000005',volume24hUsd:'0.0',at:'2026-12-12T06:10Z'},lesson:'The 12 Dec market observation showed no price. On 11 Dec, the reported fees exceeded the bid.'},
  {name:'WarHound',symbol:'WRHND',mint:'GTZPzH1b6TGm62WbGYcCT4BhvVBhBRtYQqx7rSzwpump',amount:'2644814473',decimals:6,costMicros:null,costSource:null,
    bidMicros:'12725',quotedAt:'2026-12-10T10:12:26Z',outLamports:'225337',feeLamports:null,simulated:'failed',checkedAt:'2026-12-11T19:20:35Z',
    market:{priceUsd:'0.0000046',reserveUsd:'3282.72',volume24hUsd:'10.82',at:'2026-12-12T06:10Z'},lesson:'WarHound had the largest 11 Dec bid of these three and failed simulation that day. The separate 12 Dec market observation showed indexed reserves.'},
];
// The exit saved for recovery in this browser keeps the sale, never the provider market data.
export function recoveryRecord<T extends {row:{mint:string;address:string;amount:string;decimals:number};order:object}>(x:T,wallet:string){
  const {mint,address,amount,decimals}=x.row;
  return JSON.stringify({...x,row:{mint,address,amount,decimals},order:{...x.order,market:null},wallet});
}
export function exitRecovery(x:{swapSignature?:string;receiptSignature?:string;saleConfirmed?:boolean;receiptConfirmed?:boolean}){
  if(x.receiptConfirmed)return {action:'open-receipt',label:'Open receipt lookup',title:'Receipt confirmed',body:'Open the receipt lookup to see the finalized record.'} as const;
  if(x.receiptSignature)return {action:'check-receipt',label:'Check receipt status',title:'Receipt status pending',body:'A receipt signature is saved in this browser. Check its status on Solana. No wallet approval is needed.'} as const;
  if(x.saleConfirmed)return {action:'sign-receipt',label:'Sign the receipt',title:'Sale confirmed, receipt needs approval',body:'Your next wallet approval records the sale on Solana. It does not repeat the sale.'} as const;
  return {action:'check-sale',label:'Check sale status',title:'Sale status pending',body:'A sale signature is saved in this browser. Check its status on Solana before signing a receipt.'} as const;
}
// Decimal-safe dollars from a provider decimal string: cents at a dollar or more, three significant digits below.
export function usdText(s:string|null|undefined){
  if(typeof s!=='string'||!/^\d{1,40}(\.\d{1,200})?$/.test(s))return 'unavailable';
  const [i,f='']=s.split('.');
  if(/^0+$/.test(i)){
    const k=f.search(/[1-9]/);
    if(k<0)return '$0';
    if(k<2){const c=(BigInt(f.slice(0,2).padEnd(2,'0'))*10n+BigInt(f[2]??'0')+5n)/10n;return c>=100n?'$1.00':'$0.'+String(c).padStart(2,'0');}
    return '$0.'+f.slice(0,k+3);
  }
  const c=BigInt(i+f.slice(0,2).padEnd(2,'0'))+(Number(f[2]??'0')>=5?1n:0n);
  return '$'+(c/100n).toLocaleString('en-US')+'.'+String(c%100n).padStart(2,'0');
}
export const gapText=(ms:number|null|undefined)=>typeof ms!=='number'||!Number.isFinite(ms)||ms<0?'unavailable':ms<60000?(ms/1000).toFixed(1)+' s':(ms/60000).toFixed(1)+' min';
type Lots={amount?:string|null;costMicros?:string|null;lots?:unknown[]};
export type MarketComparison={sourceAccount:string;mint:string;amountRaw?:string;market:{source:string;at:string;available:boolean;priceUsd:string|null;indexedPoolReservesUsd:string|null;volume24hUsd:string|null;lastTradeAt:string|null};
  bid:{kind:string;outLamports:string|null;at:string|null};solUsd:{source:string;usd:string;at:string;url:string}|null;observationGapMs:number|null;markUsd:string|null;bidUsd:string|null;agreement:string;relation:string|null};
export type CostBasis={walletEstimate:Lots&{complete?:boolean}|null;confirmedPurchase:{source:string;sourceAccount:string;signature:string;amount:string;paidMint:string;paidAmount:string;usdMicros?:string|null}|null;
  remainingLots:Lots&{priceReferences?:unknown[];reason?:string|null}|null};
export type ExitMarket={available:boolean;source:string;url?:string;reason?:string;name?:string|null;priceUsd?:string|null;reserveUsd?:string|null;volume24hUsd?:string|null;markMicros?:string|null;bidMicros?:string|null;bidPercent?:string|null;bidRelation?:string|null;solUsdMicros?:string|null;solUsdAt?:string|null;lastTradeAt?:string|null;at:string};
export function marketRule(m:ExitMarket){
  if(!m.available)return 'unknown' as const;
  const reserve=m.reserveUsd?.trim()?Number(m.reserveUsd):NaN;
  const known=Number.isFinite(reserve)&&reserve>=0;
  return !m.priceUsd||known&&reserve<500?'worthless' as const:known?'valuable' as const:'unknown' as const;
}
// What each market question looks at. "all" is the default: every balance with a buyer, ranked by market anomalies.
export type MarketScope='all'|'no_price'|'small'|'differs'|'bought';
// Why a balance is worth a look, or why the market side is unknown. These are never merged:
// a token record with no price, a provider failure, a small market, a route refusal and a bid/market gap are five different facts.
export type MarketReason='no_price'|'market_unknown'|'small'|'no_route'|'differs'|'bought';
export const SMALL_MARKET_USD=500;
export const marketScopeLabel:Record<Exclude<MarketScope,'all'>,string>={no_price:'No reported price',small:'Small markets (under $500 in pools)',differs:'Price differs from offer',bought:'Previously bought'};
export const marketScopePhrase:Record<Exclude<MarketScope,'all'>,string>={no_price:'no reported price',small:'under $500 in pools',differs:'a bid far from the market estimate',bought:'a token you bought before'};
export type BoughtInfo=ReadonlyMap<string,{latestAt?:string|null}>|null|undefined;
function scanMarket(row:Row|undefined){
  const m=row?.marketComparison;
  return m?.market?.available===true&&m.sourceAccount===row?.address&&m.mint===row.mint&&m.amountRaw===row.amount?m:null;
}
function marketNumber(value:string|null|undefined){
  return value!=null&&/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)&&Number.isFinite(Number(value))?Number(value):null;
}
function plainDecimal(value:string|null|undefined){
  const m=typeof value==='string'?/^(\d+)(?:\.(\d+))?$/.exec(value):null;
  return m?{n:BigInt(m[1]+(m[2]??'')),scale:(m[2]??'').length}:null;
}
// The bid is at least twice or at most half the market estimate. Exact on plain decimals.
export function bidFarFromMark(bid:string|null|undefined,mark:string|null|undefined){
  const b=plainDecimal(bid),k=plainDecimal(mark);
  if(b&&k){
    if(k.n===0n)return false;
    const scale=Math.max(b.scale,k.scale),x=b.n*10n**BigInt(scale-b.scale),y=k.n*10n**BigInt(scale-k.scale);
    return x>=2n*y||2n*x<=y;
  }
  const bn=marketNumber(bid),kn=marketNumber(mark);
  return bn!==null&&kn!==null&&kn>0&&(bn>=2*kn||2*bn<=kn);
}
const VALUABLE_MARK_USD=0.1;
const hasBuyer=(row:Row)=>isUInt(row.quote.outLamports);
// The reasons one scan row shows, from the evidence it carries. An unusable market read is "market_unknown", never "no_price".
export function rowReasons(row:Row,bought?:BoughtInfo):MarketReason[]{
  const m=scanMarket(row),out:MarketReason[]=[];
  if(row.quote.kind==='no_route')out.push('no_route');
  if(m===null)out.push('market_unknown');
  else{
    if(!m.market.priceUsd)out.push('no_price');
    const reserves=marketNumber(m.market.indexedPoolReservesUsd);
    if(reserves!==null&&reserves<SMALL_MARKET_USD)out.push('small');
    if(bidFarFromMark(m.bidUsd,m.markUsd))out.push('differs');
  }
  if(row.purchase?.kind==='purchased'||bought?.has(row.mint))out.push('bought');
  return out;
}
// "confirmed" means this exact account's purchase was reconciled; "mint" only means the wallet bought this mint.
export const boughtKind=(row:Row,bought?:BoughtInfo)=>row.purchase?.kind==='purchased'?'confirmed' as const:bought?.has(row.mint)?'mint' as const:null;
export const marketReasonText:Record<MarketReason,string>={
  no_price:'The token has a record but no reported price.',
  market_unknown:'The market data could not be read, so the market comparison is unknown.',
  small:'Its trading pools hold under $500.',
  no_route:'Jupiter found no buyer for the whole balance.',
  differs:'The bid is at least double or at most half the market estimate.',
  bought:'The wallet bought this token before. This account\'s purchase is not confirmed.',
};
export function boughtText(kind:'confirmed'|'mint'|null){
  return kind==='confirmed'?'A purchase into this exact account was confirmed.':kind==='mint'?marketReasonText.bought:'';
}
export function rankBatchCandidates(rows:Row[],scope:MarketScope='all',bought?:BoughtInfo){
  if(scope!=='all'){
    const bid=(row:Row)=>BigInt(row.quote.outLamports!),byBid=(a:Row,b:Row)=>bid(a)>bid(b)?-1:bid(a)<bid(b)?1:a.address<b.address?-1:a.address>b.address?1:0;
    const inScope=rows.filter(row=>hasBuyer(row)&&rowReasons(row,bought).includes(scope));
    if(scope==='differs'){
      const gap=(row:Row)=>{const m=scanMarket(row),mark=marketNumber(m?.markUsd),bidUsd=marketNumber(m?.bidUsd);
        return mark!==null&&bidUsd!==null&&(mark>0||bidUsd>0)?Math.abs(mark-bidUsd)/Math.max(mark,bidUsd):0;};
      return inScope.sort((a,b)=>gap(b)-gap(a)||byBid(a,b));
    }
    if(scope==='bought'){
      const rank=(row:Row)=>boughtKind(row,bought)==='confirmed'?2:1,latest=(row:Row)=>bought?.get(row.mint)?.latestAt??'';
      return inScope.sort((a,b)=>rank(b)-rank(a)||(latest(a)<latest(b)?1:latest(a)>latest(b)?-1:0)||byBid(a,b));
    }
    return inScope.sort(byBid);
  }
  return rows.flatMap(row=>{
    const m=scanMarket(row),mark=marketNumber(m?.markUsd),bid=marketNumber(m?.bidUsd);
    if(row.quote.kind==='no_route'&&mark!==null&&mark>=VALUABLE_MARK_USD)return [{row,priority:4,weight:mark}];
    if(!isUInt(row.quote.outLamports))return [];
    if(m?.market.priceUsd===null)return [{row,priority:3,weight:0}];
    const gap=mark!==null&&bid!==null&&(mark>0||bid>0)?Math.abs(mark-bid)/Math.max(mark,bid):0;
    if(gap>=0.5)return [{row,priority:2,weight:gap}];
    const reserves=marketNumber(m?.market.indexedPoolReservesUsd);
    return [{row,priority:reserves!==null&&reserves<500?1:0,weight:0}];
  }).sort((a,b)=>b.priority-a.priority||b.weight-a.weight).map(x=>x.row);
}
// Market questions generated only from the evidence present. Counts overlap and must never be added together.
export function marketChips(rows:Row[],bought?:BoughtInfo){
  const buyers=rows.filter(hasBuyer),count=(scope:Exclude<MarketScope,'all'>)=>buyers.filter(row=>rowReasons(row,bought).includes(scope)).length;
  const everyone=rankBatchCandidates(rows);
  // The default also lists valuable balances with no buyer, so it only says "with a buyer" when that is all it holds.
  return [{scope:'all' as MarketScope,label:everyone.every(hasBuyer)?'All with a buyer':'All worth a look',count:everyone.length},
    ...(['no_price','small','differs','bought'] as const).map(scope=>({scope:scope as MarketScope,label:marketScopeLabel[scope],count:count(scope)})).filter(chip=>chip.count>0)];
}
export const chipText=(chip:{label:string;count:number})=>chip.label+' · '+chip.count;
// The market reasons of one holder preview, from the same rules.
export function exitMarketReasons(m:ExitMarket):MarketReason[]{
  if(!m.available)return ['market_unknown'];
  const out:MarketReason[]=[];
  if(!m.priceUsd)out.push('no_price');
  const reserves=marketNumber(m.reserveUsd);
  if(reserves!==null&&reserves<SMALL_MARKET_USD)out.push('small');
  const mark=isUInt(m.markMicros)?BigInt(m.markMicros):null,bid=isUInt(m.bidMicros)?BigInt(m.bidMicros):null;
  if(mark!==null&&mark>0n&&bid!==null&&(bid>=2n*mark||2n*bid<=mark))out.push('differs');
  return out;
}
// An earlier comparison is only valid for the same account, mint and exact balance it was made for.
export function comparisonCurrent(row:Pick<Row,'address'|'mint'|'amount'>|undefined,terms:{source?:string;mint?:string;amount?:string}|undefined){
  return !!row&&!!terms&&terms.source===row.address&&terms.mint===row.mint&&terms.amount===row.amount;
}
export function scanDecision(check?:{terms:ExitTerms;market:ExitMarket;simulation:SimulationView},row?:Row,noRoute=false,scope:MarketScope='all',bought?:BoughtInfo){
  const market=check?marketRule(check.market):null;
  const scanMark=scanMarket(row)?.markUsd??null;
  const mark=check?.market.available&&isUInt(check.market.markMicros)?units(check.market.markMicros,6):scanMark;
  const value=marketNumber(mark),cannotSellMark=value!==null&&value>=VALUABLE_MARK_USD?mark:null;
  const found=[...(noRoute?['no_route' as const]:[]),...(check?exitMarketReasons(check.market):row?rowReasons(row,bought).filter(r=>r!=='no_route'):[]),
    ...(row&&boughtKind(row,bought)?['bought' as const]:[])];
  const reasons=[...new Set(found)],reason=scope!=='all'&&reasons.includes(scope)?scope:reasons[0]??null;
  const base={market,scope,reasons,reason};
  if(noRoute)return {...base,verdict:'no_route' as const,margin:null,cannotSellMark};
  if(!check||check.simulation.status==='unavailable'||check.simulation.status==='passed'&&check.simulation.solChangeLamports==null)
    return {...base,verdict:'unchecked' as const,margin:null,cannotSellMark:null};
  const verdict=shownVerdict(check.terms,check.simulation);
  return {...base,verdict,margin:verdict==='unknown'?null:simulatedAdvantage(check.terms,check.simulation),cannotSellMark:verdict==='failed'?cannotSellMark:null};
}
export function summarizeScanDecisions(rows:ReturnType<typeof scanDecision>[],scope:MarketScope='all'){
  const wins=rows.filter(r=>r.market==='worthless'&&r.verdict==='sell'&&r.margin!==null);
  const byReason:Record<MarketReason,number>={no_price:0,market_unknown:0,small:0,no_route:0,differs:0,bought:0};
  for(const r of rows)for(const reason of r.reasons)byReason[reason]++;
  return {scope,inScope:scope==='all'?rows.length:rows.filter(r=>r.reasons.includes(scope)).length,byReason,
    worthless:rows.filter(r=>r.market==='worthless').length,sell:wins.length,margin:wins.length?wins.reduce((total,r)=>total+r.margin!,0n):null,
    failedValuable:rows.filter(r=>r.market==='valuable'&&r.verdict==='failed').length,cannotSell:rows.filter(r=>r.cannotSellMark!==null).length,
    notChecked:rows.filter(r=>r.verdict==='unchecked').length,marketUnknown:rows.filter(r=>r.market==='unknown').length};
}
export function marketNumbers(m:ExitMarket,outLamports:string){
  const mark=isUInt(m.markMicros)?BigInt(m.markMicros):null,bid=isUInt(m.bidMicros)?BigInt(m.bidMicros):null;
  const belowPrecision=bid===0n&&outLamports!=='0';
  return {mark,bidText:belowPrecision?'<$0.000001':bid===null?'unavailable':fineMoney(m.bidMicros),percent:m.bidPercent??null,relation:m.bidRelation??null};
}
const when=(at:string|null|undefined)=>at?at.slice(0,16).replace('T',' ')+' UTC':'time unknown';
const sourceName=(s:string)=>s==='coingecko_trades'?'CoinGecko wallet trades':s==='rpc_derived'?'Solana transaction':'unknown source';
// Display-only view of the scan's CoinGecko mark against the Jupiter bid and its three cost-basis kinds.
// It is never stored, saved for recovery or exported.
export function evidenceView(j:{marketComparison?:MarketComparison|null;costBasis?:CostBasis|null}|null,source:string,mint:string,holder?:{quote:{outLamports:string;at:string};market:ExitMarket},expectedAmount?:string){
  const m=j?.marketComparison;
  if(!m||m.sourceAccount!==source||m.mint!==mint||expectedAmount!==undefined&&m.amountRaw!==expectedAmount)return null;
  const coingecko=(holder?.market.source??m.market.source)==='coingecko',c=j?.costBasis,p=c?.confirmedPurchase&&c.confirmedPurchase.sourceAccount===source?c.confirmedPurchase:null;
  const market=holder?.market,amounts=holder?marketNumbers(holder.market,holder.quote.outLamports):null;
  const lastTrade=market?market.lastTradeAt:m.market.lastTradeAt;
  const relation=amounts?amounts.relation:m.relation??(m.agreement==='agree'?'equal':null);
  const lots=(x:Lots|null|undefined)=>Array.isArray(x?.lots)?x.lots.length:0;
  const paid=(x:NonNullable<typeof p>)=>isUInt(x.paidAmount)?x.paidMint==='So11111111111111111111111111111111111111112'?sols(x.paidAmount):x.paidMint==='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'?units(x.paidAmount,6)+' USDC':'unknown amount':'unknown amount';
  return {
    comparison:{provider:coingecko?'CoinGecko':'GeckoTerminal',providerUrl:coingecko?'https://www.coingecko.com/en/api':'https://www.geckoterminal.com/',marketAt:market?.at??m.market.at,bidAt:holder?.quote.at??m.bid.at,
      mark:market?(market.markMicros==='0'?'<$0.000001':isUInt(market.markMicros)?fineMoney(market.markMicros):'unavailable'):usdText(m.markUsd),bid:amounts?.bidText??usdText(m.bidUsd),bidLamports:holder?.quote.outLamports??m.bid.outLamports,
      ...(holder?{percent:amounts?.percent??null}:{}),
      agreement:relation==='equal'?'The bid equals the market mark exactly.':relation==='bid_below_mark'?'The bid is below the market mark.':relation==='bid_above_mark'?'The bid is above the market mark.':'Comparison unavailable: a mark or a SOL rate is missing.',
      gap:gapText(holder&&market?(market.available?Math.abs(Date.parse(market.at)-Date.parse(holder.quote.at)):null):m.observationGapMs),solRate:market?(isUInt(market.solUsdMicros)?money(market.solUsdMicros)+' per SOL, CoinGecko, '+when(market.solUsdAt):'unavailable'):m.solUsd?usdText(m.solUsd.usd)+' per SOL, CoinGecko, '+when(m.solUsd.at):'unavailable',
      reserves:market?usdText(market.reserveUsd):m.market.available?usdText(m.market.indexedPoolReservesUsd):'unavailable',volume:market?usdText(market.volume24hUsd):m.market.available?usdText(m.market.volume24hUsd):'unavailable',lastTrade:lastTrade?when(lastTrade):'unavailable'},
    cost:[
      {kind:'Wallet estimate',cost:isUInt(c?.walletEstimate?.costMicros)?money(c!.walletEstimate!.costMicros):'unavailable',signature:null,
        detail:c?.walletEstimate?lots(c.walletEstimate)+' lots from CoinGecko wallet trades across the whole wallet · history '+(c.walletEstimate.complete?'complete':'incomplete'):'unavailable'},
      {kind:'Confirmed buy',cost:p&&isUInt(p.usdMicros)?money(p.usdMicros):'unavailable',signature:p?.signature??null,
        detail:p?sourceName(p.source)+' into this account · '+paid(p)+' paid':'No buy into this exact account was confirmed.'},
      {kind:'Remaining lots',cost:isUInt(c?.remainingLots?.costMicros)?money(c!.remainingLots!.costMicros):'unavailable',signature:null,
        detail:c?.remainingLots?lots(c.remainingLots)+' lots from this account\'s Solana history'+(Array.isArray(c.remainingLots.priceReferences)&&c.remainingLots.priceReferences.length?', priced with CoinGecko history':'')+(c.remainingLots.reason?' · '+c.remainingLots.reason:''):'unavailable'},
    ],
  };
}

// One result screen for the recorded check and for a live batch: clear sells ranked first, everything else behind a disclosure.
export type CheckVerdict=ReturnType<typeof shownVerdict>|'no_route'|'unchecked'|'unavailable';
export type CheckItemInput={key:string;mint:string;name?:string|null;priceUsd?:string|null;reserveUsd?:string|null;provider?:string|null;check?:{terms:ExitTerms;simulation:SimulationView}|null;state?:'no_route'|'unchecked'|'unavailable';reasons?:MarketReason[];bought?:'confirmed'|'mint'|null;cannotSellMark?:string|null;markProvider?:string|null;scanMarketAt?:string;scanMarkAt?:string};
// Token names are provider text: drop control and direction characters and cap the length.
export const cleanName=(s:unknown)=>typeof s==='string'?s.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,'').trim().slice(0,40)||null:null;
export function checkItem(x:CheckItemInput){
  const verdict:CheckVerdict=x.check?shownVerdict(x.check.terms,x.check.simulation):x.state??'unchecked';
  const lamports=x.check&&verdict!=='unknown'&&verdict!=='failed'?simulatedAdvantage(x.check.terms,x.check.simulation):null;
  return {key:x.key,mint:x.mint,name:cleanName(x.name),bidLamports:x.check?.terms.quote.outLamports??null,priced:x.priceUsd===undefined?null:Boolean(x.priceUsd),reserveUsd:x.reserveUsd??null,provider:providerLabel(x.provider),verdict,lamports,clear:verdict==='sell'&&lamports!==null&&lamports>0n,
    reasons:x.reasons?.filter(r=>r!=='no_route'&&r!=='bought')??[],bought:x.bought??null,cannotSellMark:x.cannotSellMark??null,markProvider:providerLabel(x.markProvider??x.provider),
    scanMarketAt:x.scanMarketAt,scanMarkAt:x.scanMarkAt,
    extras:x.check?.simulation.status==='passed'?simulationExtras(x.check.simulation):[]};
}
export function liveCheckItem(row:Row,check?:Parameters<typeof scanDecision>[0],noRoute=false,unavailable=false,scope:MarketScope='all',bought?:BoughtInfo){
  const decision=scanDecision(check,row,noRoute,scope,bought),scan=scanMarket(row),market=check?.market;
  const previewMark=market?.available&&isUInt(market.markMicros);
  return checkItem({key:row.address,mint:row.mint,name:cleanName(market?.name)??cleanName(row.label)??cleanName(row.symbol),
    priceUsd:market?(market.available?market.priceUsd??null:undefined):scan?.market.priceUsd,
    reserveUsd:market?(market.available?market.reserveUsd:null):scan?.market.indexedPoolReservesUsd,
    provider:market?.source??scan?.market.source,scanMarketAt:market?undefined:scan?.market.at,
    check,state:noRoute?'no_route':unavailable?'unavailable':'unchecked',reasons:decision.reasons,bought:boughtKind(row,bought),
    cannotSellMark:decision.cannotSellMark,markProvider:previewMark?market.source:scan?.market.source,scanMarkAt:previewMark?undefined:scan?.market.at});
}
// Which provider's data a check used: GeckoTerminal when that was the market source, else CoinGecko.
export const providerLabel=(source:string|null|undefined)=>source==='geckoterminal'?'GeckoTerminal' as const:'CoinGecko' as const;
export const providerUrl=(p:string)=>p==='GeckoTerminal'?'https://www.geckoterminal.com/':'https://www.coingecko.com/en/api';
// Definite outcomes that are not a clear sell. They are not uncertain: the answer is known.
export const notAheadVerdicts:CheckVerdict[]=['burn','tie','failed','no_route'];
export type CheckItem=ReturnType<typeof checkItem>;
export function summarizeChecks(items:CheckItem[],minLamports:bigint|null=null){
  // The personal threshold only hides clear sells below it, by exact lamports. Everything else stays in its own group.
  const everyClear=items.filter(i=>i.clear),belowThreshold=minLamports===null?[]:everyClear.filter(i=>i.lamports!<minLamports);
  const clear=everyClear.filter(i=>!belowThreshold.includes(i)).sort((a,b)=>a.lamports===b.lamports?0:a.lamports!>b.lamports!?-1:1);
  const total=clear.reduce((t,i)=>t+i.lamports!,0n),leader=clear[0]??null;
  // Tenths of a percent, rounded half up from exact lamports.
  const shareTenths=leader&&total>0n?(leader.lamports!*2000n/total+1n)/2n:null;
  const checkAgain=items.filter(i=>i.cannotSellMark!==null),notAhead=items.filter(i=>!i.clear&&i.cannotSellMark===null&&notAheadVerdicts.includes(i.verdict));
  return {checked:items.length,clear,belowThreshold,others:clear.slice(1),notAhead,checkAgain,uncertain:items.filter(i=>!i.clear&&i.cannotSellMark===null&&!notAheadVerdicts.includes(i.verdict)),total,leader,shareTenths,unpriced:items.filter(i=>i.priced===false).length};
}
export const shareText=(tenths:bigint)=>(tenths/10n)+'.'+(tenths%10n)+'%';
export const plural=(n:number,one:string,many:string)=>n+' '+(n===1?one:many);
export const checkLabel:Record<CheckVerdict,string>={sell:'Selling came out ahead',depends:'The final price could change the answer',burn:'Burning came out ahead',tie:'Selling and burning came out even',
  failed:'The sale failed the check',unknown:'No clear answer',no_route:'Couldn\'t find a buyer',unchecked:'Could not be checked',unavailable:'Check unavailable'};
export function marketBadge(item:CheckItem,rate:string|null){
  const price=item.priced===null?'market data unavailable':item.priced?'price reported':'no reported price';
  const reserves=usdText(item.reserveUsd);
  const market=`${item.scanMarketAt?'Earlier scan, '+when(item.scanMarketAt)+' · ':''}${item.provider}: ${price}${reserves==='unavailable'?'':' · '+reserves+' in indexed pools'}`;
  if(item.bidLamports!==null)return market+' · Gross Jupiter offer: '+(rateDollars(BigInt(item.bidLamports),rate,false)||sols(item.bidLamports));
  const bid=item.verdict==='no_route'?'no buyer found':item.verdict==='unavailable'?'check unavailable':'not checked';
  return market+' · Jupiter: '+bid;
}
// The market side of a row's reason, one sentence per distinct fact. Each case keeps its own wording.
function marketNote(i:CheckItem){
  const notes=i.reasons.flatMap(r=>r==='no_price'?[i.provider+' had no reported token price. ']:r==='small'?[i.provider+' showed under $500 in pools. ']:
    r==='differs'?[marketReasonText.differs+' ']:r==='market_unknown'?[marketReasonText.market_unknown+' ']:[]);
  const bought=boughtText(i.bought);
  const market=notes.length?notes.join(''):i.priced===false?i.provider+' had no reported token price. ':'';
  return (market&&i.scanMarketAt?'Earlier scan, '+when(i.scanMarketAt)+'. ':'')+market+(bought?bought+' ':'');
}
export function checkReason(i:CheckItem){
  if(i.cannotSellMark!==null){
    const mark=usdText(i.cannotSellMark),value=mark==='unavailable'?'$'+i.cannotSellMark:mark;
    const why=i.verdict==='failed'?'The quoted sale failed simulation.':'We could not find a buyer for your full balance.';
    const earlier=i.scanMarkAt?'Earlier scan, '+when(i.scanMarkAt)+' · ':'';
    const unknown=i.reasons.includes('market_unknown')?marketReasonText.market_unknown+' ':'';
    return `${unknown}${earlier}${i.markProvider} estimates this balance at ${value}. ${why} You can keep it and check again later.`;
  }
  switch(i.verdict){
    case 'sell':return marketNote(i)+'A buyer was available for the whole balance. The sale was simulated without signing and passed.';
    case 'depends':return marketNote(i)+'A buyer was available, but selling is ahead only at the quoted price, not at the lowest quoted return. The sale was simulated without signing and passed.';
    case 'burn':return marketNote(i)+'After fees and separate account changes, the simulated sale returned less than burning.';
    case 'tie':return marketNote(i)+'Selling and burning came out even.';
    case 'failed':return marketNote(i)+'The sale was simulated without signing and failed, so this sale would not go through as quoted.';
    case 'unknown':return marketNote(i)+'The quote left out some fees or the simulation could not say, so there is no clear answer.';
    case 'no_route':return marketNote(i)+'No buyer was found for the whole balance.';
    case 'unavailable':return 'The sale check could not finish. There is no clear answer yet. Try again later.';
    default:return marketNote(i)+'This balance could not be checked.';
  }
}
// Dollars from exact lamports and one stated SOL/USD rate (micro-dollars per SOL). The rate is never fetched here.
export function rateDollars(lamports:bigint,rateMicros:string|null|undefined,signed=true){
  if(!isUInt(rateMicros)||rateMicros==='0')return '';
  const negative=lamports<0n,abs=negative?-lamports:lamports,cents=(abs*BigInt(rateMicros)/1000000000n+5000n)/10000n;
  const sign=negative?'-':signed?'+':'';
  if(cents===0n)return abs>0n?sign+'<$0.01':'$0.00';
  return sign+'$'+(cents/100n).toLocaleString('en-US')+'.'+String(cents%100n).padStart(2,'0');
}
export const checkDate=(at:string)=>{
  const d=new Date(at);
  return Number.isNaN(d.getTime())?'date unknown':d.getUTCDate()+' '+['January','February','March','April','May','June','July','August','September','October','November','December'][d.getUTCMonth()]+' '+d.getUTCFullYear();
};
// The fixture captured from the live read-only APIs (web/ui/recorded-check.json). Only what the screen needs.
export type RecordedCheck={schema:string;source:string;readOnly:boolean;wallet:string;scannedAt:string;finishedAt:string;accountsLoaded:number;accountsTotal:number|null;
  solUsd:{provider:string;micros:string;at:string};
  // Each row holds the scan row and the /api/exit preview response exactly as the API returned them.
  rows:{row:{address:string;mint:string;amount:string}&Record<string,unknown>;preview:{terms:ExitTerms;market:ExitMarket;simulation:SimulationView}}[]};
// The scan row as the recorded file stores it. Its market read is part of the recording, so no request is made.
const recordedScanRow=(r:RecordedCheck['rows'][number])=>r.row as unknown as Row;
export function recordedRows(c:RecordedCheck,scope:MarketScope='all'){
  if(scope==='all')return c.rows;
  const byAddress=new Map(c.rows.map(r=>[r.row.address,r]));
  return rankBatchCandidates(c.rows.map(recordedScanRow),scope).flatMap(row=>byAddress.get(row.address)??[]);
}
export const recordedChips=(c:RecordedCheck)=>marketChips(c.rows.map(recordedScanRow));
export function recordedItems(c:RecordedCheck,scope:MarketScope='all'){
  return recordedRows(c,scope).map(r=>liveCheckItem(recordedScanRow(r),r.preview,false,false,scope));
}
export function recordedTeaser(c:RecordedCheck){
  const s=summarizeChecks(recordedItems(c)),date=checkDate(c.scannedAt);
  const body=plural(s.unpriced,'token had','tokens had')+' no reported price. '+(s.clear.length?s.clear.length+' still showed a clear benefit from selling.':'None showed a clear benefit from selling.');
  return {date,unpriced:s.unpriced,clear:s.clear.length,body,text:'Recorded check \u00b7 '+date+': '+body};
}

// The headline for a result screen. A market question names itself; the default keeps the plain wording.
export function resultHeadline(scope:MarketScope,checked:number,clear:number,minLabel:string|null=null,hidden=0){
  // Under a personal minimum that hid clear sells, the headline says so instead of claiming nothing was ahead.
  const met=minLabel!==null&&hidden>0?' at your '+minLabel+' minimum':'';
  if(scope==='all')return clear?plural(clear,'balance was','balances were')+' worth a second look'+met+'.':met?'No balance met your '+minLabel+' minimum.':'No balance showed a clear benefit from selling.';
  const phrase=marketScopePhrase[scope];
  return clear?'Of '+plural(checked,'balance','balances')+' with '+phrase+', '+plural(clear,'was','were')+' worth a second look'+met+'.':
    met?'Of '+plural(checked,'balance','balances')+' with '+phrase+', none met your '+minLabel+' minimum.':
    'None of the '+plural(checked,'balance','balances')+' with '+phrase+' showed a clear benefit from selling.';
}
// "Only show differences of at least". Dollar choices need a fresh SOL/USD rate; "Any" never does.
export type MinDifference='any'|'0.10'|'0.50'|'1';
export const minDifferenceChoices:{id:MinDifference;label:string;micros:bigint}[]=[
  {id:'any',label:'Any',micros:0n},{id:'0.10',label:'$0.10',micros:100000n},{id:'0.50',label:'$0.50',micros:500000n},{id:'1',label:'$1',micros:1000000n}];
// A dollar threshold becomes the smallest whole number of lamports worth at least that much at the stated rate.
export function minDifferenceOptions(rate:SolRate|null|undefined,now=Date.now()){
  const usable=solRateExpires(rate,now)!==null;
  return minDifferenceChoices.map(c=>({...c,disabled:c.id!=='any'&&!usable,
    lamports:c.id==='any'?null:usable?(c.micros*1000000000n+BigInt(rate!.solUsdMicros!)-1n)/BigInt(rate!.solUsdMicros!):null}));
}
// Null means no threshold is applied: "Any", or a dollar choice whose rate is missing or stale.
export const minDifferenceLamports=(id:MinDifference,rate:SolRate|null|undefined,now=Date.now())=>minDifferenceOptions(rate,now).find(o=>o.id===id&&!o.disabled)?.lamports??null;
// How much of the wallet a result covers. It never claims a whole wallet when accounts were left out.
export function coverageLine(loaded:number,total:number|null|undefined){
  if(!Number.isSafeInteger(total)||total!<loaded)return loaded+' accounts loaded';
  return total===loaded?'All '+loaded.toLocaleString('en-US')+' accounts loaded':loaded.toLocaleString('en-US')+' of '+total!.toLocaleString('en-US')+' accounts loaded';
}
// The reply of a purchase-discovery read (GET /api/scan?discover=purchased), reduced to what the screen needs.
export type Discovery={wallet:string;rows:Row[];accountsTotal:number|null;accountsMatched:number;accountsReturned:number;windowDays:number;historyComplete:boolean;
  unavailable:string|null;reconciledAccounts:string[];mints:Map<string,{latestAt:string|null}>};
export function readDiscovery(result:unknown,wallet:string):Discovery|null{
  const r=result as {wallet?:unknown;rows?:unknown;tokenAccounts?:unknown;discovery?:Record<string,unknown>|null}|null;
  const d=r?.discovery;
  if(!r||r.wallet!==wallet||!Array.isArray(r.rows)||!d||d.kind!=='purchased'||!Array.isArray(d.purchasedMints))return null;
  const mints=new Map<string,{latestAt:string|null}>();
  for(const m of d.purchasedMints as {mint?:unknown;latestAt?:unknown}[])if(typeof m?.mint==='string')mints.set(m.mint,{latestAt:typeof m.latestAt==='string'?m.latestAt:null});
  return {wallet,rows:r.rows as Row[],accountsTotal:Number.isSafeInteger(r.tokenAccounts)?r.tokenAccounts as number:null,accountsMatched:Number(d.accountsMatched)||0,accountsReturned:Number(d.accountsReturned)||0,
    windowDays:Number(d.windowDays)||90,historyComplete:d.historyComplete===true,unavailable:typeof d.unavailable==='string'?d.unavailable:null,
    reconciledAccounts:Array.isArray(d.reconciledAccounts)?(d.reconciledAccounts as unknown[]).filter((x):x is string=>typeof x==='string'):[],mints};
}
export function discoveryNote(d:Discovery){
  if(d.unavailable)return 'Purchase history is unknown: '+d.unavailable;
  const accounts=d.accountsTotal===null?'':' of '+d.accountsTotal.toLocaleString('en-US')+' token accounts';
  const shown=d.accountsMatched>d.accountsReturned?'The '+d.accountsReturned+' most recently bought of '+d.accountsMatched+' matching accounts were loaded. ':d.accountsMatched?d.accountsMatched+' matching '+(d.accountsMatched===1?'account was':'accounts were')+' loaded. ':'No held token matched a purchase. ';
  return shown+'Based on CoinGecko wallet trades from the last '+d.windowDays+' days'+(d.historyComplete?'':', which may be incomplete')+'. This looked at the purchases for tokens held'+accounts+', not at every account in the wallet. '+
    (d.reconciledAccounts.length?plural(d.reconciledAccounts.length,'account has','accounts have')+' a confirmed purchase. ':'No account\'s purchase was confirmed; each match means the wallet bought that token, not that this account received it.');
}

// Keep the measured deposit separate from trade proceeds and from the optional pump.fun refund.
import type {ReclaimBatch,ReclaimSummary} from '../lib/server/reclaim.ts';
import type {Connection,VersionedTransaction} from '@solana/web3.js';
import type {SolanaSignTransactionFeature} from '@solana/wallet-standard-features';
import type {Wallet} from './wallet.ts';

export type ReclaimPosition=Pick<ReclaimSummary['positions'][number],'depositLamports'|'surplusLamports'>;
export type RegisteredProvider=Parameters<typeof import('./wallet-standard.ts').adaptRegistered>[0];
export const reclaimLimit=6; // The same-origin relay accepts at most six sends per minute.
const token22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const classicToken='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const pumpProgram='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export function canReclaim(owner:string,connected:string,cluster:Cluster|null,scanMode?:Scan['mode']){
  return !!connected&&owner===connected&&cluster==='mainnet-beta'&&scanMode==='mainnet-readonly';
}
export function depositLine(totals:ReclaimPosition,rate?:SolRate|null,now=Date.now()){
  const amount=(lamports:string)=>{
    const usd=solRateExpires(rate,now)!==null?rateDollars(BigInt(lamports),rate?.solUsdMicros,false):'';
    return sols(lamports)+(usd?' (about '+usd+')':'');
  };
  return 'This wallet holds '+amount(totals.depositLamports)+' in token-account deposits. '+
    (totals.surplusLamports==='0'?"None is above today's minimum.":amount(totals.surplusLamports)+" of it is above today's minimum and can come back to you without selling or burning anything.");
}
export function scanSolRate(rows:Row[],markets:(ExitMarket|null|undefined)[],now=Date.now()){
  // The scan uses decimal USD, the detailed check uses integer micros. Never infer a rate from a token bid.
  const rates:SolRate[]=rows.flatMap(row=>{
    const price=row.marketComparison?.solUsd;
    if(!price||price.source!=='coingecko'||!/^\d{1,10}(?:\.\d{1,18})?$/.test(price.usd))return [];
    const [whole,frac='']=price.usd.split('.');
    return [{solUsdAt:price.at,solUsdMicros:String(BigInt(whole+frac.padEnd(6,'0').slice(0,6)))}];
  });
  return [...rates,...markets].reduce<SolRate|null>((best,rate)=>
    rate&&(solRateExpires(rate,now)??0)>(solRateExpires(best,now)??0)?rate:best,null);
}
export function recordedDeposits(check:RecordedCheck){
  // Only these captured Token-2022 rows have the known 170-byte layout (ImmutableOwner only).
  const out=new Map<string,ReclaimPosition>();
  for(const {row} of check.rows){
    if(row.program!==token22||!Array.isArray(row.tokenExtensions)||row.tokenExtensions.length!==1||
      row.tokenExtensions[0]!=='immutableOwner'||row.lamports!==1513840)continue;
    out.set(row.address,{depositLamports:String(row.lamports),surplusLamports:String(BigInt(row.lamports)-767350n)});
  }
  return out;
}
function requireReclaim(condition:unknown,message='The reclaim review did not match this wallet and its deposits. Check holdings again.'):asserts condition{
  if(!condition)throw Error(message);
}
export function checkDeposits(data:ReclaimSummary){
  requireReclaim(data&&Array.isArray(data.positions)&&Number.isSafeInteger(data.accounts)&&Number.isSafeInteger(data.nativeAccounts)&&data.nativeAccounts>=0&&
    data.positions.length+data.nativeAccounts===data.accounts&&typeof data.pumpAccumulator?.exists==='boolean'&&isUInt(data.pumpAccumulator.lamports)&&Number.isFinite(Date.parse(data.at)));
  const addresses=new Set<string>();
  let gross=0n,surplus=0n,count=0;
  for(const p of data.positions){
    requireReclaim(p&&!addresses.has(p.address)&&/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.address)&&[token22,classicToken].includes(p.program)&&
      isUInt(p.depositLamports)&&isUInt(p.surplusLamports)&&BigInt(p.depositLamports)>=BigInt(p.surplusLamports));
    addresses.add(p.address);gross+=BigInt(p.depositLamports);surplus+=BigInt(p.surplusLamports);
    if(p.surplusLamports!=='0')count++;
  }
  requireReclaim(String(gross)===data.depositLamports&&String(surplus)===data.surplusLamports&&count===data.accountsWithSurplus);
  return data;
}

// Independently rebuild every byte: no lookup tables, extra signers, transfers, tips or arbitrary close destinations.
export async function inspectReclaim(batch:ReclaimBatch,deposits:ReclaimSummary,owner:string,cursor:number,completed:ReadonlySet<string>){
  const {PublicKey,TransactionMessage,VersionedTransaction,ComputeBudgetProgram,TransactionInstruction}=await import('@solana/web3.js');
  const {Buffer}=await import('buffer');
  requireReclaim(batch?.wallet===owner&&Array.isArray(batch.transactions)&&batch.transactions.length<=reclaimLimit&&
    Number.isSafeInteger(batch.lastValidBlockHeight)&&batch.lastValidBlockHeight>0&&Number.isSafeInteger(batch.excludedAccounts)&&batch.excludedAccounts>=0&&
    (batch.nextCursor===null||Number.isSafeInteger(batch.nextCursor)&&batch.nextCursor>cursor));
  const wallet=new PublicKey(owner),byAddress=new Map(deposits.positions.map(p=>[p.address,p])),seen=new Set(completed);
  const packets:VersionedTransaction[]=[];
  let net=0n,fees=0n;
  for(const [index,item] of batch.transactions.entries()){
    const pump=item.kind==='pump';
    requireReclaim((pump||item.kind==='withdraw')&&Array.isArray(item.accounts)&&item.accounts.length>=1&&item.accounts.length<=19&&
      typeof item.transaction==='string'&&item.transaction.length<=1644&&isUInt(item.expectedChangeLamports)&&BigInt(item.expectedChangeLamports)>0n&&
      isUInt(item.feeLamports)&&BigInt(item.feeLamports)>0n);
    const ixs=[ComputeBudgetProgram.setComputeUnitLimit({units:pump?100000:10000+3000*item.accounts.length})];
    let gross=0n;
    for(const source of item.accounts){
      requireReclaim(!seen.has(source)&&source!==owner);
      seen.add(source);
      if(pump){
        const programId=new PublicKey(pumpProgram);
        const accumulator=PublicKey.findProgramAddressSync([Buffer.from('user_volume_accumulator'),wallet.toBuffer()],programId)[0];
        const event=PublicKey.findProgramAddressSync([Buffer.from('__event_authority')],programId)[0];
        requireReclaim(cursor===0&&index===0&&item.accounts.length===1&&deposits.pumpAccumulator.exists&&accumulator.toBase58()===source);
        ixs.push(new TransactionInstruction({programId,data:Buffer.from([249,69,164,218,150,103,84,138]),
          keys:[wallet,accumulator,event,programId].map((pubkey,i)=>({pubkey,isWritable:i<2,isSigner:i===0}))}));
        gross=BigInt(deposits.pumpAccumulator.lamports);
      }else{
        const p=byAddress.get(source);
        requireReclaim(p&&[classicToken,token22].includes(p.program)&&BigInt(p.surplusLamports)>=1000n);
        gross+=BigInt(p.surplusLamports);
        ixs.push(new TransactionInstruction({programId:new PublicKey(p.program),data:Buffer.from([38]),
          keys:[new PublicKey(source),wallet,wallet].map((pubkey,i)=>({pubkey,isWritable:i<2,isSigner:i===2}))}));
      }
    }
    const packet=new VersionedTransaction(new TransactionMessage({payerKey:wallet,recentBlockhash:batch.blockhash,instructions:ixs}).compileToV0Message());
    const wire=packet.serialize();
    requireReclaim(wire.length<1232&&Buffer.from(wire).toString('base64')===item.transaction&&
      gross===BigInt(item.expectedChangeLamports)+BigInt(item.feeLamports));
    packets.push(packet);net+=BigInt(item.expectedChangeLamports);fees+=BigInt(item.feeLamports);
  }
  requireReclaim(String(net)===batch.expectedChangeLamports&&String(fees)===batch.feeLamports);
  return packets;
}

// The active adapter and registered wallet are captured together at connect, never rediscovered before signing.
export function reclaimSigner(provider:Wallet,registered:RegisteredProvider|undefined,owner:string){
  const ensureAccount=()=>requireReclaim(provider.publicKey?.toString()===owner,'Wallet changed. Check holdings again.');
  if(registered){
    const account=registered.accounts.find(a=>a.address===owner&&a.chains.includes('solana:mainnet')&&a.features.includes('solana:signTransaction'));
    const feature=(registered.features as Partial<SolanaSignTransactionFeature>)['solana:signTransaction'];
    requireReclaim(account&&provider.supportsV0&&feature&&feature.supportedTransactionVersions.includes(0),'Choose a wallet with v0 transaction support.');
    return {async signAllTransactions(txs:VersionedTransaction[]){
      ensureAccount();
      const {PublicKey,VersionedTransaction}=await import('@solana/web3.js');
      requireReclaim(new PublicKey(account.publicKey).toBase58()===owner&&registered.accounts.includes(account));
      const out=await feature.signTransaction(...txs.map(tx=>({account,chain:'solana:mainnet' as const,transaction:tx.serialize()})));
      ensureAccount();
      requireReclaim(out.length===txs.length&&registered.accounts.includes(account));
      return out.map(x=>VersionedTransaction.deserialize(x.signedTransaction));
    }};
  }
  // Injected wallets expose the same method names for legacy and versioned inputs.
  const native=provider as unknown as {
    signAllTransactions?(txs:VersionedTransaction[]):Promise<VersionedTransaction[]>;
    signTransaction(tx:VersionedTransaction):Promise<VersionedTransaction>;
  };
  requireReclaim(provider.supportsV0!==false,'Choose a wallet with v0 transaction support.');
  return native.signAllTransactions?{signAllTransactions:(txs:VersionedTransaction[])=>native.signAllTransactions!(txs)}:
    {signTransaction:(tx:VersionedTransaction)=>provider.signVersionedTransaction?provider.signVersionedTransaction(tx):native.signTransaction(tx)};
}

export type ReclaimRecord={signature:string;state:'pending'|'confirmed'|'failed';net:string|null};
type ReclaimRpc=Pick<Connection,'getGenesisHash'|'isBlockhashValid'|'getFeeForMessage'|'sendRawTransaction'|'getSignatureStatuses'>;
export async function reclaimStatus(rpc:Pick<Connection,'getSignatureStatuses'>,signature:string):Promise<ReclaimRecord['state']>{
  const status=(await rpc.getSignatureStatuses([signature],{searchTransactionHistory:true})).value[0];
  if(!status||!['confirmed','finalized'].includes(status.confirmationStatus??''))return 'pending';
  return status.err===null?'confirmed':'failed';
}
// Only count an observed fee-payer delta when the chain returned the exact reviewed, signed transaction.
export async function observedReclaim(signature:string,wire:Uint8Array,transport:typeof fetch=fetch){
  try{
    const r=await transport('/api/rpc',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(9000),
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'getTransaction',params:[signature,{encoding:'base64',commitment:'confirmed',maxSupportedTransactionVersion:0}]})});
    if(!r.ok)return null;
    const result=(await r.json()).result,meta=result?.meta;
    const {Buffer}=await import('buffer');
    if(meta?.err!==null||result.transaction?.[1]!=='base64'||result.transaction[0]!==Buffer.from(wire).toString('base64'))return null;
    const pre=meta.preBalances?.[0],post=meta.postBalances?.[0];
    if(!Number.isSafeInteger(pre)||pre<0||!Number.isSafeInteger(post)||post<0)return null;
    return String(BigInt(post)-BigInt(pre));
  }catch{return null;}
}
function reclaimTerms(batch:ReclaimBatch,deposits:ReclaimSummary){
  const programs=new Map(deposits.positions.map(p=>[p.address,p.program]));
  return JSON.stringify(batch.transactions.map(t=>[t.kind,t.feeLamports,t.expectedChangeLamports,
    t.accounts.map(address=>[address,programs.get(address)])]));
}
export async function runReclaim(args:{
  batch:ReclaimBatch;deposits:ReclaimSummary;owner:string;cursor:number;completed:ReadonlySet<string>;
  refresh:()=>Promise<{batch:ReclaimBatch;deposits:ReclaimSummary}>;onSigning?:()=>void;
  onFees?:(batch:ReclaimBatch)=>void;
  rpc:ReclaimRpc;signer:{signTransaction?:(tx:VersionedTransaction)=>Promise<VersionedTransaction>;signAllTransactions?:(txs:VersionedTransaction[])=>Promise<VersionedTransaction[]>};
  active:()=>boolean;record:(r:ReclaimRecord,accounts:string[])=>void;transport?:typeof fetch;
}){
  const {owner,cursor,completed,rpc,signer,active,record}=args;
  const {signatureId,checkSignedWithOverhead}=await import('./wallet.ts');
  const check=()=>requireReclaim(active(),'Wallet changed. Stopped this batch.');
  check();
  let {batch,deposits}=args;
  checkDeposits(deposits);
  let packets=await inspectReclaim(batch,deposits,owner,cursor,completed);
  requireReclaim(packets.length>0,'No positive simulated return for this batch.');
  requireReclaim(await rpc.getGenesisHash()==='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d','Could not verify Solana Mainnet.');
  const feesMatch=async()=>{
    for(const [i,tx] of packets.entries()){
      const {value}=await rpc.getFeeForMessage(tx.message,'confirmed');
      requireReclaim(value!==null&&isUInt(String(value)),'The network fee is unavailable.');
      if(String(value)!==batch.transactions[i].feeLamports)return false;
    }
    return true;
  };
  if(!(await rpc.isBlockhashValid(batch.blockhash,{commitment:'confirmed'})).value||!await feesMatch()){
    check();
    ({batch,deposits}=await args.refresh());
    check();
    checkDeposits(deposits);
    packets=await inspectReclaim(batch,deposits,owner,cursor,completed);
    requireReclaim(packets.length>0,'No positive simulated return for this batch.');
    if(reclaimTerms(batch,deposits)!==reclaimTerms(args.batch,args.deposits))return {changed:true,batch,deposits};
    requireReclaim(await feesMatch(),'The network fee changed. Review deposits again.');
  }
  const originals=packets.map(tx=>tx.message.serialize());
  const fresh=async()=>{
    check();
    requireReclaim((await rpc.isBlockhashValid(batch.blockhash,{commitment:'confirmed'})).value,
      'The transaction window expired. Review the remaining deposits again.');
    check();
  };
  // Validate the entire wallet batch before sending even the first approved packet.
  const validate=async(tx:VersionedTransaction,i:number)=>{
    const {VersionedTransaction}=await import('@solana/web3.js');
    const frozen=VersionedTransaction.deserialize(tx.serialize());
    const {priorityFee}=await checkSignedWithOverhead(originals[i],frozen,owner);
    requireReclaim(BigInt(batch.transactions[i].expectedChangeLamports)>priorityFee,
      'The wallet priority fee leaves no positive return for transaction '+(i+1)+'. Stopped this batch.');
    return {wire:frozen.serialize(),signature:signatureId(frozen.signatures[0]),priorityFee};
  };
  const updateFees=(fees:bigint[])=>{
    const total=fees.reduce((sum,fee)=>sum+fee,0n);
    if(!total)return;
    check();
    const adjusted=(item:{feeLamports:string;expectedChangeLamports:string},fee:bigint)=>({
      feeLamports:String(BigInt(item.feeLamports)+fee),expectedChangeLamports:String(BigInt(item.expectedChangeLamports)-fee)
    });
    batch={...batch,...adjusted(batch,total),transactions:batch.transactions.map((item,i)=>({...item,...adjusted(item,fees[i])}))};
    args.onFees?.(batch);
  };
  let approved:Awaited<ReturnType<typeof validate>>[]|undefined;
  if(signer.signAllTransactions){
    await fresh();
    args.onSigning?.();
    const signed=await signer.signAllTransactions(packets);
    check();
    requireReclaim(signed.length===originals.length);
    approved=await Promise.all(signed.map(validate));
    updateFees(approved.map(packet=>packet.priorityFee));
  }
  for(const [i,tx] of packets.entries()){
    if(!approved){
      await fresh();
      if(i===0)args.onSigning?.();
    }
    const {wire,signature,priorityFee}=approved?approved[i]:await validate(await signer.signTransaction!(tx),i);
    if(!approved)updateFees(packets.map((_,index)=>index===i?priorityFee:0n));
    await fresh();
    const accounts=batch.transactions[i].accounts;
    // Mark pending before handing bytes to the relay. A timeout is not proof that it failed.
    record({signature,state:'pending',net:null},accounts);
    const sent=await rpc.sendRawTransaction(wire,{skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0});
    requireReclaim(sent===signature,'Unexpected relay response. Check the pending signature before continuing.');
    let status:ReclaimRecord['state']='pending';
    for(let attempt=0;attempt<5&&status==='pending';attempt++){
      if(attempt)await new Promise(resolve=>setTimeout(resolve,1500));
      status=await reclaimStatus(rpc,signature);
    }
    requireReclaim(status!=='pending','Not yet confirmed. Check the pending signature before continuing.');
    const net=await observedReclaim(signature,wire,args.transport);
    record({signature,state:status,net},accounts);
    requireReclaim(status==='confirmed','This transaction failed. The rest of the batch was stopped.');
    requireReclaim(net!==null&&BigInt(net)>0n,'The latest confirmed return could not be verified as positive. The batch stopped.');
  }
  return {changed:false,batch,deposits};
}
