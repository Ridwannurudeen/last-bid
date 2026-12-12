import {isIP} from 'node:net';

const burst=8, refillMs=4000, maxKeys=512;
const wallets=new Map<string,number>(), ips=new Map<string,number>();

function nextAdmission(bucket:Map<string,number>,key:string,now:number){
  const previous=bucket.get(key);
  if(previous===undefined&&bucket.size>=maxKeys){
    for(const [entry,ready] of bucket)if(ready<=now)bucket.delete(entry);
    if(bucket.size>=maxKeys)return null;
  }
  // A timestamp represents when all remaining credit will have refilled.
  const next=Math.max(now,previous??now)+refillMs;
  return next<=now+burst*refillMs?next:null;
}

export function previewAllowance(wallet:string,proxyIp:string|null){
  // The nginx preview vhost replaces X-Real-IP. Unproxied requests share one budget.
  const ip=proxyIp&&isIP(proxyIp)?proxyIp:'unverified';
  const now=Date.now(),walletNext=nextAdmission(wallets,wallet,now),ipNext=nextAdmission(ips,ip,now);
  if(walletNext===null||ipNext===null)return false;
  wallets.set(wallet,walletNext);
  ips.set(ip,ipNext);
  return true;
}
