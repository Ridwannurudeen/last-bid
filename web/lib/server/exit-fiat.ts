import {raw} from '../../../src/core.ts';
import {parseIso} from '../../../src/report.ts';
import type {Currency,ExitAmounts,ExitFiatInput,ExitReceipt} from '../../../src/report.ts';
import {evidenceDeposit,receiptBreakdown} from '../../ui/journey.ts';
import type {ExitRecordData} from '../../ui/journey.ts';
import type {MarketSources} from './report-sources.ts';

// Splits a finalized exit receipt into the lines a disposal record shows. The same function the
// on-screen receipt uses decides what is sale proceeds, what is the account deposit and what is
// unknown, so the export can never show a split the receipt does not.
export function exitAmounts(r:ExitReceipt,order:Record<string,unknown>|null):ExitAmounts{
  const data=r as unknown as ExitRecordData;
  // The deposit recorded before the sale counts only when the stored order matched this receipt.
  const b=receiptBreakdown(data,evidenceDeposit({evidence:order},order?true:null));
  const str=(x:bigint|null)=>x===null?null:x.toString();
  return {
    proceeds:str(b.received),proceedsWithDeposit:str(b.saleAndDeposit),
    otherRefund:b.otherRefund!==null&&b.otherRefund>0n?b.otherRefund.toString():null,
    saleFee:r.swap.feeLamports,receiptFee:r.close.feeLamports,
    deposit:str(b.depositReturned),depositAt:b.closedBySwap?'sale':'receipt',
  };
}

// Only a confirmed buy into this exact account, from evidence whose hash matches the receipt, can
// be a cost basis. It must cover the whole balance sold. Anything else stays unknown.
export function confirmedBasis(r:ExitReceipt,order:Record<string,unknown>|null){
  const p=(order?.costBasis as {confirmedPurchase?:Record<string,unknown>}|undefined)?.confirmedPurchase;
  if(!order||!p||typeof p!=='object'||p.sourceAccount!==r.source||p.amount!==r.amount||!raw(p.usdMicros)||p.usdMicros==='0'||typeof p.signature!=='string')return null;
  return {usdMicros:p.usdMicros as string,signature:p.signature};
}

export async function exitFiatInput(r:ExitReceipt,order:Record<string,unknown>|null,market:MarketSources,currency:Currency):Promise<ExitFiatInput>{
  const settle=async(at:string|null)=>{const t=parseIso(at);return t===null?null:market.settle(t,currency);};
  // Prices are fetched one after another so the bounded data budget is spent in a fixed order.
  const saleRef=await settle(r.swap.at);
  const receiptRef=r.close.at===r.swap.at?saleRef:await settle(r.close.at);
  return {currency,amounts:exitAmounts(r,order),saleRef,receiptRef,basis:confirmedBasis(r,order)};
}
