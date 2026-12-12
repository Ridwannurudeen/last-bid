import {boundedBody,mainnet,unavailable} from '../../../lib/server/market.ts';
import {reviewedSaleEvidence} from '../../../../src/approval.ts';
import {pubkey} from '../../../../src/core.ts';
export const runtime='nodejs';
export const maxDuration=60;
export async function POST(req:Request){
  const body=await boundedBody(req);
  if(!pubkey(body?.wallet)||!pubkey(body?.source))return unavailable('A public wallet and source account are required.',400);
  try{
    // Review the requested account directly, even if it is not on page one.
    // The scan always verifies ownership against the wallet's RPC inventory.
    const r=await mainnet(body.wallet,undefined,body.source);
    const row=r.rows.find((x:any)=>x.address===body.source);
    return row?Response.json({evidence:row.evidence,hash:row.evidenceHash,marketComparison:row.marketComparison,costBasis:row.costBasis,
      eligibility:reviewedSaleEvidence(row.evidence,{wallet:r.wallet,mint:row.mint,source:row.address,amount:row.amount}),attested:false},
      {headers:{'cache-control':'no-store'}}):unavailable('Account not covered by this scan.',404);
  }catch(e){return e instanceof Error&&e.message==='Queue full'
    ?unavailable('Scanner busy. Try again shortly.',429)
    :unavailable('Evidence unavailable.');}
}
