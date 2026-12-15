import {raw} from '../../../src/core.ts';
import {parseIso} from '../../../src/report.ts';
import type {Currency,DisposalReceipt,EstimateBasisInput,ExitAmounts,ExitFiatInput,UserBasisInput} from '../../../src/report.ts';
import {receiptBreakdown} from '../../ui/journey.ts';
import type {MarketSources,WalletEstimate} from './report-sources.ts';

// Splits a finalized exit or burn receipt into the lines a disposal record shows. The same function
// the on-screen receipt uses decides what is sale proceeds, what is the account deposit and what
// is unknown, so the export can never show a split the receipt does not.
export function exitAmounts(r:DisposalReceipt):ExitAmounts{
  if(r.kind==='last-bid-burn'){
    return {
      proceeds:'0',proceedsWithDeposit:null,otherRefund:'0',otherDeposit:'0',
      unattributed:String(BigInt(r.netSolChangeLamports)-BigInt(r.depositReturnedLamports)+BigInt(r.burn.feeLamports)),
      saleFee:'0',receiptFee:r.burn.feeLamports,
      deposit:r.depositReturnedLamports,depositAt:'receipt',
    };
  }
  // Older data may omit the independently observed proceeds field entirely.
  const b=receiptBreakdown(r.swap.proceedsLamports===undefined?{...r,swap:{...r.swap,proceedsLamports:null}}:r);
  const str=(x:bigint|null)=>x===null?null:x.toString();
  return {
    proceeds:str(b.received),proceedsWithDeposit:str(b.saleAndDeposit),
    otherRefund:str(b.otherRefund),otherDeposit:str(b.otherDeposit),unattributed:str(b.unattributed),
    saleFee:r.swap.feeLamports,receiptFee:r.close.feeLamports,
    deposit:str(b.depositReturned),depositAt:b.closedBySwap?'sale':'receipt',
  };
}

// Only a confirmed buy into this exact account, from evidence whose hash matches the receipt, can
// be a cost basis. It must cover the whole balance sold. Anything else stays unknown.
export function confirmedBasis(r:DisposalReceipt,order:Record<string,unknown>|null){
  const p=(order?.costBasis as {confirmedPurchase?:Record<string,unknown>}|undefined)?.confirmedPurchase;
  if(!order||!p||typeof p!=='object'||p.sourceAccount!==r.source||p.amount!==r.amount||!raw(p.usdMicros)||p.usdMicros==='0'||typeof p.signature!=='string')return null;
  return {usdMicros:p.usdMicros as string,signature:p.signature};
}

export function estimatedBasis(r:DisposalReceipt,order:Record<string,unknown>|null):EstimateBasisInput|null{
  const w=(order?.costBasis as {walletEstimate?:Record<string,unknown>}|undefined)?.walletEstimate;
  if(!order||!w||typeof w!=='object'||w.amount!==r.amount||!raw(w.costMicros)||w.costMicros==='0')return null;
  const disposedAt=parseIso(r.kind==='jupiter-exit'?r.swap.at:r.burn.at);
  if(disposedAt===null)return null;
  const acquiredAt=typeof w.acquisitionDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(w.acquisitionDate)?w.acquisitionDate:null;
  const day=acquiredAt===null?null:parseIso(acquiredAt+'T00:00:00Z');
  if(w.acquisitionDate!=null&&(day===null||day>disposedAt))return null;
  if(w.lotDates!==undefined&&!Array.isArray(w.lotDates))return null;
  const lotDates=Array.isArray(w.lotDates)?w.lotDates:[];
  for(const date of lotDates){
    const at=parseIso(date);
    if(at===null||at>=disposedAt)return null;
  }
  if(w.lots!==undefined&&!Array.isArray(w.lots))return null;
  const lots=Array.isArray(w.lots)?w.lots:[];
  if(!acquiredAt&&!lots.length&&!lotDates.length)return null;
  for(const lot of lots){
    if(!lot||typeof lot!=='object'||Array.isArray(lot))return null;
    const at=parseIso(lot.acquiredAt);
    if(at===null){
      if(lot.acquiredAt!==undefined||(!acquiredAt&&!lotDates.length))return null;
    }else if(at>=disposedAt)return null;
  }
  return {usdMicros:w.costMicros as string,acquiredAt};
}

export async function exitFiatInput(
  r:DisposalReceipt,
  order:Record<string,unknown>|null,
  market:MarketSources,
  currency:Currency,
  opts?:{userBasis?:UserBasisInput|null;useEstimate?:boolean;otherDisposals?:DisposalReceipt[]},
):Promise<ExitFiatInput&{estimateBasis:(EstimateBasisInput&Partial<Pick<WalletEstimate,'allocations'>>)|null}>{
  const settle=async(at:string|null)=>{const t=parseIso(at);return t===null?null:market.settle(t,currency);};
  const basis=confirmedBasis(r,order);
  const userBasis=opts?.userBasis??null;
  const hasUserBasis=!!userBasis&&userBasis.currency===currency&&raw(userBasis.micros);
  const resolveEstimate=async()=>{
    if(!opts?.useEstimate||basis||hasUserBasis)return null;
    // Stored snapshots lack the reconciled wallet history for a combined same-mint packet.
    const stored=currency==='usd'&&!opts.otherDisposals?.length?estimatedBasis(r,order):null;
    if(stored)return stored;
    const decimals=typeof r.decimals==='number'?r.decimals:(typeof order?.decimals==='number'?order.decimals:null);
    return market.walletEstimate(r,decimals,currency,opts.otherDisposals);
  };
  // Prices are fetched one after another so the bounded data budget is spent in a fixed order.
  if(r.kind==='last-bid-burn'){
    const burnRef=await settle(r.burn.at);
    const estimateBasis=await resolveEstimate();
    return {
      currency,amounts:exitAmounts(r),saleRef:burnRef,receiptRef:burnRef,
      basis,userBasis,estimateBasis,
    };
  }
  const saleRef=await settle(r.swap.at);
  const receiptRef=r.close.at===r.swap.at?saleRef:await settle(r.close.at);
  const estimateBasis=await resolveEstimate();
  return {
    currency,amounts:exitAmounts(r),saleRef,receiptRef,
    basis,userBasis,estimateBasis,
  };
}
