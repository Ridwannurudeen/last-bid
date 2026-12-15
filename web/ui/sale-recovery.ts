import {EXIT_KEY} from './journey.ts';
import type {Cluster,Row,Summary} from './model.ts';

export type PendingSale={kind:'sale';signature:string;wallet:string;cluster:Cluster;lastValidBlockHeight:number;items:{row:Row;summary:Summary;evidenceHash:string}[];remaining:Row[]};
type Identity={wallet:string;swapSignature?:string;receiptSignature?:string}|Pick<PendingSale,'kind'|'wallet'|'cluster'|'signature'>;

export function readNativeSale(session?:{address:string;cluster:Cluster}|null):PendingSale|null{
  const raw=localStorage.getItem(EXIT_KEY);
  if(!raw)return null;
  let x;
  try{x=JSON.parse(raw);}catch{return null;}
  if(x?.kind!=='sale'||!['devnet','mainnet-beta'].includes(x.cluster)||!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x.wallet)||
    !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(x.signature)||!Number.isSafeInteger(x.lastValidBlockHeight)||x.lastValidBlockHeight<=0||
    !Array.isArray(x.items)||!x.items.length||!x.items.every((i:PendingSale['items'][number])=>i?.row?.address&&i.summary&&i.evidenceHash)||!Array.isArray(x.remaining))return null;
  if(session&&(x.wallet!==session.address||x.cluster!==session.cluster))return null;
  return x;
}

export function matchesSale(expected:Identity|null){
  const raw=localStorage.getItem(EXIT_KEY);
  if(!expected)return raw===null;
  if(!raw)return false;
  const saved=JSON.parse(raw);
  if(saved?.wallet!==expected.wallet)return false;
  if('kind' in expected)return saved.kind==='sale'&&saved.cluster===expected.cluster&&saved.signature===expected.signature;
  return saved.kind!=='sale'&&!!expected.swapSignature&&saved.swapSignature===expected.swapSignature&&saved.receiptSignature===expected.receiptSignature;
}

export async function updateSale(expected:Identity|null,next:string|null){
  if(!navigator.locks)throw Error('This browser cannot safely coordinate sale recovery across tabs. No new transaction was sent.');
  await navigator.locks.request(EXIT_KEY,async()=>{
    if(!matchesSale(expected))throw Error('The saved sale changed in another tab. Check its status before continuing.');
    if(next===null)localStorage.removeItem(EXIT_KEY);
    else localStorage.setItem(EXIT_KEY,next);
  });
  window.dispatchEvent(new Event('last-bid-sale'));
}
