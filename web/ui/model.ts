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
