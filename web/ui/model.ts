export type Cluster='devnet'|'mainnet-beta';
export const clusterName=(c:Cluster)=>c==='devnet'?'Devnet':'Mainnet';
export const explorer=(type:'tx'|'address',value:string,c:Cluster)=>'https://explorer.solana.com/'+type+'/'+encodeURIComponent(value)+(c==='devnet'?'?cluster=devnet':'');
export type Status='eligible'|'sellable'|'blocked'|'unknown'|'market_signal'|'no_purchase_record';
export type Check={kind:string; reason?:string; latest?:string|null; outMicros?:string;outLamports?:string;price?:{url?:string};source?:string;signatures?:string[]; url?:string; sources?:string[]; observed?:{address:string;reserveMicros:string}[]; at?:string};
export type Row={mint:string;address:string;amount:string;decimals:number;status:Status;transfer:Check;quote:Check;pools:Check;trades:Check;purchase:Check;costMicros:string|null;evidenceHash?:string|null;lotDates?:string[];costSource?:string|null; symbol?:string; label?:string};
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

export const statusLabel:Record<Status,string>={eligible:'Matches checks',sellable:'Jupiter route',blocked:'Transfer blocked',unknown:'Unverified',market_signal:'Market activity',no_purchase_record:'No purchase record'};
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

