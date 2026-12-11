import type {Connection,Transaction,VersionedTransaction} from '@solana/web3.js';
import {stable} from '../src/canonical-json.ts';
import {allocatePacketFee} from '../web/lib/static-lookup.ts';
import {inspectSaleDraft,preflightSale,verifyNetwork} from '../web/ui/wallet.ts';
import type {Cluster,Summary} from '../web/ui/model.js';
import {address,cluster,draft,evidence,evidenceHash,holding,receipt,record,scan,signature} from './wire.ts';
import type {Evidence,SaleReceipt,WalletHolding,WalletScan} from './wire.js';

export type {Cluster,Summary} from '../web/ui/model.js';
export type {Evidence,MarketCheck,SaleReceipt,WalletHolding,WalletScan} from './wire.js';

export class LastBidError extends Error {
  constructor(message:string,readonly code:'http'|'transport'|'invalid-response'|'review-failed',readonly status?:number,options?:ErrorOptions){
    super(message,options);
    this.name='LastBidError';
  }
}

export type SaleReviewItem={
  readonly mint:string;readonly source:string;readonly amount:string;readonly decimals:number;
  readonly evidenceHash:string;readonly evidence:Readonly<Evidence>;readonly expiresAt:string;readonly summary:Readonly<Summary>;
};
type ReviewDetails={
  readonly wallet:string;readonly cluster:Cluster;readonly programId:string;readonly blockhash:string;
  readonly lastValidBlockHeight:number;readonly transactionNetworkFeeLamports:string;
  readonly items:readonly SaleReviewItem[];readonly remaining:readonly WalletHolding[];
};
export type SaleReview=ReviewDetails&({readonly kind:'legacy';readonly transaction:Transaction}|{readonly kind:'v0';readonly transaction:VersionedTransaction});
export type ReceiptResult={status:'pending'}|{status:'finalized';receipts:SaleReceipt[]};

export type LastBidOptions={baseUrl:string|URL;fetch?:typeof fetch};
export type ScanWalletInput={wallet:string;cluster?:Cluster;cursor?:string;signal?:AbortSignal};
export type ReviewSaleInput={
  wallet:string;cluster:Cluster;programId:string;assets:readonly WalletHolding[];rpc:Connection;versioned?:boolean;signal?:AbortSignal;
};
export type GetReceiptInput={signature:string;cluster:Cluster;source?:string;review?:SaleReview;signal?:AbortSignal};

const invalid=(message:string,status?:number)=>new LastBidError(message,'invalid-response',status);
const summaryFields=['priceLamports','feeLamports','rentRefundLamports','networkFeeLamports'] as const;

function origin(base:LastBidOptions['baseUrl']) {
  const url=new URL(base);
  const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(!(url.protocol==='https:'||url.protocol==='http:'&&loopback)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)
    throw new TypeError('Use a Last Bid HTTPS origin or a loopback HTTP origin.');
  return url.origin;
}

function receiptMatchesReview(row:SaleReceipt,expected:SaleReviewItem,wallet:string) {
  const terms=expected.summary;
  return row.wallet===wallet&&row.source===expected.source&&row.mint===expected.mint&&
    row.amount===expected.amount&&row.evidenceHash===expected.evidenceHash&&
    row.priceLamports===terms.priceLamports&&BigInt(row.feeLamports)<=BigInt(terms.feeLamports)&&
    row.rentRefundLamports===terms.rentRefundLamports&&row.networkFeeLamports===terms.networkFeeLamports;
}

