import {isUInt,net,resaleAvailableTime,statusLabel} from '../web/ui/model.ts';
import {validAddress} from '../web/ui/wallet.ts';
import type {Cluster,Draft,Offer,SaleSource,Status,Summary} from '../web/ui/model.js';

export type MarketCheck={kind:string;reason?:string;[field:string]:unknown};
export type WalletHolding={
  mint:string;address:string;amount:string;decimals:number;status:Status;
  transfer:MarketCheck;quote:MarketCheck;pools:MarketCheck;trades:MarketCheck;purchase:MarketCheck;
  costMicros:string|null;evidenceHash:string|null;
};
export type WalletScan={
  wallet:string;mode:'mainnet-readonly'|'devnet';rows:WalletHolding[];notes:string[];
  tokenAccounts:number;scanned:number;nextCursor?:string|null;complete?:boolean;
};
export type Evidence={
  schema:'last-bid-evidence/1';mode:'mainnet-readonly'|'devnet-fixture';
  wallet:string;mint:string;source:string;amount:string;[field:string]:unknown;
};
export type SaleReceipt=Summary&{
  signature:string;cluster:Cluster;wallet:string;mint:string;source:string;amount:string;
  evidenceHash:string;soldAt:string;slot:string;saleId:string;vaultRentLamports:string;
  netBeforeNetworkFeeLamports:string;netLamports:string;transactionNetworkFeeLamports?:string;
};

const fields=['transfer','quote','pools','trades','purchase'] as const;
export const record=(value:unknown):value is Record<string,unknown>=>
  value!==null&&typeof value==='object'&&!Array.isArray(value);
export const cluster=(value:unknown):value is Cluster=>value==='mainnet-beta'||value==='devnet';
export const address=(value:unknown):value is string=>typeof value==='string'&&value.length>=32&&value.length<=44&&validAddress(value);
export const evidenceHash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)&&value!=='0'.repeat(64);
const positive=(value:unknown):value is string=>isUInt(value)&&value!=='0';
const unsignedCount=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const height=(value:unknown):value is number=>unsignedCount(value)&&value>0;
const base64=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=1644&&value.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(value);
const source=(value:unknown):value is SaleSource&Record<string,unknown>=>record(value)&&address(value.mint)&&address(value.source);
const hasSummary=(value:unknown):value is Summary&Record<string,unknown>=>record(value)&&positive(value.priceLamports)&&
  isUInt(value.feeLamports)&&isUInt(value.rentRefundLamports)&&isUInt(value.networkFeeLamports);

export function signature(value:unknown):value is string {
  if(typeof value!=='string'||value.length<64||value.length>88)return false;
  const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n=0n;
  for(const char of value){
    const digit=alphabet.indexOf(char);
    if(digit<0)return false;
    n=n*58n+BigInt(digit);
  }
  let length=value.match(/^1+/)?.[0].length??0;
  for(;n>0;n>>=8n)length++;
  return length===64;
}

export function holding(value:unknown):value is WalletHolding {
  return record(value)&&address(value.mint)&&address(value.address)&&positive(value.amount)&&
    unsignedCount(value.decimals)&&value.decimals<=255&&typeof value.status==='string'&&Object.hasOwn(statusLabel,value.status)&&
    (value.evidenceHash===null||evidenceHash(value.evidenceHash))&&
    (value.costMicros===null||typeof value.costMicros==='string'&&/^(0|[1-9]\d*)$/.test(value.costMicros))&&
    fields.every(field=>{
      const check=value[field];
      return record(check)&&typeof check.kind==='string'&&check.kind.length>0&&
        (check.reason===undefined||typeof check.reason==='string');
    });
}

export function scan(value:unknown,wallet:string,network:Cluster,cursor?:string):value is WalletScan {
  if(!record(value)||value.wallet!==wallet||value.mode!==(network==='devnet'?'devnet':'mainnet-readonly')||
    !Array.isArray(value.rows)||value.rows.length>8||!value.rows.every(holding)||
    !Array.isArray(value.notes)||!value.notes.every(note=>typeof note==='string')||
    !unsignedCount(value.tokenAccounts)||value.scanned!==value.rows.length||value.tokenAccounts<value.scanned||
    (value.complete!==undefined&&typeof value.complete!=='boolean'))return false;
  const rows=value.rows as WalletHolding[];
  if(new Set(rows.map(row=>row.address)).size!==rows.length)return false;
  if(network==='devnet')return value.nextCursor===undefined&&rows.every(row=>row.evidenceHash===null);
  return rows.every((row,i)=>row.evidenceHash!==null&&(i===0?cursor===undefined||row.address>cursor:row.address>rows[i-1].address))&&
    (value.nextCursor===null||address(value.nextCursor)&&value.nextCursor===rows.at(-1)?.address)&&
    (value.complete!==true||cursor===undefined&&value.nextCursor===null&&value.tokenAccounts===value.scanned);
}

function offer(value:unknown,grouped:boolean):value is Offer {
  return record(value)&&source(value)&&(grouped?value.base64==='':base64(value.base64))&&
    address(value.blockhash)&&height(value.lastValidBlockHeight)&&positive(value.amount)&&
    hasSummary(value.summary)&&evidenceHash(value.evidenceHash)&&isUInt(value.configVersion);
}

export function draft(value:unknown):value is Draft {
  if(!record(value)||!cluster(value.cluster)||!address(value.programId)||!address(value.wallet)||
    !Array.isArray(value.transactions)||(value.remaining!==undefined&&
      (!Array.isArray(value.remaining)||value.remaining.length>3||!value.remaining.every(source))))return false;
  const packet=value.packet;
  if(packet===undefined)return value.transactions.length===1&&offer(value.transactions[0],false);
  return value.transactions.length===0&&record(packet)&&base64(packet.base64)&&address(packet.blockhash)&&
    height(packet.lastValidBlockHeight)&&address(packet.lookupTable)&&isUInt(packet.networkFeeLamports)&&
    Array.isArray(packet.items)&&packet.items.length===2&&packet.items.every(item=>offer(item,true)&&
      item.blockhash===packet.blockhash&&item.lastValidBlockHeight===packet.lastValidBlockHeight);
}

export function evidence(value:unknown):value is Evidence {
  return record(value)&&value.schema==='last-bid-evidence/1'&&
    (value.mode==='mainnet-readonly'||value.mode==='devnet-fixture')&&
    (value.cluster===undefined||value.cluster===(value.mode==='devnet-fixture'?'devnet':'mainnet-beta'))&&
    address(value.wallet)&&address(value.mint)&&address(value.source)&&positive(value.amount);
}

export function receipt(value:unknown,network:Cluster,id:string):value is SaleReceipt {
  return record(value)&&hasSummary(value)&&value.signature===id&&value.cluster===network&&
    address(value.wallet)&&source(value)&&positive(value.amount)&&evidenceHash(value.evidenceHash)&&
    resaleAvailableTime(value.soldAt)!==null&&isUInt(value.slot)&&isUInt(value.saleId)&&isUInt(value.vaultRentLamports)&&
    isUInt(value.netBeforeNetworkFeeLamports)&&net(value).toString()===value.netLamports&&
    (BigInt(value.priceLamports)+BigInt(value.rentRefundLamports)-BigInt(value.feeLamports)).toString()===value.netBeforeNetworkFeeLamports&&
    (value.transactionNetworkFeeLamports===undefined||isUInt(value.transactionNetworkFeeLamports)&&
      BigInt(value.transactionNetworkFeeLamports)>=BigInt(value.networkFeeLamports));
}
