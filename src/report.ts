import {Buffer} from 'node:buffer';
import {hash,pubkey,raw} from './core.ts';

export type ReportCluster='mainnet-beta'|'devnet';
export type Currency='usd'|'eur'|'gbp';
export type ChainReceipt={
  signature:string; cluster:ReportCluster; wallet:string; mint:string; source:string;
  amount:string; priceLamports:string; feeLamports:string; rentRefundLamports:string;
  networkFeeLamports:string; transactionNetworkFeeLamports?:string; evidenceHash:string; soldAt:string; slot:string; saleId?:string;
};
export type RefPrice={at:string; priceMicros:string; url:string};
type Lot={amount:string; acquiredAt:string|null; costMicros:string|null; source:string|null; pool:string|null; signature:string|null};
export type LotRow=Lot&{grossProceedsMicros:string|null; serviceFeeMicros:string|null; networkFeeMicros:string|null; rentRefundMicros:string|null; gainLossBeforeFeesMicros:string|null; holdingPeriod:'short estimate'|'long estimate'|null; acquisitionDate:string|null; saleDate:string};

const text= (s:any)=>typeof s==='string'?s:null;
export function parseIso(s:unknown):number|null {
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(s))return null;
  const ms=Date.parse(s);
  if(!Number.isSafeInteger(ms)||new Date(ms).toISOString().replace(/\.000Z$/,'Z')!==s.replace(/\.000Z$/,'Z'))return null;
  return ms;
}
const EVID=/^[a-f\d]{64}$/;
const SIG=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
export function verifiedEvidence(receipt:ChainReceipt,data:any) {
  if(!data||typeof data!=='object'||!EVID.test(receipt.evidenceHash))return null;
  try {
    if(hash(data)!==receipt.evidenceHash)return null;
    if(!['wallet','mint','source','amount'].every(k=>data[k]===receipt[k as keyof ChainReceipt]))return null;
    if(data.cluster!==undefined&&data.cluster!==receipt.cluster)return null;
    if(!['last-bid-evidence/1','last-bid-evidence/2'].includes(data.schema))return null;
    if(receipt.cluster==='devnet'?data.mode!=='devnet-fixture':!['mainnet','mainnet-readonly','mainnet-beta'].includes(data.mode))return null;
    return data;
  }catch{return null;}
}
const emptyLot=(amount:string):Lot=>({amount,acquiredAt:null,costMicros:null,source:null,pool:null,signature:null});
export function receiptLots(data:any,receipt:ChainReceipt):Lot[]{
  if(receipt.cluster==='devnet')return [emptyLot(receipt.amount)];
  const given=data?.cost?.lots??data?.lots;
  if(!Array.isArray(given)||!given.length||given.length>1000)return [emptyLot(receipt.amount)];
  let sum=0n; const result:Lot[]=[];
  for(const x of given){
    if(!raw(x?.amount)||x.amount==='0')return [emptyLot(receipt.amount)];
    const acquiredAt=text(x.acquiredAt);
    const date=parseIso(acquiredAt);
    const price=raw(x.costMicros)?x.costMicros:null;
    const source=['coingecko_trades','rpc_derived'].includes(x.source)?x.source:null;
    let pool=x.pool??x.poolAddress;
    if(!pubkey(pool))pool=null;
    const signature=typeof x.signature==='string'&&SIG.test(x.signature)?x.signature:null;
    const matched=date!==null&&date<=Date.parse(receipt.soldAt);
    sum+=BigInt(x.amount);
    result.push({amount:x.amount,costMicros:matched&&source?price:null,acquiredAt:matched?acquiredAt:null,source,pool,signature});
  }
  return sum===BigInt(receipt.amount)?result:[emptyLot(receipt.amount)];
}
export function holdingPeriod(acquired:string|null,sold:string):LotRow['holdingPeriod']{
  if(!acquired||parseIso(acquired)===null||parseIso(sold)===null)return null;
  const day1=acquired.slice(0,10),day2=sold.slice(0,10);
  if(day2<day1)return null;
  const [y,m,d]=day1.split('-').map(Number);
  const nextYear=y+1;
  const anniversary=new Date(Date.UTC(nextYear,m-1,Math.min(d,new Date(Date.UTC(nextYear,m,0)).getUTCDate()))).toISOString().slice(0,10);
  return day2>anniversary?'long estimate':'short estimate';
}
const money=(lamports:string,value:RefPrice|null)=>value?BigInt(lamports)*BigInt(value.priceMicros)/1_000_000_000n:null;
export function tokenUnits(rawAmount:string,decimals:number|null){
  if(!Number.isInteger(decimals)||decimals===null||decimals<0||decimals>18||!raw(rawAmount))return null;
  const padded=rawAmount.padStart(decimals+1,'0');
  return decimals?(padded.slice(0,-decimals)+(padded.slice(-decimals).replace(/0+$/,'')?'.'+padded.slice(-decimals).replace(/0+$/,''):'')):padded;
}
const bstr=(v:bigint|null)=>v===null?null:String(v);
function usableRef(price:RefPrice|null, target:number){
  if(!price||!raw(price.priceMicros)||price.priceMicros==='0')return false;
  const t=parseIso(price.at);
  if(t===null||t>target||target-t>90*60_000)return false;
  try {
    const u=new URL(price.url);
    return u.origin==='https://pro-api.coingecko.com'&&!u.username&&!u.password&&!u.hash&&u.pathname==='/api/v3/coins/solana/market_chart/range';
  }catch{return false;}
}
const costIn=(lot:Lot,currency:Currency,ratio:{usd:RefPrice;selected:RefPrice}|null)=>{
  if(lot.costMicros===null)return null;
  if(currency==='usd')return BigInt(lot.costMicros);
  const boundary=lot.acquiredAt?Date.parse(lot.acquiredAt.slice(0,10)+'T00:00:00Z'):NaN;
  if(!ratio||!Number.isFinite(boundary)||ratio.usd.at!==ratio.selected.at||!usableRef(ratio.usd,boundary)||!usableRef(ratio.selected,boundary))return null;
  return BigInt(lot.costMicros)*BigInt(ratio.selected.priceMicros)/BigInt(ratio.usd.priceMicros);
};
export function createRecord(receipt:ChainReceipt,evidenceInput:any,price:RefPrice|null,currency:Currency,
  fx:ReadonlyMap<string,{usd:RefPrice;selected:RefPrice}>=new Map(),marketContext:any=null){
  if(!SIG.test(receipt.signature)||!EVID.test(receipt.evidenceHash)||
   ![receipt.wallet,receipt.mint,receipt.source].every(pubkey)||!parseIso(receipt.soldAt)||
   ![receipt.amount,receipt.priceLamports,receipt.feeLamports,receipt.rentRefundLamports,receipt.networkFeeLamports,receipt.slot].every(raw)||receipt.amount==='0')throw Error('Invalid finalized sale record');
  const evidence=verifiedEvidence(receipt,evidenceInput);
  const lots=receiptLots(evidence,receipt);
  const decimals=tokenUnits(receipt.amount,evidence?.decimals??null)===null?null:evidence.decimals as number;
  const devnet=receipt.cluster==='devnet';
  if(devnet||!usableRef(price,Date.parse(receipt.soldAt)))price=null;
  const breakdown={
    grossProceedsMicros:money(receipt.priceLamports,price),
    serviceFeeMicros:money(receipt.feeLamports,price),
    networkFeeMicros:money(receipt.networkFeeLamports,price),
    rentRefundMicros:money(receipt.rentRefundLamports,price),
  };
  // Differences of cumulative quotients conserve displayed micros exactly across all lots.
  let prefix=0n;
  const rows:LotRow[] = lots.map(lot=>{
    const next=prefix+BigInt(lot.amount), amount=BigInt(receipt.amount);
    const share=(v:bigint|null)=>v===null?null:v*next/amount-v*prefix/amount;
    const proceeds=share(breakdown.grossProceedsMicros);
    const serviceFee=share(breakdown.serviceFeeMicros), networkFee=share(breakdown.networkFeeMicros), refund=share(breakdown.rentRefundMicros);
    const cost=devnet?null:costIn(lot,currency,lot.acquiredAt?fx.get(lot.acquiredAt.slice(0,10))??null:null);
    prefix=next;
    return {...lot,source:lot.source,costMicros:bstr(cost),acquisitionDate:lot.acquiredAt?.slice(0,10)??null,saleDate:receipt.soldAt.slice(0,10),
      grossProceedsMicros:bstr(proceeds),serviceFeeMicros:bstr(serviceFee),networkFeeMicros:bstr(networkFee),rentRefundMicros:bstr(refund),
      gainLossBeforeFeesMicros:proceeds===null||cost===null?null:String(proceeds-cost),
      holdingPeriod:holdingPeriod(lot.acquiredAt,receipt.soldAt)};
  });
  return {
    schema:'last-bid-report/1', cluster:receipt.cluster,signature:receipt.signature,receipt,rows,currency,
    tokenDecimals:decimals,tokenAmount:tokenUnits(receipt.amount,decimals),
    chainExplorerUrl:'https://explorer.solana.com/tx/'+receipt.signature+(devnet?'?cluster=devnet':''),
    evidencePath:'/api/evidence/'+receipt.evidenceHash,
    evidence,evidenceStatus:evidence?'hash and scope verified':'missing or not verified',marketContext:devnet?null:marketContext,
    prices:devnet?{sale:null,fx:[]}: {sale:price,fx:[...fx].map(([day,refs])=>({day,...refs}))},
    attribution:'Data by CoinGecko API',reference:'https://www.coingecko.com/en/api',
    notes:devnet?['TEST SETTLEMENT ONLY. Devnet SOL has no reported fiat value. This report is not a tax record.']:
      ['Estimates only. Not tax advice, proof of worthlessness, or a filing-ready Form 8949.',
       'Fiat values use the most recent eligible, time-stamped CoinGecko reference point at or before settlement. They are estimates, not fiat execution prices.',
       'FIFO uses the available observed purchase records. Unknown basis remains blank; confirm cost, holding period, and treatment with your adviser.',
       'Gross proceeds exclude returned rent. Vault service fees and network fees are shown separately. Estimated gain/loss is before those fees.',
       ...(currency==='usd'?[]:['Historical USD basis is translated per acquisition date using matched CoinGecko SOL reference rates; it is an indicative FX conversion.']),
       ...(!evidence?['The chain receipt is verified. The associated evidence is not available or did not match its hash and scope.']:[])],
  };
}

