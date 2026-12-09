import {mainnet,unavailable,walletFrom} from '../../../lib/server/market';
import {pubkey} from '../../../../src/core.ts';
export const runtime='nodejs';
export const maxDuration=60;
export async function GET(req:Request) {
  const wallet=walletFrom(req);if(!wallet)return unavailable('Enter a valid Solana wallet address.',400);
  const cursor=new URL(req.url).searchParams.get('cursor');
  if(cursor!==null&&!pubkey(cursor))return unavailable('Invalid wallet page cursor.',400);
  try{return Response.json(await mainnet(wallet,cursor??undefined),{headers:{'cache-control':'no-store'}});}
  catch(e){return unavailable(e instanceof Error&&e.message==='Queue full'?'Scanner busy. Try again shortly.':'Mainnet wallet inventory is unavailable. Try again shortly.',e instanceof Error&&e.message==='Queue full'?429:503);}
}
