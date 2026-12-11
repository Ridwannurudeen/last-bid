import {boundedBody} from './market.ts';

// Browsers are refused by the public mainnet RPC, so the sale flow's own reads and sends go through here.
const METHODS=['getGenesisHash','getLatestBlockhash','isBlockhashValid','getFeeForMessage','simulateTransaction','sendTransaction','getSignatureStatuses'];
export async function rpcProxy(req:Request,rpcUrl:string,transport:typeof fetch=fetch){
  const j=await boundedBody(req);
  if(!j||typeof j.method!=='string'||!METHODS.includes(j.method))return Response.json({error:'RPC method not allowed.'},{status:400});
  const r=await transport(rpcUrl,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(9000),
    headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:j.id??1,method:j.method,params:Array.isArray(j.params)?j.params:[]})});
  return new Response(await r.text(),{status:r.status,headers:{'content-type':'application/json','cache-control':'no-store'}});
}
