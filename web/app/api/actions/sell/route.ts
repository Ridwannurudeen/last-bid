import {pubkey,SOL} from '../../../../../src/core.ts';
import {GENESIS,ReviewError,allowance,clusterAvailability,clusterOf,reviewInput,reviewSale,sourceForAction} from '../../../../lib/server/devnet';
import type {Cluster} from '../../../../lib/server/devnet';
import {boundedBody} from '../../../../lib/server/market';
export const runtime='nodejs';
export const maxDuration=60;
const headers=(c:Cluster)=>({
  'access-control-allow-origin':'*',
  'access-control-allow-methods':'GET,POST,OPTIONS',
  'access-control-allow-headers':'Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Blockchain-Ids, X-Accept-Action-Version',
  'access-control-expose-headers':'X-Action-Version, X-Blockchain-Ids',
  'x-action-version':'2.4','x-blockchain-ids':'solana:'+GENESIS[c].slice(0,32),'cache-control':'no-store',
});
const output=(c:Cluster,x:object,status=200)=>Response.json(x,{status,headers:headers(c)});
const cluster=(r:Request)=>clusterOf(new URL(r.url).searchParams.get('cluster')??'mainnet-beta');
function icon(url:URL){
  try{
    const override=new URL(process.env.LAST_BID_PUBLIC_ORIGIN??url.origin);
    if(override.protocol==='https:'||override.hostname==='localhost'||override.hostname==='127.0.0.1')
      return new URL('/brand.svg',override.origin).href;
  }catch{}
  return new URL('/brand.svg',url.origin).href;
}
export function OPTIONS(req:Request){return new Response(null,{status:204,headers:headers(cluster(req)??'mainnet-beta')});}
export async function GET(req:Request){
  const u=new URL(req.url),mint=u.searchParams.get('mint'),c=cluster(req);
  if(!c)return output('mainnet-beta',{message:'Unsupported Solana cluster.'},400);
  const ready=await clusterAvailability(c).catch(()=>null);
  const dev=c==='devnet';
  const fixture=(process.env.LAST_BID_DEVNET_FIXTURE_MINTS??'').split(',').map(x=>x.trim()).includes(mint??'');
  const allowed=pubkey(mint)&&mint!==SOL&&Boolean(ready?.enabled)&&(!dev||fixture);
  const title=dev?'Last Bid | Devnet test':'Last Bid | Mainnet sale review';
  const label=allowed?'Review sale':'Sale unavailable';
  const description=dev?
    'Test tokens only. An optional sale transfers the full chosen balance and closes that account. Market and purchase checks are skipped.':
    'Review an optional sale of one token account. Evidence must pass market and purchase checks. A completed sale transfers its full balance and closes the account. No tax outcome is promised.';
  return output(c,{type:'action',title,icon:icon(u),description,label,disabled:!allowed,
    ...(allowed?{links:{actions:[{type:'transaction',label,href:u.pathname+u.search}]}}:{error:{message:ready?.reason??'No eligible mint selected.'}})});
}
export async function POST(req:Request){
  const u=new URL(req.url),mint=u.searchParams.get('mint'),wanted=u.searchParams.get('source'),c=cluster(req);
  if(!c)return output('mainnet-beta',{message:'Unsupported Solana cluster.'},400);
  const j=await boundedBody(req);
  if(!pubkey(mint)||mint===SOL||!pubkey(j?.account)||(wanted!==null&&!pubkey(wanted)))return output(c,{message:'Enter a valid wallet and mint.'},400);
  const wallet=j.account;
  if(!allowance({cluster:c,wallet}))return output(c,{message:'Try again in a few seconds.'},429);
  try{
    const source=await sourceForAction(c,wallet,mint,wanted);
    const t=(await reviewSale(reviewInput({cluster:c,wallet,mint,source}))).transactions[0];
    const s=t.summary;
    const lead=c==='devnet'?'Devnet test: ':'Mainnet review: ';
    return output(c,{type:'transaction',transaction:t.base64,message:lead+'transfer '+t.amount+' raw units and close the selected account. Price '+s.priceLamports+
      ', service fee at most '+s.feeLamports+', estimated network fee '+s.networkFeeLamports+', source deposit return '+s.rentRefundLamports+' lamports. Sign only if you accept.'});
  }catch(e){return output(c,{message:e instanceof ReviewError?e.message:'Sale review unavailable. No transaction was sent.'},e instanceof ReviewError?e.status:503);}
}
