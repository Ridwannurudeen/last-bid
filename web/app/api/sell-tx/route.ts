import {ReviewError,allowance,availability,reviewInput,reviewSale} from '../../../lib/server/devnet';
import {boundedBody,unavailable} from '../../../lib/server/market';
export const runtime='nodejs';
export const maxDuration=60;
const headers={'cache-control':'no-store'};
export async function GET(){
  try{return Response.json(await availability(),{headers});}
  catch{return unavailable('Sales configuration could not be verified.');}
}
export async function POST(req:Request){
  try{
    const t=reviewInput(await boundedBody(req));
    if(!allowance(t))return unavailable('Try the review again after a few seconds.',429);
    return Response.json(await reviewSale(t),{headers});
  }catch(e){
    if(e instanceof ReviewError)return unavailable(e.message,e.status);
    return unavailable('Review unavailable. No transaction was sent.');
  }
}
