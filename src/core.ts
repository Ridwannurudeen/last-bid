import {createHash} from 'node:crypto';

export const SOL='So11111111111111111111111111111111111111112';
export const USDC='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const TOKEN='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ABC='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function pubkey(s:unknown): s is string {
  if(typeof s!=='string'||s.length>44||s.length<32)return false;
  let n=0n; for(const c of s){const i=ABC.indexOf(c); if(i<0)return false; n=n*58n+BigInt(i);}
  const leading=s.match(/^1+/)?.[0].length??0;
  let bytes=0; for(;n>0;n>>=8n)bytes++;
  return bytes+leading===32;
}
export function raw(x:unknown):x is string {return typeof x==='string' && /^(0|[1-9]\d{0,19})$/.test(x) && BigInt(x)<=18446744073709551615n;}
export function micros(x:unknown):bigint|null {
  if(typeof x!=='string'&&typeof x!=='number')return null;
  const s=String(x); if(!/^\d{1,15}(\.\d{1,100})?$/.test(s)) return null;
  const [whole,frac='']=s.split('.');
  return BigInt(whole)*1000000n+BigInt(frac.padEnd(6,'0').slice(0,6));
}
export function stable(value:any):string {
  if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
  if(typeof value==='number'&&Number.isFinite(value))return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
  if(value&&Object.getPrototypeOf(value)===Object.prototype) return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
  throw Error('Not canonical JSON');
}
export const hash=(value:unknown)=>createHash('sha256').update(stable(value)).digest('hex');
export const threshold={dustMicros:10000n,poolMicros:100000000n,staleSecs:604800};
export type Check={kind:string; reason?:string; [p:string]:any};
export function classify({transfer,quote,pools,trades,purchase}:{transfer:Check;quote:Check;pools:Check;trades:Check;purchase:Check}) {
  if(transfer.kind==='blocked')return 'blocked';
  if(transfer.kind!=='ok')return 'unknown';
  if(quote.kind==='sellable')return 'sellable';
  if(quote.kind!=='no_route'&&quote.kind!=='dust')return 'unknown';
  if(pools.kind==='live'||trades.kind==='recent')return 'market_signal';
  if(pools.kind!=='low'||trades.kind!=='stale')return 'unknown';
  if(purchase.kind==='no_purchase')return 'no_purchase_record';
  return purchase.kind==='purchased'?'eligible':'unknown';
}
export function gate(rows:any[], owner:string|null, expected:number) {
  const count=rows.filter(r=>r.passes).length;
  const complete=rows.every(r=>r.usable);
  const owners=!!owner&&rows.some(r=>r.wallet===owner);
  return {status:!complete||!owners||rows.length!==expected?'INCONCLUSIVE':count>=3?'PASS':'FAIL',passedWallets:count,expectedWallets:expected,ownerIncluded:owners};
}
