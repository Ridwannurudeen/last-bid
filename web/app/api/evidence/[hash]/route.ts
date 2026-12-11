import {unavailable,localEvidence} from '../../../../lib/server/market';
import {getEvidence} from '../../../../lib/server/evidence-store';
export async function GET(_:Request,ctx:{params:Promise<{hash:string}>}){
  const {hash}=await ctx.params;
  if(!/^[a-f0-9]{64}$/.test(hash))return unavailable('Invalid evidence hash.',400);
  const local=await getEvidence(hash);
  const evidence=local??localEvidence(hash);
  return evidence?Response.json(evidence,{headers:{'cache-control':'private, no-store'}}):unavailable('Not available on this server. Use the evidence copy in the downloaded report.',404);
}
