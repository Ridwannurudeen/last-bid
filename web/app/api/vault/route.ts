import {pubkey} from '../../../../src/core.ts';
import {ReviewError,allowance,clusterOf,reviewResale,vaultState} from '../../../lib/server/devnet';
import {boundedBody,unavailable} from '../../../lib/server/market';
const headers={'cache-control':'no-store'};
export async function GET(req:Request){
  const c=clusterOf(new URL(req.url).searchParams.get('cluster')??'devnet');
  if(!c)return unavailable('Select a valid Solana cluster.',400);
  try{return Response.json(await vaultState(c),{headers});}
  catch(e){return e instanceof ReviewError?unavailable(e.message,e.status):unavailable('This vault could not be read.');}
}
export async function POST(req:Request){
  const j=await boundedBody(req),c=clusterOf(j?.cluster??'devnet');
  if(!c||!pubkey(j?.wallet)||!pubkey(j?.mint))return unavailable('Choose a Solana cluster, wallet, and mint.',400);
  if(!allowance({wallet:j.wallet,cluster:c}))return unavailable('Try the review again after a few seconds.',429);
  try{return Response.json(await reviewResale(c,j.wallet,j.mint),{headers});}
  catch(e){return e instanceof ReviewError?unavailable(e.message,e.status):unavailable('Resale review unavailable. No transaction was sent.');}
}
