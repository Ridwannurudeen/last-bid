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
export function validAcquisitionDate(date:unknown,disposedAt:string|null):date is string {
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||parseIso(date+'T00:00:00Z')===null)return false;
  const limit=parseIso(disposedAt)??Date.now();
  return date<=new Date(limit).toISOString().slice(0,10);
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
  fx:ReadonlyMap<string,{usd:RefPrice;selected:RefPrice}>=new Map(),marketContext:any=null,evidenceUnavailable=false){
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
    evidence,evidenceStatus:evidence?'hash and scope verified':evidenceUnavailable?'unavailable':'missing or not verified',
    marketContext:devnet?null:marketContext,
    prices:devnet?{sale:null,fx:[]}: {sale:price,fx:[...fx].map(([day,refs])=>({day,...refs}))},
    attribution:'Data by CoinGecko API',reference:'https://www.coingecko.com/en/api',
    notes:devnet?['TEST SETTLEMENT ONLY. Devnet SOL has no reported fiat value. This report is not a tax record.']:
      ['Estimates only. Not tax advice, proof of worthlessness, or a filing-ready Form 8949.',
       'Historical CoinGecko reference price at or before the transaction, up to 90 minutes old. Fiat values are estimates. Missing eligible prices remain unknown.',
       'FIFO uses the available observed purchase records. Unknown basis remains blank; confirm cost, holding period, and treatment with your adviser.',
       'Gross proceeds exclude returned rent. Vault service fees and network fees are shown separately. Estimated gain/loss is before those fees.',
       ...(currency==='usd'?[]:['Historical USD basis is translated per acquisition date using matched CoinGecko SOL reference rates; it is an indicative FX conversion.']),
       ...(evidence?[]:[evidenceUnavailable?'The chain receipt is verified. The evidence archive could not be checked.':
         'The chain receipt is verified. The associated evidence is not available or did not match its hash and scope.'])],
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
    add(['Mode','Token mint','Raw amount','Sale timestamp UTC','Price (test lamports)','Service fee (test lamports)','Allocated network fee (test lamports)','Returned rent (test lamports)','Signature','Evidence SHA-256','Note','Evidence status']);
    for(const q of report.records) {
      const r=q.receipt;
      add(['DEVNET TEST',r.mint,r.amount,r.soldAt,r.priceLamports,r.feeLamports,r.networkFeeLamports,r.rentRefundLamports,r.signature,r.evidenceHash,q.notes[0]+packetFeeNote(r),q.evidenceStatus]);
    }
  } else {
    const c=report.currency.toUpperCase();
    add(['Description','Date acquired (UTC)','Date sold (UTC)',`Gross proceeds (${c})`,`Observed cost basis (${c})`,`Estimated gain or loss before fees (${c})`,'Raw units','Indicative holding period',`Service fee (${c})`,`Allocated network fee (${c})`,`Rent returned, not proceeds (${c})`,'Cost source','Acquisition signature','Sale signature','Evidence SHA-256','Sale explorer','CoinGecko reference','Note','Evidence status']);
    for(const q of report.records)for(const row of q.rows) {
      add(['Solana token '+q.receipt.mint,row.acquisitionDate??'',row.saleDate,decimal(row.grossProceedsMicros),decimal(row.costMicros),decimal(row.gainLossBeforeFeesMicros),row.amount,row.holdingPeriod??'',decimal(row.serviceFeeMicros),decimal(row.networkFeeMicros),decimal(row.rentRefundMicros),row.source??'',row.signature??'',q.signature,q.receipt.evidenceHash,q.chainExplorerUrl,q.prices.sale?.url??q.reference,q.attribution+'. '+q.notes.join(' ')+packetFeeNote(q.receipt)+' Blank means unknown.',q.evidenceStatus],[3,4,5,8,9,10]);
    }
  }
  return parts.join('\r\n')+'\r\n';
}

// A swap read back from its receipt. The receipt carries the holder's observed SOL
// changes in lamports. Fiat values are added later from time-stamped CoinGecko
// reference prices and are always labelled as estimates.
type ExitSide={feeLamports:string;solChangeLamports:string;at:string|null};
export type ExitReceipt={kind:'jupiter-exit';cluster:'mainnet-beta';signature:string;swapSignature:string;wallet:string;source:string;mint:string;amount:string;decimals?:number;evidenceHash:string;
  swap:ExitSide&{proceedsLamports?:string|null;routerProgram?:string|null;otherRefundLamports?:string|null;otherRefundPump?:boolean;otherDepositLamports?:string|null;sourceDepositLamports?:string};
  close:ExitSide&{sourceDepositLamports?:string|null};netSolChangeLamports:string;closeStatus?:'closed-by-swap';closeDestination?:string};
export type BurnReceipt={kind:'last-bid-burn';cluster:'mainnet-beta';signature:string;wallet:string;source:string;mint:string;amount:string;decimals?:number;evidenceHash:string;depositReturnedLamports:string;burn:ExitSide;netSolChangeLamports:string};
export type DisposalReceipt=ExitReceipt|BurnReceipt;
export type EvidenceState='matched'|'not-found'|'not-archived'|'unavailable';
type OrderMessageState='matched'|'different'|'unbound'|'unavailable';
const signedInt=(v:unknown)=>typeof v==='string'&&/^-?\d{1,20}$/.test(v);
const signedOrNull=(v:unknown)=>v===null||signedInt(v);
export const DISPOSAL_STATEMENT='Verifiable on-chain records with disposal dates when available. Share them with your tax adviser. Not tax advice.';
export const WORKSHEET_STATEMENT='Worksheet for your tax adviser. Not a filed form. Not tax advice.';
export const WORKSHEET_JURISDICTION='US-style layout (Form 8949-style columns); rules and layouts in other countries may differ.';
export const PRICE_ATTRIBUTION='Price data by CoinGecko API';
export const PRICE_REFERENCE='https://www.coingecko.com/en/api';
export const HISTORICAL_PRICE_NOTE='Historical CoinGecko reference price at or before the transaction, up to 90 minutes old.';
const WORKSHEET_DETAIL_NOTE='Gain or loss is before fees. Fees, returned deposits and reference timestamps appear in the comprehensive disposal export. Missing eligible prices remain unknown.';

