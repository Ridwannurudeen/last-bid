import {mainnet,unavailable,walletFrom} from '../../../lib/server/market';
import {scanQuery} from '../../../lib/server/scan-query.ts';
export const runtime='nodejs';
export const maxDuration=60;
export async function GET(req:Request) {
  const wallet=walletFrom(req);if(!wallet)return unavailable('Enter a valid Solana wallet address.',400);
  const query=scanQuery(new URL(req.url).searchParams);
  if('error' in query)return unavailable(query.error,400);
  const {cursor,discover}=query;
  try{return Response.json(await mainnet(wallet,cursor??undefined,undefined,discover??undefined),{headers:{'cache-control':'no-store'}});}
  catch(e){return unavailable(e instanceof Error&&e.message==='Queue full'?'Scanner busy. Try again shortly.':'Mainnet wallet inventory is unavailable. Try again shortly.',e instanceof Error&&e.message==='Queue full'?429:503);}
}