export type RecordReport=ReturnType<typeof createRecord>;
export type Report={schema:'last-bid-export/1';cluster:ReportCluster;currency:Currency;records:RecordReport[]};
export function decimal(v:string|null):string{
  if(v===null)return '';
  const n=BigInt(v), a=n<0n?-n:n;
  return (n<0n?'-':'')+String(a/1_000_000n)+'.'+String(a%1_000_000n).padStart(6,'0');
}
const quote=(v:string,num=false)=> {
  const clean=v.replace(/[\u0000-\u001f\u007f]/g,' ');
  const protectedValue=!num&&/^\s*[\-=+@]/.test(clean)?"'"+clean:clean;
  return '"'+protectedValue.replaceAll('"','""')+'"';
};
const packetFeeNote=(r:ChainReceipt)=>r.transactionNetworkFeeLamports?
  ' This row allocates part of the shared packet fee ('+r.transactionNetworkFeeLamports+' lamports total).':'';
export function reportCsv(report:Report){
  const parts:string[]=[];
  const add=(s:string[],nums:number[]=[])=>parts.push(s.map((v,i)=>quote(v,nums.includes(i))).join(','));
  if(report.cluster==='devnet'){
    add(['Mode','Token mint','Raw amount','Sale timestamp UTC','Price (test lamports)','Service fee (test lamports)','Allocated network fee (test lamports)','Returned rent (test lamports)','Signature','Evidence SHA-256','Note']);
    for(const q of report.records) {
      const r=q.receipt;
      add(['DEVNET TEST',r.mint,r.amount,r.soldAt,r.priceLamports,r.feeLamports,r.networkFeeLamports,r.rentRefundLamports,r.signature,r.evidenceHash,q.notes[0]+packetFeeNote(r)]);
    }
  } else {
    const c=report.currency.toUpperCase();
    add(['Description','Date acquired (UTC)','Date sold (UTC)',`Gross proceeds (${c})`,`Observed cost basis (${c})`,`Estimated gain or loss before fees (${c})`,'Raw units','Indicative holding period',`Service fee (${c})`,`Allocated network fee (${c})`,`Rent returned, not proceeds (${c})`,'Cost source','Acquisition signature','Sale signature','Evidence SHA-256','Sale explorer','CoinGecko reference','Note']);
    for(const q of report.records)for(const row of q.rows) {
      add(['Solana token '+q.receipt.mint,row.acquisitionDate??'',row.saleDate,decimal(row.grossProceedsMicros),decimal(row.costMicros),decimal(row.gainLossBeforeFeesMicros),row.amount,row.holdingPeriod??'',decimal(row.serviceFeeMicros),decimal(row.networkFeeMicros),decimal(row.rentRefundMicros),row.source??'',row.signature??'',q.signature,q.receipt.evidenceHash,q.chainExplorerUrl,q.prices.sale?.url??q.reference,q.notes[0]+packetFeeNote(q.receipt)+' Blank means unknown.'],[3,4,5,8,9,10]);
    }
  }
  return parts.join('\r\n')+'\r\n';
}

