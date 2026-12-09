import {boundedBody,mainnet,unavailable} from '../../../lib/server/market';
import {reviewedSaleEvidence} from '../../../../src/approval.ts';
import {pubkey} from '../../../../src/core.ts';
export const runtime='nodejs';
export const maxDuration=60;
export async function POST(req:Request){
  const body=await boundedBody(req);
  if(!pubkey(body?.wallet)||!pubkey(body?.source))return unavailable('A public wallet and source account are required.',400);
  try{
    const r=await mainnet(body.wallet);
    const row=r.rows.find((x:any)=>x.address===body.source);
    return row?Response.json({evidence:row.evidence,hash:row.evidenceHash,eligibility:reviewedSaleEvidence(row.evidence,{wallet:r.wallet,mint:row.mint,source:row.address,amount:row.amount}),attested:false},{headers:{'cache-control':'no-store'}}):unavailable('Account not covered by this scan.',404);
  }catch{return unavailable('Evidence unavailable.');}
}
