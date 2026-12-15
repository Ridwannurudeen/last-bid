import {isIP} from 'node:net';

const maxKeys=512;

function allowance(burst:number,refillMs:number){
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

  return (wallet:string,proxyIp:string|null)=>{
    // The nginx preview vhost replaces X-Real-IP. Unproxied requests share one budget.
    const ip=proxyIp&&isIP(proxyIp)?proxyIp:'unverified';
    const now=Date.now(),walletNext=nextAdmission(wallets,wallet,now),ipNext=nextAdmission(ips,ip,now);
    if(walletNext===null||ipNext===null)return false;
    wallets.set(wallet,walletNext);
    ips.set(ip,ipNext);
    return true;
  };
}

export const previewAllowance=allowance(8,4000);
export const reclaimAllowance=allowance(6,10000);
