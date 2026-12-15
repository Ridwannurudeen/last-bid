import {ReviewError,clusterOf,confirmedReceipts} from '../../../lib/server/devnet.ts';
import {pubkey} from '../../../../src/core.ts';
import type {EvidenceState} from '../../../../src/report.ts';
import {unavailable} from '../../../lib/server/market.ts';
import {exitRecord,ExitLookupError,verifyReceiptEvidence} from '../../../lib/server/exit.ts';
import {exitDepsForSignal} from '../../../lib/server/exit-deps.ts';
import {readArchivedEvidence,hasDurableEvidence} from '../../../lib/server/evidence-store.ts';
export const runtime='nodejs';
export const maxDuration=30;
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
      const signal=AbortSignal.any([req.signal,AbortSignal.timeout(25_000)]);
      const deps=exitDepsForSignal(signal);
      const record=await exitRecord(sig,deps);
      let archiveState:Exclude<EvidenceState,'matched'>='not-found',stored:unknown=null;
      try{
        if(hasDurableEvidence())stored=await readArchivedEvidence(record.evidenceHash,undefined,undefined,signal);
        else archiveState='not-archived';
      }catch{
        // An unavailable archive cannot erase an independently finalized record.
        archiveState='unavailable';
      }
      const verified=await verifyReceiptEvidence(record,stored,deps);
      return Response.json({...record,...verified,evidenceState:verified.evidence?'matched':archiveState},{headers});
    }catch(e){
      // Both readers read finalized transactions, so pending is pending for either. Any other
      // finalized transaction may still be a program sale; the program reader decides.
      if(!(e instanceof ExitLookupError))return unavailable('Solana could not be reached to read this receipt. Try again shortly.',503);
      if(e.code==='pending')return Response.json({status:'pending'},{status:202,headers});
      if(e.code==='invalid')return unavailable(e.message,404);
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
  }catch(e){
    // A finalized Mainnet signature that is not an exit receipt, read where no program is deployed.
    if(cluster==='mainnet-beta'&&source===null&&e instanceof ReviewError&&e.status===503)
      return unavailable('This signature is not a Last Bid receipt. Paste the signature of the closing receipt, not the sale.',404);
    return e instanceof ReviewError?unavailable(e.message,e.status):unavailable('No finalized Last Bid sale could be confirmed.',503);
  }
}