// What the receipt shows, in lamports, split the way the holder sees it. A value is null when the
// finalized records cannot establish it. The split is computed by the caller from the receipt.
export type ExitAmounts={
  proceeds:string|null;            // received from the sale, deposit excluded
  proceedsWithDeposit:string|null; // sale and deposit together, only when they cannot be told apart
  otherRefund:string|null;         // other account refund in the sale transaction, not proceeds
  otherDeposit:string|null;        // deposit paid into a separate account, subtracted from wallet movement
  unattributed:string|null;        // signed wallet movement unexplained by the verified amounts
  saleFee:string;receiptFee:string;
  deposit:string|null;             // account deposit returned to the wallet
  depositAt:'sale'|'receipt';
};
export type UserBasisInput={micros:string;currency:Currency;acquiredAt?:string|null};
export type EstimateBasisInput={usdMicros:string;acquiredAt?:string|null;currency?:Currency;micros?:string};
export type ExitFiatInput={currency:Currency;amounts:ExitAmounts;saleRef:RefPrice|null;receiptRef:RefPrice|null;
  // A buy into this exact account that was confirmed and recorded in the hash-matched evidence, in USD micros.
  basis:{usdMicros:string;signature:string}|null;
  userBasis?:UserBasisInput|null;
  estimateBasis?:EstimateBasisInput|null};
export type BasisStatus='confirmed'|'entered by you'|'estimate'|'unknown';
export type FiatValue={lamports:string|null;valueMicros:string|null;priceAt:'sale'|'receipt';status:'priced'|'price unavailable'|'amount unknown'};
const sumMicros=(a:FiatValue,b:FiatValue):FiatValue=>({
  lamports:a.lamports===null||b.lamports===null?null:String(BigInt(a.lamports)+BigInt(b.lamports)),
  valueMicros:a.valueMicros===null||b.valueMicros===null?null:String(BigInt(a.valueMicros)+BigInt(b.valueMicros)),
  priceAt:a.priceAt,status:a.lamports===null||b.lamports===null?'amount unknown':a.valueMicros===null||b.valueMicros===null?'price unavailable':'priced'});

export function exitFiat(r:DisposalReceipt,input:ExitFiatInput){
  const a=input.amounts,currency=input.currency;
  if(!['usd','eur','gbp'].includes(currency)||![a.saleFee,a.receiptFee].every(raw)||
    ![a.proceeds,a.proceedsWithDeposit,a.otherRefund,a.otherDeposit,a.unattributed,a.deposit].every(signedOrNull))throw Error('Invalid exit amounts');
  // A reference price is used only when it is the latest eligible point at or before that transaction.
  const pick=(ref:RefPrice|null,at:string|null)=>{const t=parseIso(at);return t!==null&&usableRef(ref,t)?ref:null;};
  const saleAt=r.kind==='jupiter-exit'?r.swap.at:r.burn.at;
  const closeAt=r.kind==='jupiter-exit'?r.close.at:r.burn.at;
  for(const basisInput of [input.userBasis,input.estimateBasis]){
    if(basisInput?.acquiredAt!=null&&!validAcquisitionDate(basisInput.acquiredAt,saleAt??closeAt))throw Error('Invalid acquisition date');
  }
  const refs={sale:pick(input.saleRef,saleAt),receipt:pick(input.receiptRef,closeAt)};
  const value=(lamports:string|null,priceAt:'sale'|'receipt'):FiatValue=>{
    if(lamports===null)return {lamports,valueMicros:null,priceAt,status:'amount unknown'};
    if(lamports==='0')return {lamports:'0',valueMicros:'0',priceAt,status:'priced'};
    const ref=refs[priceAt];
    return ref?{lamports,valueMicros:String(BigInt(lamports)*BigInt(ref.priceMicros)/1_000_000_000n),priceAt,status:'priced'}:
      {lamports,valueMicros:null,priceAt,status:'price unavailable'};
  };
  const proceeds=value(a.proceeds,'sale'),proceedsWithDeposit=value(a.proceedsWithDeposit,'sale'),otherRefund=value(a.otherRefund,'sale');
  const otherDeposit=value(a.otherDeposit,'sale'),unattributed=value(a.unattributed,'sale');
  const saleFee=value(a.saleFee,'sale'),receiptFee=value(a.receiptFee,'receipt'),deposit=value(a.deposit,a.depositAt);
  const confirmedOk=input.basis!==null&&currency==='usd'&&raw(input.basis.usdMicros)&&SIG.test(input.basis.signature);
  const userOk=!confirmedOk&&!!input.userBasis&&input.userBasis.currency===currency&&raw(input.userBasis.micros);
  const estInput=input.estimateBasis;
  const estValue=estInput?.currency&&estInput.currency!=='usd'
    ?(estInput.currency===currency&&raw(estInput.micros)&&estInput.micros!=='0'?estInput.micros!:null)
    :(currency==='usd'&&estInput&&raw(estInput.usdMicros)&&estInput.usdMicros!=='0'?estInput.usdMicros:null);
  const estOk=!confirmedOk&&!userOk&&estValue!==null;
  const basis=confirmedOk?
    {status:'confirmed' as BasisStatus,valueMicros:input.basis!.usdMicros,signature:input.basis!.signature,acquiredAt:null as string|null,reason:'Confirmed buy into this exact account, recorded in the hash-matched evidence.'}:
    userOk?
    {status:'entered by you' as BasisStatus,valueMicros:input.userBasis!.micros,signature:null,acquiredAt:input.userBasis!.acquiredAt??null,reason:'Cost basis entered by you in the browser.'}:
    estOk?
    {status:'estimate' as BasisStatus,valueMicros:estValue!,signature:null,acquiredAt:estInput!.acquiredAt??null,reason:'Estimated from CoinGecko wallet history (not exact-account verified).'}:
    {status:'unknown' as BasisStatus,valueMicros:null,signature:null,acquiredAt:null as string|null,
      reason:input.basis!==null&&currency!=='usd'?'A confirmed buy is recorded in USD only. It is not converted to '+currency.toUpperCase()+'.':
        input.userBasis&&input.userBasis.currency!==currency?'Entered cost basis is in '+input.userBasis.currency.toUpperCase()+', not '+currency.toUpperCase()+'.':
        'No confirmed buy into this exact account is recorded. Basis is unknown.'};
  const gain=basis.valueMicros!==null&&proceeds.valueMicros!==null?String(BigInt(proceeds.valueMicros)-BigInt(basis.valueMicros)):null;
  return {
    currency,prices:{sale:refs.sale,receipt:refs.receipt},
    values:{proceeds,proceedsWithDeposit,otherRefund,otherDeposit,unattributed,saleFee,receiptFee,fees:sumMicros(saleFee,receiptFee),deposit},
    basis,
    gainLossBeforeFeesMicros:gain,
    attribution:PRICE_ATTRIBUTION,reference:PRICE_REFERENCE,
  };
}
export type ExitFiat=ReturnType<typeof exitFiat>;

