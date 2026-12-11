import {pubkey} from '../../../../../../src/core.ts';
import {getMintObservation} from '../../../../../lib/server/mint-feed.ts';

export const runtime='nodejs';

const noStore={'cache-control':'no-store'};
let windowEnd=0;
let served=0;

export async function GET(_:Request,{params}:{params:Promise<{mint:string}>}){
  const {mint}=await params;
  if(!pubkey(mint))return Response.json({error:'Invalid Solana mint.'},{status:400,headers:noStore});
  const now=Date.now();
  if(now>=windowEnd){windowEnd=now+60_000;served=0;}
  if(served>=60)return Response.json({error:'Mint feed is busy. Try again shortly.'},
    {status:429,headers:{...noStore,'retry-after':String(Math.ceil((windowEnd-now)/1000))}});
  served++;
  const observation=getMintObservation(mint,now);
  return observation?Response.json(observation,{headers:noStore}):
    Response.json({error:'No recent market observation for this mint.'},{status:404,headers:noStore});
}