export function daysUntilYearEnd(now:Date){
  const end=Date.UTC(now.getUTCFullYear(),11,31),today=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());
  return Math.max(0,(end-today)/86_400_000);
}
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
export type ExitTerms={quote:{outLamports:string;minOutLamports:string|null;networkFeeLamports:string;feesComplete:boolean};closeFeeLamports:string;burnAlternative:{feeLamports:string}};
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
export type SimulationView={status:'passed'|'failed'|'unavailable';solChangeLamports?:string|null;reason?:string};
// The simulated wallet change already includes the swap's own fees, so only the close and the burn remain.
export function simulatedAdvantage(e:ExitTerms,s:SimulationView){
  return s.status==='passed'&&s.solChangeLamports!=null?BigInt(s.solChangeLamports)-BigInt(e.closeFeeLamports)+BigInt(e.burnAlternative.feeLamports):null;
}
// The answer to show: a failed simulation is never a win, and a passed one outranks the quote,
// except that a win which fails at the slippage floor still depends on the fill.
export function shownVerdict(e:ExitTerms,s?:SimulationView){
  const v=exitComparison(e).verdict;
  if(s?.status==='failed')return 'failed' as const;
  const m=s&&v!=='unknown'?simulatedAdvantage(e,s):null;
  if(m===null)return v;
  const by=m>0n?'sell' as const:m<0n?'burn' as const:'tie' as const;
  return v==='depends'&&by==='sell'?v:by;
}
export function previewGaps(e:ExitTerms,market:{available:boolean;reason?:string},s:SimulationView){
  return [
    ...(e.quote.feesComplete?[]:['Jupiter did not state every fee or who pays it.']),
    ...(e.quote.minOutLamports===null?['Jupiter stated no minimum output.']:[]),
    ...(s.status==='unavailable'?['Simulation unavailable: '+s.reason]:s.status==='passed'&&s.solChangeLamports==null?['The simulation did not report the wallet\'s SOL change.']:[]),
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
export const recordedMargin=(r:Recorded)=>r.feeLamports===null?null:BigInt(r.outLamports)-BigInt(r.feeLamports);
export type Recorded={name:string;symbol:string;mint:string;amount:string;decimals:number;costMicros:string|null;costSource:string|null;
  bidMicros:string;quotedAt:string;outLamports:string;feeLamports:string|null;simulated:'ok'|'failed';checkedAt:string;
  market:{priceUsd:string|null;reserveUsd:string;volume24hUsd:string;at:string};lesson:string};
// Three balances from one public wallet: the 10 Dec scan and the 11 Dec unsigned simulation
// (census/historical-gate-2026-12-10.json, census/execution-check-2026-12-11.json) and a CoinGecko read on 12 Dec.
export const recorded:Recorded[]=[
  {name:'Solana Inu',symbol:'SI',mint:'6VeWFMeM1d8jzwpfDbmtKBeBo858TTARZo2fiwzK4p5J',amount:'22782531489555220',decimals:9,costMicros:'555788810',costSource:'Verified Solana swap, priced with CoinGecko history',
    bidMicros:'2844',quotedAt:'2026-12-10T10:09:05Z',outLamports:'47682',feeLamports:'6138',simulated:'ok',checkedAt:'2026-12-11T19:19:47Z',
    market:{priceUsd:null,reserveUsd:'2.01',volume24hUsd:'0.0',at:'2026-12-12T06:10Z'},lesson:'Market data calls it dead. The quote still beat the reported fees, so selling was estimated to return more than burning.'},
  {name:'Super Inu Protocol',symbol:'SI',mint:'Da5eYVWVGDrruccvTfoCVjisyDJ3fLzwjXCTdujwbcCW',amount:'28736608626127',decimals:6,costMicros:'329392609',costSource:'CoinGecko wallet trades',
    bidMicros:'122',quotedAt:'2026-12-10T10:09:54Z',outLamports:'2045',feeLamports:'8708',simulated:'ok',checkedAt:'2026-12-11T19:19:57Z',
    market:{priceUsd:null,reserveUsd:'0.0000005',volume24hUsd:'0.0',at:'2026-12-12T06:10Z'},lesson:'A bid exists, but the fees are larger. Burning is the better choice here.'},
  {name:'WarHound',symbol:'WRHND',mint:'GTZPzH1b6TGm62WbGYcCT4BhvVBhBRtYQqx7rSzwpump',amount:'2644814473',decimals:6,costMicros:null,costSource:null,
    bidMicros:'12725',quotedAt:'2026-12-10T10:12:26Z',outLamports:'225337',feeLamports:null,simulated:'failed',checkedAt:'2026-12-11T19:20:35Z',
    market:{priceUsd:'0.0000046',reserveUsd:'3282.72',volume24hUsd:'10.82',at:'2026-12-12T06:10Z'},lesson:'The largest bid of these three and live reserves on 12 Dec, yet the 11 Dec sale failed simulation. A quote alone is not a sale.'},
];
// The exit saved for recovery in this browser keeps the sale, never the provider market data.
export function recoveryRecord<T extends {order:object}>(x:T,wallet:string){return JSON.stringify({...x,order:{...x.order,market:null},wallet});}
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
export type MarketComparison={sourceAccount:string;mint:string;market:{source:string;at:string;available:boolean;priceUsd:string|null;indexedPoolReservesUsd:string|null;volume24hUsd:string|null;lastTradeAt:string|null};
  bid:{kind:string;outLamports:string|null;at:string|null};solUsd:{source:string;usd:string;at:string;url:string}|null;observationGapMs:number|null;markUsd:string|null;bidUsd:string|null;agreement:string;relation:string|null};
export type CostBasis={walletEstimate:Lots&{complete?:boolean}|null;confirmedPurchase:{source:string;sourceAccount:string;signature:string;amount:string;paidMint:string;paidAmount:string;usdMicros?:string|null}|null;
  remainingLots:Lots&{priceReferences?:unknown[];reason?:string|null}|null};
const when=(at:string|null|undefined)=>at?at.slice(0,16).replace('T',' ')+' UTC':'time unknown';
const sourceName=(s:string)=>s==='coingecko_trades'?'CoinGecko wallet trades':s==='rpc_derived'?'Solana transaction':'unknown source';
// Display-only view of the scan's CoinGecko mark against the Jupiter bid and its three cost-basis kinds.
// It is never stored, saved for recovery or exported.
export function evidenceView(j:{marketComparison?:MarketComparison|null;costBasis?:CostBasis|null}|null,source:string,mint:string){
  const m=j?.marketComparison;
  if(!m||m.sourceAccount!==source||m.mint!==mint)return null;
  const coingecko=m.market.source==='coingecko',c=j?.costBasis,p=c?.confirmedPurchase&&c.confirmedPurchase.sourceAccount===source?c.confirmedPurchase:null;
  const lots=(x:Lots|null|undefined)=>Array.isArray(x?.lots)?x.lots.length:0;
  const paid=(x:NonNullable<typeof p>)=>isUInt(x.paidAmount)?x.paidMint==='So11111111111111111111111111111111111111112'?sols(x.paidAmount):x.paidMint==='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'?units(x.paidAmount,6)+' USDC':'unknown amount':'unknown amount';
  return {
    comparison:{provider:coingecko?'CoinGecko':'GeckoTerminal',providerUrl:coingecko?'https://www.coingecko.com/en/api':'https://www.geckoterminal.com/',marketAt:m.market.at,bidAt:m.bid.at,
      mark:usdText(m.markUsd),bid:usdText(m.bidUsd),bidLamports:m.bid.outLamports,
      agreement:m.agreement==='agree'?'The bid equals the market mark exactly.':m.relation==='bid_below_mark'?'The bid is below the market mark.':m.relation==='bid_above_mark'?'The bid is above the market mark.':'Comparison unavailable: a mark or a SOL rate is missing.',
      gap:gapText(m.observationGapMs),solRate:m.solUsd?usdText(m.solUsd.usd)+' per SOL, CoinGecko, '+when(m.solUsd.at):'unavailable',
      reserves:m.market.available?usdText(m.market.indexedPoolReservesUsd):'unavailable',volume:m.market.available?usdText(m.market.volume24hUsd):'unavailable',lastTrade:m.market.lastTradeAt?when(m.market.lastTradeAt):'unavailable'},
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
