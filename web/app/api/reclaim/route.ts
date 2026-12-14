import {Net} from '../../../../src/providers.ts';
import {unavailable,walletFrom} from '../../../lib/server/market.ts';
import {previewAllowance} from '../../../lib/server/preview-budget.ts';
import {upstreamBudget} from '../../../lib/server/upstream-budget.ts';
import {
  InvalidReclaim,reclaimBatch,reclaimSummary,validReclaim,type ReclaimRequest,
} from '../../../lib/server/reclaim.ts';

export const runtime='nodejs';
export const maxDuration=60;
const upstream=upstreamBudget('mainnet-beta','preview');
const headers={'cache-control':'no-store'};
let active=0;

async function run(req:Request,wallet:string,batch?:ReclaimRequest){
  if(!previewAllowance(wallet,req.headers.get('x-real-ip'))||active>=2)
    return unavailable('Reclaim checks are busy. Try again shortly.',429);
  active++;
  try{
    const rpc=process.env.LAST_BID_MAINNET_RPC_URL||process.env.MAINNET_RPC_URL||process.env.RPC_URL;
    const signal=AbortSignal.any([req.signal,AbortSignal.timeout(42_000)]);
    const net=new Net({RPC_URL:rpc},fetch,signal,undefined,upstream);
    const result=batch?await reclaimBatch(batch,net):await reclaimSummary(wallet,net);
    return Response.json(result,{headers});
  }catch(e){
    if(e instanceof InvalidReclaim)return unavailable(e.message,400);
    return unavailable('Could not verify account deposits and reclaim amounts. Try again shortly.',503);
  }finally{active--;}
}

export async function GET(req:Request){
  const wallet=walletFrom(req);
  return wallet?run(req,wallet):unavailable('Enter a valid Solana wallet address.',400);
}

// The shared 4 KiB reader is too small for a selection of 400 addresses.
// Bound the actual stream too, not just the declared Content-Length.
async function readSelection(req:Request):Promise<unknown>{
  const max=24*1024;
  if(!req.body||Number(req.headers.get('content-length'))>max)return null;
  const reader=req.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if((size+=value.length)>max){await reader.cancel();return null;}
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }catch{return null;}
}

export async function POST(req:Request){
  const body=await readSelection(req);
  return validReclaim(body)?run(req,body.wallet,body):unavailable('Invalid wallet, source list or batch cursor.',400);
}
