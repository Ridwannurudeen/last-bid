import {ReviewError,clusterOf,confirmedReceipt} from '../../../lib/server/devnet';
import {unavailable} from '../../../lib/server/market';
const headers={'cache-control':'no-store'};
export async function GET(req:Request) {
  const params=new URL(req.url).searchParams;
  const sig=params.get('signature')??'';
  const cluster=clusterOf(params.get('cluster')??'devnet');
  if(!cluster||!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(sig))return unavailable('Enter a Solana cluster and a valid transaction signature.',400);
  try{
    const r=await confirmedReceipt(sig,cluster);
    return r?Response.json(r,{headers}):Response.json({status:'pending'}, {status:202,headers});
  }catch(e){return e instanceof ReviewError?unavailable(e.message,e.status):unavailable('No finalized Last Bid sale could be confirmed.',503);}
}