export function exitReportRecord(r:DisposalReceipt,evidence:unknown,evidenceState:EvidenceState,fiat:ExitFiatInput,orderMessageState:OrderMessageState|null=null){
  const side=(s:ExitSide)=>raw(s?.feeLamports)&&signedInt(s.solChangeLamports)&&(s.at===null||parseIso(s.at)!==null);
  if(r.kind==='last-bid-burn'){
    if(r.cluster!=='mainnet-beta'||!SIG.test(r.signature)||!EVID.test(r.evidenceHash)||
      ![r.wallet,r.mint,r.source].every(pubkey)||!raw(r.amount)||!raw(r.depositReturnedLamports)||!side(r.burn)||
      r.burn.solChangeLamports!==r.netSolChangeLamports)throw Error('Invalid burn receipt');
    const priced=exitFiat(r,fiat);
    const cur=fiat.currency.toUpperCase();
    return {
      schema:'last-bid-exit-record/2',kind:r.kind,cluster:r.cluster,
      label:evidenceState==='matched'?'Burn and close (pre-burn evidence matched)':'Burn and close (evidence not matched)',
      wallet:r.wallet,mint:r.mint,source:r.source,amount:r.amount,
      ...(r.decimals===undefined?{}:{decimals:r.decimals}),tokenAmount:tokenUnits(r.amount,r.decimals??null),
      sale:{signature:r.signature,at:r.burn.at,solChangeLamports:'0',feeLamports:'0',otherRefundLamports:'0' as string|null|undefined,otherRefundPump:false as boolean|undefined},
      receipt:{signature:r.signature,at:r.burn.at,solChangeLamports:r.burn.solChangeLamports,feeLamports:r.burn.feeLamports},
      netSolChangeLamports:r.netSolChangeLamports,evidenceHash:r.evidenceHash,evidenceState,orderMessageState:null,evidence:evidenceState==='matched'?evidence:null,
      explorer:['https://explorer.solana.com/tx/'+r.signature,'https://explorer.solana.com/tx/'+r.signature],
      fiat:priced,
      notes:[DISPOSAL_STATEMENT,'Burn and close in one transaction. Zero sale proceeds; account deposit returned minus network fee.',
        HISTORICAL_PRICE_NOTE+' Fiat values are estimates in '+cur+'. Missing eligible prices remain unknown.',
        'Cost basis source is shown separately (confirmed, entered by you, estimate, or unknown) and never mixed.',
        ...(evidenceState==='matched'?[]:['Compare the evidence hash with the pre-burn JSON saved before the burn.'])],
    };
  }
  if(r.kind!=='jupiter-exit'||r.cluster!=='mainnet-beta'||![r.signature,r.swapSignature].every(s=>SIG.test(s))||!EVID.test(r.evidenceHash)||
    ![r.wallet,r.mint,r.source].every(pubkey)||!raw(r.amount)||!side(r.swap)||!side(r.close)||!signedInt(r.netSolChangeLamports)||
    BigInt(r.swap.solChangeLamports)+BigInt(r.close.solChangeLamports)!==BigInt(r.netSolChangeLamports))throw Error('Invalid exit receipt');
  const refund=r.swap.otherRefundLamports,pump=r.swap.otherRefundPump;
  if(refund===undefined?pump!==undefined:
    typeof pump!=='boolean'||(refund!==null&&!raw(refund))||(pump&&(refund===null||refund==='0')))throw Error('Invalid exit refund');
  const priced=exitFiat(r,fiat);
  const cur=fiat.currency.toUpperCase();
  return {
    schema:'last-bid-exit-record/2',kind:r.kind,cluster:r.cluster,
    label:priced.values.proceeds.lamports===null?'Finalized swap receipt (sale proceeds unverified)':
      evidenceState==='matched'&&orderMessageState==='matched'?'Jupiter sale (order evidence matched)':'Swap (venue not verified)',
    wallet:r.wallet,mint:r.mint,source:r.source,amount:r.amount,
    ...(r.decimals===undefined?{}:{decimals:r.decimals}),tokenAmount:tokenUnits(r.amount,r.decimals??null),
    sale:{signature:r.swapSignature,at:r.swap.at,solChangeLamports:r.swap.solChangeLamports,feeLamports:r.swap.feeLamports,
      ...(refund===undefined?{}:{otherRefundLamports:refund,otherRefundPump:pump})},
    receipt:{signature:r.signature,at:r.close.at,solChangeLamports:r.close.solChangeLamports,feeLamports:r.close.feeLamports},
    ...(r.closeStatus==='closed-by-swap'?{closeStatus:r.closeStatus,closeDestination:r.closeDestination}:{}),
    netSolChangeLamports:r.netSolChangeLamports,evidenceHash:r.evidenceHash,evidenceState,orderMessageState,evidence:evidenceState==='matched'?evidence:null,
    explorer:['https://explorer.solana.com/tx/'+r.swapSignature,'https://explorer.solana.com/tx/'+r.signature],
    fiat:priced,
    notes:[DISPOSAL_STATEMENT,'Observed wallet SOL changes per transaction. Each already includes its fee.',
      HISTORICAL_PRICE_NOTE+' Fiat values are estimates in '+cur+'. A value is blank when no eligible price was found.',
      'Cost basis source is shown separately (confirmed, entered by you, estimate, or unknown) and never mixed.',
      ...(refund==null?['Other account refunds could not be verified. The wallet change is not sale proceeds.']:
        refund==='0'?[]:['The sale transaction includes a '+(pump?'pump.fun volume account':'separate account')+' refund. It is not sale proceeds.']),
      ...(r.closeStatus==='closed-by-swap'?['Token account closed by the swap.']:[]),
      ...(evidenceState==='matched'?[]:['Compare the evidence hash with the JSON saved before the sale.'])],
  };
}
export type ExitReportRecord=ReturnType<typeof exitReportRecord>;
type Column={lamports:string|null;valueMicros:string|null;complete:boolean};
export type ExitTotals={records:number;proceeds:Column;fees:Column;deposit:Column;otherDeposit:Column;unattributed:Column;proceedsWithDeposit:Column|null};
// A total is given only when every record contributes a known amount and a price. Otherwise it is
// left blank (complete: false) rather than a partial sum presented as the whole.
function column(values:FiatValue[]):Column{
  let lamports=0n,micros=0n,complete=true,known=true;
  for(const v of values){
    if(v.lamports===null){complete=false;known=false;continue;}
    lamports+=BigInt(v.lamports);
    if(v.valueMicros===null)complete=false;else micros+=BigInt(v.valueMicros);
  }
  return {lamports:known?String(lamports):null,valueMicros:complete?String(micros):null,complete};
}
function exitTotals(records:ExitReportRecord[]):ExitTotals{
  const together=records.filter(r=>r.fiat.values.proceedsWithDeposit.lamports!==null);
  return {records:records.length,proceeds:column(records.map(r=>r.fiat.values.proceeds)),fees:column(records.map(r=>r.fiat.values.fees)),
    otherDeposit:column(records.map(r=>r.fiat.values.otherDeposit)),unattributed:column(records.map(r=>r.fiat.values.unattributed)),
    deposit:column(records.map(r=>r.fiat.values.deposit)),proceedsWithDeposit:together.length?column(together.map(r=>r.fiat.values.proceedsWithDeposit)):null};
}
export type WalletHistoryCoverage={wallet:string;year:number;scannedSignatures:number;pagesScanned:number;truncated:boolean;
  truncatedReason:string|null;unresolvedCandidates:{signature:string;reason:'unavailable'|'missing-disposal-time'}[]};
