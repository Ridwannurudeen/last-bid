import {Net} from '../../../src/providers.ts';
import {scan} from '../../../src/probe.ts';
import {reviewedSaleEvidence,type IntendedAsset} from '../../../src/approval.ts';
import {validateGateReceipt} from '../../../src/gate-receipt.ts';
import {hasDurableEvidence} from './evidence-store.ts';
import {coingeckoBudget} from './coingecko-budget.ts';
import {upstreamBudget} from './upstream-budget.ts';
const budget=coingeckoBudget('sale');
const upstream=upstreamBudget('mainnet-beta','sale');
export async function marketGateStatus() {
  try{
    const enc=process.env.LAST_BID_GATE_RECEIPT_BASE64??'';
    if(!enc||enc.length>24000||!process.env.COINGECKO_API_KEY||!hasDurableEvidence())return false;
    const receipt=JSON.parse(Buffer.from(enc,'base64').toString('utf8'));
    return validateGateReceipt(receipt,process.env.LAST_BID_GATE_SHA256??'',process.env.LAST_BID_GATE_OWNER??'');
  }catch{return false;}
}
const pending=new Set<string>();
export async function approveMarketAsset(asset:IntendedAsset,requestSignal?:AbortSignal){
  if(!await marketGateStatus())throw Error('Mainnet market gate is not verified');
  if(pending.size>=4||pending.has(asset.source))throw Error('Market evidence is busy');
  pending.add(asset.source);
  try{
    const timeout=AbortSignal.timeout(45000);
    const signal=requestSignal?AbortSignal.any([timeout,requestSignal]):timeout;
    const net=new Net({...process.env,RPC_URL:process.env.LAST_BID_MAINNET_RPC_URL||process.env.MAINNET_RPC_URL||process.env.RPC_URL},fetch,signal,budget,upstream);
    const inventory=await scan(net,asset.wallet,{source:asset.source,cap:1,fallback:true,signal});
    if(signal.aborted)throw Error('Market evidence review timed out');
    const row=inventory.rows[0];
    const verdict=reviewedSaleEvidence(row?.evidence,asset);
    if(!verdict.accepted)throw Error('Market or purchase evidence could not authorize this sale');
    return row.evidence;
  }finally{pending.delete(asset.source);}
}
