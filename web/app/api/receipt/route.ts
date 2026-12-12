import {ReviewError,clusterOf,confirmedReceipts} from '../../../lib/server/devnet';
import {pubkey} from '../../../../src/core.ts';
import {unavailable} from '../../../lib/server/market';
import {exitRecord} from '../../../lib/server/exit';
import {exitDeps} from '../../../lib/server/exit-deps';
import {getEvidence,hasDurableEvidence} from '../../../lib/server/evidence-store';
import {hash} from '../../../../src/core.ts';
const headers={'cache-control':'no-store'};
export async function GET(req:Request) {
  const params=new URL(req.url).searchParams;
  const source=params.get('source');
  if(source!==null&&!pubkey(source))return unavailable('Enter a valid source token account.',400);
  const sig=params.get('signature')??'';
  const cluster=clusterOf(params.get('cluster')??'devnet');
  if(!cluster||!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(sig))return unavailable('Enter a Solana cluster and a valid transaction signature.',400);
  if(cluster==='mainnet-beta'&&source===null){
    try{
      const record=await exitRecord(sig,exitDeps);
      const stored=hasDurableEvidence()?await getEvidence(record.evidenceHash):null;
      return Response.json({...record,evidence:stored&&hash(stored)===record.evidenceHash?stored:null},{headers});
    }catch(e){
      if(!(e instanceof Error&&e.message.startsWith('This is not a Last Bid exit receipt')))return unavailable(e instanceof Error?e.message:'The exit receipt could not be read.',404);
    }
  }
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