export type ExitReport={schema:'last-bid-exit-export/1';cluster:'mainnet-beta';currency:Currency;statement:string;attribution:string;records:ExitReportRecord[];totals:ExitTotals;walletHistory?:WalletHistoryCoverage};
export function exitReport(records:ExitReportRecord[],currency:Currency,walletHistory?:WalletHistoryCoverage):ExitReport{
  const unique=new Map<string,ExitReportRecord>();
  for(const record of records){
    const key=record.cluster+':'+record.sale.signature;
    const prior=unique.get(key);
    if(prior&&hash(prior)!==hash(record))throw Error('Conflicting disposal observations');
    unique.set(key,record);
  }
  records=[...unique.values()];
  return {schema:'last-bid-exit-export/1',cluster:'mainnet-beta',currency,statement:DISPOSAL_STATEMENT,attribution:PRICE_ATTRIBUTION,records,totals:exitTotals(records),
    ...(walletHistory?{walletHistory}:{})};
}
function walletHistoryNotes(coverage:WalletHistoryCoverage|undefined,records:number):string[]{
  if(!coverage)return [];
  return [
    `Wallet history search in this session. Wallet ${coverage.wallet}, disposal year ${coverage.year}.`,
    `Scanned ${coverage.scannedSignatures} finalized transactions across ${coverage.pagesScanned} pages. This packet includes ${records} receipts.`,
    ...(coverage.truncated?[coverage.truncatedReason||'Search coverage is incomplete. Some records may be missing.']:[]),
    ...coverage.unresolvedCandidates.flatMap(({signature,reason})=>[
      reason==='missing-disposal-time'?'Unresolved receipt. Disposal time unavailable.':'Unresolved receipt. Verification unavailable.',
      signature,
    ]),
  ];
}
const fiatText=(v:FiatValue,cur:string)=>v.lamports===null?'unknown':v.valueMicros===null?'price unavailable':decimal(v.valueMicros)+' '+cur;
const colText=(c:Column,cur:string)=>c.valueMicros===null?'incomplete: an amount or price is unavailable':decimal(c.valueMicros)+' '+cur;
const priceText=(ref:RefPrice|null,cur:string)=>ref?decimal(ref.priceMicros)+' '+cur+' per SOL at '+ref.at:'unavailable';
export function exitReportCsv(report:ExitReport){
  const cur=report.currency.toUpperCase();
  type Col={h:string;num?:boolean;row:(r:ExitReportRecord)=>string;total?:(t:ExitTotals)=>string};
  const v=(pick:(r:ExitReportRecord)=>FiatValue)=>({lamports:(r:ExitReportRecord)=>pick(r).lamports??'',micros:(r:ExitReportRecord)=>decimal(pick(r).valueMicros)});
  const proceeds=v(r=>r.fiat.values.proceeds),together=v(r=>r.fiat.values.proceedsWithDeposit),other=v(r=>r.fiat.values.otherRefund),fees=v(r=>r.fiat.values.fees),deposit=v(r=>r.fiat.values.deposit);
  const otherDeposit=v(r=>r.fiat.values.otherDeposit),unattributed=v(r=>r.fiat.values.unattributed);
  const tl=(pick:(t:ExitTotals)=>Column|null)=>(t:ExitTotals)=>pick(t)?.lamports??'';
  const tm=(pick:(t:ExitTotals)=>Column|null)=>(t:ExitTotals)=>decimal(pick(t)?.valueMicros??null);
  const cols:Col[]=[
    {h:'Kind',row:r=>r.label,total:t=>'TOTAL ('+t.records+(t.records===1?' record)':' records)')},
    {h:'Wallet',row:r=>r.wallet},{h:'Mint',row:r=>r.mint},{h:'Token account',row:r=>r.source},{h:'Raw units',num:true,row:r=>r.amount},
    {h:'Sale signature',row:r=>r.sale.signature},{h:'Sale time (UTC)',row:r=>r.sale.at??''},
    {h:'Sale SOL change incl. fee (lamports)',num:true,row:r=>r.sale.solChangeLamports},{h:'Sale fee (lamports)',num:true,row:r=>r.sale.feeLamports},
    {h:'Receipt signature',row:r=>r.receipt.signature},{h:'Receipt time (UTC)',row:r=>r.receipt.at??''},
    {h:'Receipt SOL change incl. fee (lamports)',num:true,row:r=>r.receipt.solChangeLamports},{h:'Receipt fee (lamports)',num:true,row:r=>r.receipt.feeLamports},
    {h:'Net SOL change (lamports)',num:true,row:r=>r.netSolChangeLamports},{h:'Evidence SHA-256',row:r=>r.evidenceHash},{h:'Stored evidence copy',row:r=>r.evidenceState},
    {h:'Finalized order message',row:r=>r.orderMessageState??''},
    {h:'Other account refund (lamports)',num:true,row:r=>r.sale.otherRefundLamports??''},
    {h:'Sale explorer',row:r=>r.explorer[0]},{h:'Receipt explorer',row:r=>r.explorer[1]},{h:'Currency',row:()=>cur,total:()=>cur},
    {h:'Sale proceeds (lamports)',num:true,row:proceeds.lamports,total:tl(t=>t.proceeds)},{h:`Sale proceeds (${cur})`,num:true,row:proceeds.micros,total:tm(t=>t.proceeds)},
    {h:'Sale and deposit together, not separable (lamports)',num:true,row:together.lamports,total:tl(t=>t.proceedsWithDeposit)},
    {h:`Sale and deposit together, not separable (${cur})`,num:true,row:together.micros,total:tm(t=>t.proceedsWithDeposit)},
    {h:`Other account refund, not proceeds (${cur})`,num:true,row:other.micros},
    {h:'Transaction fees (lamports)',num:true,row:fees.lamports,total:tl(t=>t.fees)},{h:`Transaction fees (${cur})`,num:true,row:fees.micros,total:tm(t=>t.fees)},
    {h:'Account deposit returned (lamports)',num:true,row:deposit.lamports,total:tl(t=>t.deposit)},{h:`Account deposit returned (${cur})`,num:true,row:deposit.micros,total:tm(t=>t.deposit)},
    {h:'Deposit paid into another account (lamports)',num:true,row:otherDeposit.lamports,total:tl(t=>t.otherDeposit)},
    {h:`Deposit paid into another account (${cur})`,num:true,row:otherDeposit.micros,total:tm(t=>t.otherDeposit)},
    {h:'Unattributed wallet change (lamports)',num:true,row:unattributed.lamports,total:tl(t=>t.unattributed)},
    {h:`Unattributed wallet change (${cur})`,num:true,row:unattributed.micros,total:tm(t=>t.unattributed)},
    {h:`SOL price at sale (${cur})`,num:true,row:r=>decimal(r.fiat.prices.sale?.priceMicros??null)},{h:'SOL price time at sale (UTC)',row:r=>r.fiat.prices.sale?.at??''},{h:'SOL price source at sale',row:r=>r.fiat.prices.sale?.url??''},
    {h:`SOL price at receipt (${cur})`,num:true,row:r=>decimal(r.fiat.prices.receipt?.priceMicros??null)},{h:'SOL price time at receipt (UTC)',row:r=>r.fiat.prices.receipt?.at??''},{h:'SOL price source at receipt',row:r=>r.fiat.prices.receipt?.url??''},
    {h:'Price data',row:()=>report.attribution,total:()=>report.attribution},
    {h:'CoinGecko reference',row:()=>PRICE_REFERENCE,total:()=>PRICE_REFERENCE},
    {h:`Cost basis (${cur})`,num:true,row:r=>decimal(r.fiat.basis.valueMicros)},{h:'Cost basis status',row:r=>r.fiat.basis.status},{h:'Cost basis acquisition date (UTC)',row:r=>r.fiat.basis.acquiredAt??''},{h:'Cost basis acquisition signature',row:r=>r.fiat.basis.signature??''},
    {h:`Gain or loss before fees (${cur})`,num:true,row:r=>decimal(r.fiat.gainLossBeforeFeesMicros)},
    {h:'Note',row:r=>r.notes.join(' ')+' Price unavailable or unknown means blank. Blank means unknown.',
      total:t=>[report.statement,'A total is left blank when any record lacks an amount or a price'+([t.proceeds,t.fees,t.deposit,t.otherDeposit,t.unattributed].every(c=>c.complete)?'; none was missing here.':'; at least one was missing here.'),
        ...walletHistoryNotes(report.walletHistory,t.records)].join(' ')},
  ];
  const line=(f:(c:Col)=>string)=>cols.map(c=>quote(f(c),c.num)).join(',');
  const parts=[line(c=>c.h)];
  for(const r of report.records)parts.push(line(c=>c.row(r)));
  parts.push(line(c=>c.total?.(report.totals)??''));
  return parts.join('\r\n')+'\r\n';
}
const pdfText=(s:string)=>s.normalize('NFKD').replace(/[^ -~]/g,'?').replace(/[()\\]/g,'\\$&');
export function exitReportPdf(report:ExitReport):Buffer{
  const cur=report.currency.toUpperCase();
  const lines:[string,number,boolean][]=[];
  // Wrap by an approximate Helvetica width so long signatures and notes stay on the page.
  const put=(s:string,size=10,bold=false)=>{
    const width=Math.floor(520/(size*0.52));
    if(s.length<=width||size===0){lines.push([s,size,bold]);return;}
    let rest=s;
    while(rest.length>width){const at=rest.lastIndexOf(' ',width),cut=at>width/2?at:width;lines.push([rest.slice(0,cut),size,bold]);rest=rest.slice(cut).trimStart();}
    if(rest)lines.push([rest,size,bold]);
  };
  put(report.statement,10,true);put(report.attribution+' ('+PRICE_REFERENCE+'). Amounts in '+cur+'.',9);put('',6);
  for(const note of walletHistoryNotes(report.walletHistory,report.records.length))put(note,9);
  for(const [i,r] of report.records.entries()){
    // A form feed starts a new page when the whole record would not fit.
    put('\f',0);
    const f=r.fiat,val=(x:FiatValue)=>fiatText(x,cur);
    put('DISPOSAL '+(i+1),14,true);put(r.label,9);
    put('Wallet: '+r.wallet);put('Mint: '+r.mint);put('Token account: '+r.source);put('Raw units disposed: '+r.amount);
    put('Sale signature: '+r.sale.signature,8);put('Sale explorer: '+r.explorer[0],8);put('Sale time (UTC): '+(r.sale.at??'unknown'));
    put('Sale SOL change, fee included (lamports): '+r.sale.solChangeLamports);put('Sale fee (lamports): '+r.sale.feeLamports);
    put('Other account refund (lamports): '+(r.sale.otherRefundLamports??'unknown'));
    put('Receipt signature: '+r.receipt.signature,8);put('Receipt explorer: '+r.explorer[1],8);put('Receipt time (UTC): '+(r.receipt.at??'unknown'));
    put('Receipt SOL change, fee included (lamports): '+r.receipt.solChangeLamports);put('Receipt fee (lamports): '+r.receipt.feeLamports);
    put('Net SOL change across both (lamports): '+r.netSolChangeLamports,11,true);
    put('Value in '+cur+' (estimate from CoinGecko SOL price)',11,true);
    put('Sale proceeds: '+(f.values.proceeds.lamports===null?'unknown':f.values.proceeds.lamports+' lamports = '+val(f.values.proceeds)));
    if(f.values.proceedsWithDeposit.lamports!==null)put('Sale and deposit together, not separable: '+f.values.proceedsWithDeposit.lamports+' lamports = '+val(f.values.proceedsWithDeposit));
    if(f.values.otherRefund.lamports!==null&&f.values.otherRefund.lamports!=='0')put('Other account refund, not proceeds: '+f.values.otherRefund.lamports+' lamports = '+val(f.values.otherRefund));
    put('Transaction fees: '+(f.values.fees.lamports===null?'unknown':f.values.fees.lamports+' lamports = '+val(f.values.fees)));
    put('Account deposit returned: '+(f.values.deposit.lamports===null?'unknown':f.values.deposit.lamports+' lamports = '+val(f.values.deposit)));
    put('Deposit paid into another account: '+(f.values.otherDeposit.lamports===null?'unknown':f.values.otherDeposit.lamports+' lamports = '+val(f.values.otherDeposit)));
    put('Unattributed wallet change: '+(f.values.unattributed.lamports===null?'unknown':f.values.unattributed.lamports+' lamports = '+val(f.values.unattributed)));
    put('SOL price at sale: '+priceText(f.prices.sale,cur),9);put('SOL price at receipt: '+priceText(f.prices.receipt,cur),9);
    put('Price source: '+(f.prices.sale?.url??f.prices.receipt?.url??'unavailable'),8);
    put('Cost basis: '+(f.basis.status==='unknown'?'unknown':decimal(f.basis.valueMicros)+' '+cur+' ('+f.basis.status+(f.basis.signature?' '+f.basis.signature:'')+(f.basis.acquiredAt?', acquired '+f.basis.acquiredAt:'')+')'));
    put('Gain or loss before fees: '+(f.gainLossBeforeFeesMicros===null?'unknown':decimal(f.gainLossBeforeFeesMicros)+' '+cur));
    put('Evidence SHA-256: '+r.evidenceHash,9);put('Stored evidence copy: '+r.evidenceState);
    if(r.orderMessageState!==null)put('Finalized order message: '+r.orderMessageState);
    for(const n of r.notes)put(n,9);
    put('',12);
  }
  const t=report.totals;
  put('\f',0);
  put('TOTALS ('+t.records+(t.records===1?' record)':' records)'),14,true);
  put('Sale proceeds: '+colText(t.proceeds,cur),11,true);
  if(t.proceedsWithDeposit)put('Sale and deposit together, not separable: '+colText(t.proceedsWithDeposit,cur),11,true);
  put('Transaction fees: '+colText(t.fees,cur),11,true);
  put('Account deposit returned: '+colText(t.deposit,cur),11,true);
  put('Deposit paid into another account: '+colText(t.otherDeposit,cur),11,true);
  put('Unattributed wallet change: '+colText(t.unattributed,cur),11,true);
  put('A total is left blank when any record lacks an amount or a price.',9);
  const pages:string[]=[];let body='',y=0;
  const page=()=>{
    if(body)pages.push(body);
    body='0.97 0.968 0.94 rg 0 0 612 792 re f\n0.08 0.21 0.17 rg 0 677 612 115 re f\n'+
      'BT /FB 12 Tf 0.79 0.90 0.84 rg 42 750 Td (LAST BID   /   MAINNET / DISPOSAL RECORDS) Tj ET\n'+
      'BT /FB 30 Tf 1 1 1 rg 42 710 Td (Disposal records) Tj ET\n'+
      'BT /FB 9 Tf 0.10 0.20 0.17 rg 42 33 Td (PAGE '+(pages.length+1)+') Tj ET\n'+
      'BT /FB 9 Tf 0.10 0.20 0.17 rg 330 33 Td (Price data by CoinGecko API  |  Not tax advice) Tj ET\n';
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

const worksheetKind=(r:ExitReportRecord)=>r.kind==='last-bid-burn'?'burn/close':
  r.fiat.values.proceeds.lamports===null?'swap receipt':'sale';

export function exitWorksheetCsv(report:ExitReport){
  const cur=report.currency.toUpperCase();
  const dateOf=(iso:string|null)=>iso?iso.slice(0,10):'unknown';
  const desc=(r:ExitReportRecord)=>r.amount+' raw units of '+r.mint+' ('+worksheetKind(r)+')';
  let totalGain=0n,gainComplete=true,totalBasis=0n,basisComplete=true;
  for(const r of report.records){
    if(r.fiat.basis.valueMicros===null)basisComplete=false;else totalBasis+=BigInt(r.fiat.basis.valueMicros);
    if(r.fiat.gainLossBeforeFeesMicros===null)gainComplete=false;else totalGain+=BigInt(r.fiat.gainLossBeforeFeesMicros);
  }
  type Col={h:string;num?:boolean;row:(r:ExitReportRecord)=>string;total?:()=>string};
  const cols:Col[]=[
    {h:'Description of property',row:desc,total:()=>'TOTAL ('+report.records.length+(report.records.length===1?' disposal)':' disposals)')},
    {h:'Date acquired',row:r=>r.fiat.basis.acquiredAt??'Various / unknown'},
    {h:'Date sold or disposed',row:r=>dateOf(r.sale.at)},
    {h:`Proceeds (${cur})`,num:true,row:r=>decimal(r.fiat.values.proceeds.valueMicros),total:()=>decimal(report.totals.proceeds.valueMicros)},
    {h:`Cost or other basis (${cur})`,num:true,row:r=>decimal(r.fiat.basis.valueMicros),total:()=>basisComplete?decimal(String(totalBasis)):''},
    {h:'Basis source',row:r=>r.fiat.basis.status},
    {h:`Gain or loss before fees (${cur})`,num:true,row:r=>decimal(r.fiat.gainLossBeforeFeesMicros),total:()=>gainComplete?decimal(String(totalGain)):''},
    {h:'Disposal transaction',row:r=>r.sale.signature},
    {h:'Receipt transaction',row:r=>r.receipt.signature},
    {h:'Price data',row:()=>report.attribution,total:()=>report.attribution},
    {h:'CoinGecko reference',row:()=>PRICE_REFERENCE,total:()=>PRICE_REFERENCE},
    {h:'Note',row:()=>WORKSHEET_STATEMENT+' '+WORKSHEET_JURISDICTION+' '+HISTORICAL_PRICE_NOTE+' '+WORKSHEET_DETAIL_NOTE,
      total:()=>[WORKSHEET_STATEMENT,WORKSHEET_JURISDICTION,HISTORICAL_PRICE_NOTE,WORKSHEET_DETAIL_NOTE,
        ...walletHistoryNotes(report.walletHistory,report.records.length)].join(' ')},
  ];
  const line=(f:(c:Col)=>string)=>cols.map(c=>quote(f(c),c.num)).join(',');
  const parts=[line(c=>c.h)];
  for(const r of report.records)parts.push(line(c=>c.row(r)));
  parts.push(line(c=>c.total?.()??''));
  return parts.join('\r\n')+'\r\n';
}

export function exitWorksheetPdf(report:ExitReport):Buffer{
  const cur=report.currency.toUpperCase();
  const dateOf=(iso:string|null)=>iso?iso.slice(0,10):'unknown';
  const lines:[string,number,boolean][]=[];
  const put=(s:string,size=9,bold=false)=>{
    const width=Math.floor(520/(size*0.52));
    if(s.length<=width||size===0){lines.push([s,size,bold]);return;}
    let rest=s;
    while(rest.length>width){const at=rest.lastIndexOf(' ',width),cut=at>width/2?at:width;lines.push([rest.slice(0,cut),size,bold]);rest=rest.slice(cut).trimStart();}
    if(rest)lines.push([rest,size,bold]);
  };
  put(WORKSHEET_STATEMENT,10,true);
  put(WORKSHEET_JURISDICTION+' Amounts in '+cur+'. '+report.attribution+'.',8);
  put(PRICE_REFERENCE,8);
  put(HISTORICAL_PRICE_NOTE,8);
  put(WORKSHEET_DETAIL_NOTE,8);
  for(const note of walletHistoryNotes(report.walletHistory,report.records.length))put(note,9);
  put('',6);
  let totalBasis=0n,basisComplete=true,totalGain=0n,gainComplete=true;
  for(const [i,r] of report.records.entries()){
    if(r.fiat.basis.valueMicros===null)basisComplete=false;else totalBasis+=BigInt(r.fiat.basis.valueMicros);
    if(r.fiat.gainLossBeforeFeesMicros===null)gainComplete=false;else totalGain+=BigInt(r.fiat.gainLossBeforeFeesMicros);
    const kind=worksheetKind(r);
    const proc=r.fiat.values.proceeds.valueMicros!==null?decimal(r.fiat.values.proceeds.valueMicros)+' '+cur:'unknown';
    const bas=r.fiat.basis.valueMicros!==null?decimal(r.fiat.basis.valueMicros)+' '+cur:'unknown';
    const gl=r.fiat.gainLossBeforeFeesMicros!==null?decimal(r.fiat.gainLossBeforeFeesMicros)+' '+cur:'unknown';
    put(`${i+1}. ${r.amount} raw units of ${r.mint} (${kind})`,10,true);
    put(`   Acquired: ${r.fiat.basis.acquiredAt??'Various / unknown'}  |  Disposed: ${dateOf(r.sale.at)}`,9);
    put(`   Proceeds: ${proc}  |  Cost basis: ${bas}  |  Basis source: ${r.fiat.basis.status}`,9);
    put(`   Gain or (loss) before fees: ${gl}`,9);
    put('Disposal transaction: '+r.sale.signature,8);
    put('Receipt transaction: '+r.receipt.signature,8);
    put('',4);
  }
  put('WORKSHEET TOTALS ('+report.records.length+(report.records.length===1?' disposal)':' disposals)'),11,true);
  put('Proceeds: '+(report.totals.proceeds.valueMicros!==null?decimal(report.totals.proceeds.valueMicros)+' '+cur:'incomplete (missing amount or price)'),10);
  put('Cost or other basis: '+(basisComplete?decimal(String(totalBasis))+' '+cur:'incomplete (at least one basis unknown)'),10);
  put('Gain or (loss) before fees: '+(gainComplete?decimal(String(totalGain))+' '+cur:'incomplete (at least one proceeds or basis unknown)'),10);
  put(WORKSHEET_STATEMENT+' '+WORKSHEET_JURISDICTION,8);
  const pages:string[]=[];let body='',y=0;
  const page=()=>{
    if(body)pages.push(body);
    body='0.97 0.968 0.94 rg 0 0 612 792 re f\n0.08 0.21 0.17 rg 0 677 612 115 re f\n'+
      'BT /FB 12 Tf 0.79 0.90 0.84 rg 42 750 Td (LAST BID   /   FORM 8949-STYLE WORKSHEET) Tj ET\n'+
      'BT /FB 26 Tf 1 1 1 rg 42 710 Td (Disposal worksheet ('+pdfText(cur)+')) Tj ET\n'+
      'BT /FB 9 Tf 0.10 0.20 0.17 rg 42 33 Td (PAGE '+(pages.length+1)+') Tj ET\n'+
      'BT /FB 9 Tf 0.10 0.20 0.17 rg 250 33 Td (Worksheet for your tax adviser. Not a filed form. Not tax advice.) Tj ET\n';
    y=640;
  };
  page();
  for(const [s,size,bold] of lines){
    if(y<65)page();
    if(s)body+=`BT /${bold?'FB':'FR'} ${size} Tf 0.10 0.20 0.17 rg 42 ${y} Td (${pdfText(s)}) Tj ET\n`;
    y-=size+5;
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