// A swap read back from its receipt. It carries the holder's observed
// SOL changes in lamports only: no fiat values and no CoinGecko data.
type ExitSide={feeLamports:string;solChangeLamports:string;at:string|null};
export type ExitReceipt={kind:'jupiter-exit';cluster:'mainnet-beta';signature:string;swapSignature:string;wallet:string;source:string;mint:string;amount:string;evidenceHash:string;swap:ExitSide&{otherRefundLamports?:string|null;otherRefundPump?:boolean};close:ExitSide;netSolChangeLamports:string;closeStatus?:'closed-by-swap';closeDestination?:string};
export type EvidenceState='matched'|'not-found'|'not-archived';
const signedInt=(v:unknown)=>typeof v==='string'&&/^-?\d{1,20}$/.test(v);
export function exitReportRecord(r:ExitReceipt,evidence:unknown,evidenceState:EvidenceState){
  const side=(s:ExitSide)=>raw(s?.feeLamports)&&signedInt(s.solChangeLamports)&&(s.at===null||parseIso(s.at)!==null);
  if(r.kind!=='jupiter-exit'||r.cluster!=='mainnet-beta'||![r.signature,r.swapSignature].every(s=>SIG.test(s))||!EVID.test(r.evidenceHash)||
    ![r.wallet,r.mint,r.source].every(pubkey)||!raw(r.amount)||!side(r.swap)||!side(r.close)||!signedInt(r.netSolChangeLamports)||
    BigInt(r.swap.solChangeLamports)+BigInt(r.close.solChangeLamports)!==BigInt(r.netSolChangeLamports))throw Error('Invalid exit receipt');
  const refund=r.swap.otherRefundLamports,pump=r.swap.otherRefundPump;
  if(refund===undefined?pump!==undefined:
    typeof pump!=='boolean'||(refund!==null&&!raw(refund))||(pump&&(refund===null||refund==='0')))throw Error('Invalid exit refund');
  return {
    schema:'last-bid-exit-record/1',kind:r.kind,cluster:r.cluster,
    label:evidenceState==='matched'?'Jupiter sale (order evidence matched)':'Swap (venue not verified)',
    wallet:r.wallet,mint:r.mint,source:r.source,amount:r.amount,
    sale:{signature:r.swapSignature,at:r.swap.at,solChangeLamports:r.swap.solChangeLamports,feeLamports:r.swap.feeLamports,
      ...(refund===undefined?{}:{otherRefundLamports:refund,otherRefundPump:pump})},
    receipt:{signature:r.signature,at:r.close.at,solChangeLamports:r.close.solChangeLamports,feeLamports:r.close.feeLamports},
    ...(r.closeStatus==='closed-by-swap'?{closeStatus:r.closeStatus,closeDestination:r.closeDestination}:{}),
    netSolChangeLamports:r.netSolChangeLamports,evidenceHash:r.evidenceHash,evidenceState,evidence:evidenceState==='matched'?evidence:null,
    explorer:['https://explorer.solana.com/tx/'+r.swapSignature,'https://explorer.solana.com/tx/'+r.signature],
    notes:['Observed wallet SOL changes per transaction. Each already includes its fee.','Lamports only. No fiat values. Not tax advice.',
      ...(refund==null?['Other account refunds could not be verified. The wallet change is not sale proceeds.']:
        refund==='0'?[]:['The sale transaction includes a '+(pump?'pump.fun volume account':'separate account')+' refund. It is not sale proceeds.']),
      ...(r.closeStatus==='closed-by-swap'?['Token account closed by the swap.']:[]),
      ...(evidenceState==='matched'?[]:['Compare the evidence hash with the JSON saved before the sale.'])],
  };
}
export type ExitReportRecord=ReturnType<typeof exitReportRecord>;
export type ExitReport={schema:'last-bid-exit-export/1';cluster:'mainnet-beta';records:ExitReportRecord[]};
export function exitReportCsv(report:ExitReport){
  const parts=[['Kind','Wallet','Mint','Token account','Raw units','Sale signature','Sale time (UTC)','Sale SOL change incl. fee (lamports)','Sale fee (lamports)',
    'Receipt signature','Receipt time (UTC)','Receipt SOL change incl. fee (lamports)','Receipt fee (lamports)','Net SOL change (lamports)','Evidence SHA-256','Stored evidence copy','Other account refund (lamports)','Note'].map(v=>quote(v)).join(',')];
  for(const r of report.records)parts.push([r.label,r.wallet,r.mint,r.source,r.amount,r.sale.signature,r.sale.at??'',r.sale.solChangeLamports,r.sale.feeLamports,
    r.receipt.signature,r.receipt.at??'',r.receipt.solChangeLamports,r.receipt.feeLamports,r.netSolChangeLamports,r.evidenceHash,r.evidenceState,r.sale.otherRefundLamports??'',r.notes.join(' ')+' Blank means unknown.']
    .map((v,i)=>quote(v,[4,7,8,11,12,13,16].includes(i))).join(','));
  return parts.join('\r\n')+'\r\n';
}
const pdfText=(s:string)=>s.normalize('NFKD').replace(/[^ -~]/g,'?').replace(/[()\\]/g,'\\$&');
export function exitReportPdf(report:ExitReport):Buffer{
  const lines:[string,number,boolean][]=[];
  const put=(s:string,size=10,bold=false)=>lines.push([s,size,bold]);
  for(const [i,r] of report.records.entries()){
    // A form feed starts a new page when the whole record would not fit.
    put('\f',0);
    put('EXIT '+(i+1),14,true);put(r.label,9);
    put('Wallet: '+r.wallet);put('Mint: '+r.mint);put('Token account: '+r.source);put('Raw units sold: '+r.amount);
    put('Sale signature: '+r.sale.signature,8);put('Sale time (UTC): '+(r.sale.at??'unknown'));
    put('Sale SOL change, fee included (lamports): '+r.sale.solChangeLamports);put('Sale fee (lamports): '+r.sale.feeLamports);
    put('Other account refund (lamports): '+(r.sale.otherRefundLamports??'unknown'));
    put('Receipt signature: '+r.receipt.signature,8);put('Receipt time (UTC): '+(r.receipt.at??'unknown'));
    put('Receipt SOL change, fee included (lamports): '+r.receipt.solChangeLamports);put('Receipt fee (lamports): '+r.receipt.feeLamports);
    put('Net SOL change across both (lamports): '+r.netSolChangeLamports,11,true);
    put('Evidence SHA-256: '+r.evidenceHash,9);put('Stored evidence copy: '+r.evidenceState);
    for(const n of r.notes)put(n,9);
    put('',12);
  }
  const pages:string[]=[];let body='',y=0;
  const page=()=>{
    if(body)pages.push(body);
    body='0.97 0.968 0.94 rg 0 0 612 792 re f\n0.08 0.21 0.17 rg 0 677 612 115 re f\n'+
      'BT /FB 12 Tf 0.79 0.90 0.84 rg 42 750 Td (LAST BID   /   MAINNET / EXIT RECORD) Tj ET\n'+
      'BT /FB 30 Tf 1 1 1 rg 42 710 Td (Token exit record) Tj ET\n'+
      'BT /FB 9 Tf 0.10 0.20 0.17 rg 42 33 Td (PAGE '+(pages.length+1)+') Tj ET\n';
    y=640;
  };
  page();
  for(const [s,size,bold] of lines){
    if(s==='\f'){if(y<420)page();continue;}
    if(y<65)page();
    if(s)body+=`BT /${bold?'FB':'FR'} ${size} Tf 0.10 0.20 0.17 rg 42 ${y} Td (${pdfText(s)}) Tj ET\n`;
    y-=size+6;
  }
  pages.push(body);
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];
  const kids:string[]=[];
  for(const p of pages){
    kids.push((objects.length+1)+' 0 R');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /FR 3 0 R /FB 4 0 R >> >> /Contents ${objects.length+2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(p,'ascii')} >>\nstream\n${p}endstream`);
  }
  objects[1]=`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  let pdf='%PDF-1.4\n';const offsets:number[]=[];
  for(const [i,o] of objects.entries()){offsets.push(Buffer.byteLength(pdf,'ascii'));pdf+=(i+1)+' 0 obj\n'+o+'\nendobj\n';}
  const start=Buffer.byteLength(pdf,'ascii');
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+
    `trailer\n<< /Root 1 0 R /Size ${objects.length+1} >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf,'ascii');
}
