import {ReviewError,clusterOf,confirmedReceipts} from '../../../lib/server/devnet';
import {pubkey} from '../../../../src/core.ts';
import {unavailable} from '../../../lib/server/market';
const headers={'cache-control':'no-store'};
export async function GET(req:Request) {
  const params=new URL(req.url).searchParams;
  const source=params.get('source');
  if(source!==null&&!pubkey(source))return unavailable('Enter a valid source token account.',400);
  const sig=params.get('signature')??'';
  const cluster=clusterOf(params.get('cluster')??'devnet');
  if(!cluster||!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(sig))return unavailable('Enter a Solana cluster and a valid transaction signature.',400);
  try{
    const receipts=await confirmedReceipts(sig,cluster);
    if(!receipts)return Response.json({status:'pending'},{status:202,headers});
    if(source){
      const r=receipts.find(x=>x.source===source);
      return r?Response.json(r,{headers}):unavailable('No sale for this source in the finalized packet.',404);
    }
    return Response.json(receipts.length===1?receipts[0]:{signature:sig,cluster,receipts},{headers});
  }catch(e){return e instanceof ReviewError?unavailable(e.message,e.status):unavailable('No finalized Last Bid sale could be confirmed.',503);}
}
