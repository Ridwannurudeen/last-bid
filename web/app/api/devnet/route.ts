import {devnetRows} from '../../../lib/server/devnet';
import {unavailable,walletFrom} from '../../../lib/server/market';
export async function GET(req:Request) {
  const wallet=walletFrom(req);if(!wallet)return unavailable('Enter a valid Solana wallet address.',400);
  try{return Response.json(await devnetRows(wallet),{headers:{'cache-control':'no-store'}});}
  catch{return unavailable('Devnet sales setup is pending. You can still try the preview without a wallet.');}
}