export function createLastBidClient(options:LastBidOptions) {
  const base=origin(options.baseUrl),transport=options.fetch??globalThis.fetch.bind(globalThis);

  async function request(path:string,signal:AbortSignal|undefined,body?:object) {
    const deadline=AbortSignal.timeout(65_000);
    const bound=signal===undefined?deadline:AbortSignal.any([signal,deadline]);
    let response:Response;
    try{
      bound.throwIfAborted();
      response=await transport(new URL(path,base),{
        method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body),
        headers:body===undefined?{accept:'application/json'}:{accept:'application/json','content-type':'application/json'},
        cache:'no-store',redirect:'error',credentials:'omit',signal:bound,
      });
    }catch(cause){
      signal?.throwIfAborted();
      throw new LastBidError('Could not reach the Last Bid API.','transport',undefined,{cause});
    }
    let data:unknown;
    try{data=await response.json();}
    catch(cause){
      signal?.throwIfAborted();
      if(deadline.aborted)throw new LastBidError('The Last Bid response timed out.','transport',response.status,{cause});
      if(response.ok)throw invalid('The Last Bid API did not return valid JSON.',response.status);
    }
    signal?.throwIfAborted();
    if(!response.ok){
      const message=record(data)&&typeof data.error==='string'&&data.error.length>0&&data.error.length<=500?
        data.error:`The Last Bid API returned HTTP ${response.status}.`;
      throw new LastBidError(message,'http',response.status);
    }
    return {data,status:response.status};
  }

  async function getEvidence(hash:string,signal?:AbortSignal):Promise<Evidence> {
    if(!evidenceHash(hash))throw new TypeError('Provide a lowercase SHA-256 evidence hash.');
    const {data,status}=await request('/api/evidence/'+hash,signal);
    if(status!==200||!evidence(data))throw invalid('The evidence response is invalid.',status);
    let canonical:string;
    try{canonical=stable(data);}
    catch{throw invalid('The evidence is not canonicalizable JSON.',status);}
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical)));
    signal?.throwIfAborted();
    const computed=Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
    if(computed!==hash)throw invalid('The evidence does not match the requested hash.',status);
    return data;
  }

  async function scanWallet({wallet,cluster:network='mainnet-beta',cursor,signal}:ScanWalletInput):Promise<WalletScan> {
    if(!address(wallet)||!cluster(network)||cursor!==undefined&&(network==='devnet'||!address(cursor)))
      throw new TypeError('Provide a wallet, supported cluster, and a valid mainnet cursor when paging.');
    const query=new URLSearchParams({wallet});
    if(cursor!==undefined)query.set('cursor',cursor);
    const path=network==='devnet'?'/api/devnet':'/api/scan';
    const {data,status}=await request(path+'?'+query,signal);
    if(status!==200||!scan(data,wallet,network,cursor))throw invalid('The wallet scan did not match the request.',status);
    return data;
  }

  async function reviewSale({wallet,cluster:network,programId,assets,rpc,versioned=false,signal}:ReviewSaleInput):Promise<SaleReview> {
    if(!cluster(network)||!address(wallet)||!address(programId)||!rpc||typeof versioned!=='boolean'||
      !Array.isArray(assets)||assets.length<1||assets.length>4||!assets.every(asset=>holding(asset)&&asset.status==='eligible')||
      new Set(assets.map(asset=>asset.address)).size!==assets.length)
      throw new TypeError('Provide a wallet, a pinned program, an independent RPC, and one to four distinct eligible holdings.');
    const selected=assets.map(asset=>({...asset}));
    const {data,status}=await request('/api/sell-tx',signal,{cluster:network,wallet,versioned,
      assets:selected.map(asset=>({source:asset.address,mint:asset.mint}))});
    if(status!==200||!draft(data))throw invalid('The unsigned sale response is invalid.',status);

    try{
      const reviewed=await inspectSaleDraft(data,selected,wallet,network,rpc,versioned,programId);
      signal?.throwIfAborted();
      await verifyNetwork(rpc,reviewed.tx,reviewed.terms,network);
      signal?.throwIfAborted();
      const items=await Promise.all(reviewed.pairs.map(async ({offered,sale},i)=>{
        const row=reviewed.included[i];
        const proof=await getEvidence(offered.evidenceHash,signal);
        const expiresAt=sale.data.readBigInt64LE(48).toString();
        const mainnet=network==='mainnet-beta';
        if(proof.wallet!==wallet||proof.cluster!==network||proof.programId!==programId||proof.stage!=='approved-unsigned'||
          proof.mint!==row.mint||proof.source!==row.address||proof.amount!==row.amount||proof.decimals!==row.decimals||
          proof.tokenProgram!==sale.keys[7].pubkey.toBase58()||proof.configVersion!==offered.configVersion||proof.expiresAt!==expiresAt||
          proof.marketChecked!==mainnet||proof.purchaseChecked!==mainnet||
          summaryFields.some(field=>proof[field]!==offered.summary[field]))throw invalid('The evidence does not match the unsigned sale.');
        return {mint:row.mint,source:row.address,amount:row.amount,decimals:row.decimals,expiresAt,
          evidenceHash:offered.evidenceHash,evidence:proof,summary:offered.summary};
      }));
      await preflightSale(rpc,reviewed);
      signal?.throwIfAborted();
      if(items.some(item=>BigInt(item.expiresAt)<=BigInt(Math.floor(Date.now()/1000))))
        throw new LastBidError('The unsigned sale expired. Request a fresh review.','review-failed');
      const terms:ReviewDetails={wallet,cluster:network,programId,blockhash:reviewed.terms.blockhash,
        lastValidBlockHeight:reviewed.terms.lastValidBlockHeight,transactionNetworkFeeLamports:reviewed.terms.summary.networkFeeLamports,
        items,remaining:selected.slice(reviewed.included.length)};
      return reviewed.kind==='legacy'?{...terms,kind:'legacy',transaction:reviewed.tx}:{...terms,kind:'v0',transaction:reviewed.tx};
    }catch(cause){
      signal?.throwIfAborted();
      if(cause instanceof LastBidError)throw cause;
      throw new LastBidError('The unsigned sale did not pass transaction or RPC verification.','review-failed',undefined,{cause});
    }
  }

  async function getReceipt({signature:id,cluster:network,source,review,signal}:GetReceiptInput):Promise<ReceiptResult> {
    if(!signature(id)||!cluster(network)||source!==undefined&&!address(source)||
      review&&(review.cluster!==network||source!==undefined&&!review.items.some(item=>item.source===source)))
      throw new TypeError('Provide a valid Solana signature and a cluster and source that agree with the review.');
    const query=new URLSearchParams({signature:id,cluster:network});
    if(source!==undefined)query.set('source',source);
    const {data,status}=await request('/api/receipt?'+query,signal);
    if(status===202){
      if(record(data)&&data.status==='pending'&&Object.keys(data).length===1)return {status:'pending'};
      throw invalid('The pending receipt response is invalid.',status);
    }
    if(status!==200)throw invalid('The receipt response is invalid.',status);
    let receipts:SaleReceipt[];
    if(source===undefined&&record(data)&&Array.isArray(data.receipts)){
      const grouped=data.receipts;
      if(data.signature!==id||data.cluster!==network||grouped.length!==2||!grouped.every(row=>receipt(row,network,id))||
        grouped[0].wallet!==grouped[1].wallet||grouped[0].slot!==grouped[1].slot||grouped[0].soldAt!==grouped[1].soldAt||
        grouped[0].source===grouped[1].source||grouped[0].saleId===grouped[1].saleId)
        throw invalid('The grouped receipt did not match the request.',status);
      const total=grouped[0].transactionNetworkFeeLamports;
      if(total===undefined||grouped[1].transactionNetworkFeeLamports!==total||
        allocatePacketFee(BigInt(total),grouped.length).some((fee,i)=>String(fee)!==grouped[i].networkFeeLamports))
        throw invalid('The grouped receipt network fees are inconsistent.',status);
      receipts=grouped;
    }else if(receipt(data,network,id)&&(source===undefined?data.transactionNetworkFeeLamports===undefined:source===data.source)){
      receipts=[data];
    }else throw invalid('The finalized receipt did not match the request.',status);

    if(review){
      const expected=source===undefined?review.items:review.items.filter(item=>item.source===source);
      const packetFee=review.kind==='v0'?review.transactionNetworkFeeLamports:undefined;
      if(receipts.length!==expected.length||expected.some((item,i)=>
        !receiptMatchesReview(receipts[i],item,review.wallet)||receipts[i].transactionNetworkFeeLamports!==packetFee))
        throw invalid('The finalized receipts do not match the reviewed sale.',status);
    }
    return {status:'finalized',receipts};
  }

  return {scanWallet,reviewSale,getEvidence,getReceipt};
}
