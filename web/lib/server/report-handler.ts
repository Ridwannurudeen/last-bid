import {MarketSources,referenceInputs} from './report-sources.ts';
import {confirmedBasis,exitFiatInput} from './exit-fiat.ts';
import {createRecord,exitReport,exitReportCsv,exitReportPdf,exitReportRecord,exitWorksheetCsv,exitWorksheetPdf,parseIso,reportCsv,validAcquisitionDate} from '../../../src/report.ts';
import type {ChainReceipt,Currency,DisposalReceipt,Report,ReportCluster,UserBasisInput,WalletHistoryCoverage} from '../../../src/report.ts';
import {pubkey,raw} from '../../../src/core.ts';
import {ExitLookupError,verifyReceiptEvidence} from './exit.ts';
import {reportPdf} from '../../../src/report-pdf.ts';
import {boundedBody} from './market.ts';

const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff'};
const SIG=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
export const MAX_PACKET_SIGNATURES=50;
// Includes 50 88-character signatures, their basis entries and a wallet history summary.
const REPORT_BODY_BYTES=16*1024;
const REPORT_TIMEOUT_MS=50_000;
const EVIDENCE_TIMEOUT_MS=14_000;
const EVIDENCE_CONCURRENCY=8;
const err=(error:string,status:number,code?:string)=>Response.json({error,code},{status,headers});
const invalidDate=(error:string)=>err(error,400,'invalid-acquisition-date');

function parseUserBasisMap(input:unknown,signatures:string[]):Record<string,UserBasisInput>|null{
  if(!input||typeof input!=='object')return {};
  const out:Record<string,UserBasisInput>={};
  // Wallet-year packets can omit the repeated signature keys to fit discovery coverage.
  for(const [i,k] of signatures.entries()){
    const v=Array.isArray(input)?input[i]:(input as Record<string,unknown>)[k];
    if(!v||typeof v!=='object'||Array.isArray(v))continue;
    const item=v as Record<string,unknown>;
    if((item.currency!=='usd'&&item.currency!=='eur'&&item.currency!=='gbp')||!raw(item.micros))continue;
    const acquiredAt=item.acquiredAt??null;
    if(acquiredAt!==null&&(typeof acquiredAt!=='string'||parseIso(acquiredAt+'T00:00:00Z')===null))return null;
    out[k]={micros:item.micros,currency:item.currency,acquiredAt};
  }
  return out;
}

function parseWalletHistory(input:unknown,signatures:string[]):WalletHistoryCoverage|null{
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const {wallet,year,scannedSignatures,pagesScanned,truncated,truncatedReason,unresolvedCandidates}=input as Record<string,unknown>;
  if(!pubkey(wallet)||typeof year!=='number'||!Number.isInteger(year)||year<2020||year>2100||
    typeof scannedSignatures!=='number'||!Number.isInteger(scannedSignatures)||scannedSignatures<0||scannedSignatures>10_000||
    typeof pagesScanned!=='number'||!Number.isInteger(pagesScanned)||pagesScanned<0||pagesScanned>10||typeof truncated!=='boolean'||
    !(truncatedReason===null||typeof truncatedReason==='string'&&truncatedReason.length<=256&&!/[\u0000-\u001f\u007f]/.test(truncatedReason))||
    !Array.isArray(unresolvedCandidates)||unresolvedCandidates.length+signatures.length>100||
    (!truncated&&(truncatedReason!==null||unresolvedCandidates.length>0)))return null;
  const seen=new Set(signatures);
  const candidates:WalletHistoryCoverage['unresolvedCandidates']=[];
  for(const value of unresolvedCandidates){
    if(!value||typeof value!=='object'||Array.isArray(value))return null;
    const {signature,reason}=value as Record<string,unknown>;
    if(typeof signature!=='string'||!SIG.test(signature)||seen.has(signature)||
      (reason!=='unavailable'&&reason!=='missing-disposal-time'))return null;
    seen.add(signature);
    candidates.push({signature,reason});
  }
  return {wallet,year,scannedSignatures,pagesScanned,truncated,truncatedReason,unresolvedCandidates:candidates};
}

type ReportDeps={
  confirmedReceipts?:(signature:string,cluster:ReportCluster,signal:AbortSignal)=>Promise<ChainReceipt[]|null>;
  confirmedReceipt?:(signature:string,cluster:ReportCluster,signal:AbortSignal)=>Promise<ChainReceipt|null>;
  getEvidence:(id:string,signal:AbortSignal)=>Promise<unknown>;
  newMarket?:(signal:AbortSignal)=>MarketSources;
  exits?:{
    read:(signature:string,signal:AbortSignal)=>Promise<DisposalReceipt>;
    rpc?:(method:string,params:unknown[],signal:AbortSignal)=>Promise<unknown>;
    durable:()=>boolean;
  };
};

async function mapEvidence<T,U>(items:T[],read:(item:T)=>Promise<U>){
  const pending=items.entries();
  const results:U[]=[];
  await Promise.all(Array.from({length:Math.min(EVIDENCE_CONCURRENCY,items.length)},async()=>{
    for(const [index,item] of pending)results[index]=await read(item);
  }));
  return results;
}

async function loadEvidence(ids:string[],read:ReportDeps['getEvidence'],signal:AbortSignal){
  const unavailable={evidence:null,unavailable:true};
  const {promise:expired,resolve}=Promise.withResolvers<typeof unavailable>();
  const abort=()=>resolve(unavailable);
  signal.addEventListener('abort',abort,{once:true});
  try{
    const results=await mapEvidence([...new Set(ids)],async id=>{
      if(signal.aborted)return [id,unavailable] as const;
      try{
        const lookup=await Promise.race([expired,read(id,signal).then(evidence=>
          signal.aborted?unavailable:{evidence,unavailable:false})]);
        return [id,lookup] as const;
      }catch{return [id,unavailable] as const;}
    });
    return new Map(results);
  }finally{signal.removeEventListener('abort',abort);}
}

export function reportHandler(deps:ReportDeps){
let active=0;
return async function HANDLE(req:Request){
  const signal=AbortSignal.any([req.signal,AbortSignal.timeout(REPORT_TIMEOUT_MS)]);
  let signatures:string[]=[],source:string|null=null,givenCluster:string|null=null,currency='usd',format='json';
  let useEstimate=false,includeDownloads=false,basisInput:unknown,walletHistoryInput:unknown;
  if(req.method==='POST'){
    const body=await boundedBody(req,REPORT_BODY_BYTES,signal);
    if(!body||typeof body!=='object')return err('Invalid report request body.',400);
    signatures=Array.isArray(body.signatures)&&body.signatures.every((s:unknown):s is string=>typeof s==='string')?body.signatures:[];
    source=typeof body.source==='string'?body.source:null;
    givenCluster=typeof body.cluster==='string'?body.cluster:null;
    currency=typeof body.currency==='string'?body.currency:'usd';
    format=typeof body.format==='string'?body.format:'json';
    useEstimate=body.useEstimate===true;
    includeDownloads=body.includeDownloads===true;
    basisInput=body.userBasis;
    walletHistoryInput=body.walletHistory;
  }else{
    const q=new URL(req.url).searchParams;
    signatures=q.getAll('signature');
    source=q.get('source');
    givenCluster=q.get('cluster');
    currency=q.get('currency')??'usd';
    format=q.get('format')??'json';
    useEstimate=q.get('useEstimate')==='1';
    if(q.has('basis'))return err('Send entered cost basis in a POST request body.',400);
  }
  if(!signatures.length||signatures.length>MAX_PACKET_SIGNATURES||new Set(signatures).size!==signatures.length||signatures.some(s=>!SIG.test(s)))
    return err(`Use one to ${MAX_PACKET_SIGNATURES} distinct Solana transaction signatures.`,400);
  if(source!==null&&(!pubkey(source)||signatures.length!==1))return err('Use one transaction signature for a specific source.',400);
  if(givenCluster!=='mainnet-beta'&&givenCluster!=='mainnet'&&givenCluster!=='devnet')return err('Specify the settlement cluster.',400);
  const cluster:ReportCluster=givenCluster==='devnet'?'devnet':'mainnet-beta';
  if(currency!=='usd'&&currency!=='eur'&&currency!=='gbp')return err('Unsupported report currency.',400);
  if(cluster==='devnet'&&currency!=='usd')return err('Devnet receipts do not use a fiat currency.',400);
  if(!['json','csv','pdf','8949-csv','8949-pdf'].includes(format))return err('Invalid report format.',400);
  const userBasisMap=parseUserBasisMap(basisInput,signatures);
  if(!userBasisMap)return invalidDate('Enter a valid acquisition date.');
  const walletHistory=walletHistoryInput===undefined?undefined:parseWalletHistory(walletHistoryInput,signatures);
  if(walletHistoryInput!==undefined&&(!walletHistory||cluster!=='mainnet-beta'||source!==null))
    return err('Invalid wallet history coverage.',400);
  if(active>=3)return err('Report generation is busy. Try again shortly.',429);
  active++;
  try {
    // An exit or burn is read from its receipt first, as the receipt lookup does. Any other
    // transaction falls through to the program reader unchanged.
    if(cluster==='mainnet-beta'&&source===null&&deps.exits){
      const exits=deps.exits;
      let found:(DisposalReceipt|null)[];
      try {
        found=await Promise.all(signatures.map(s=>exits.read(s,signal).catch(e=>{if(e instanceof ExitLookupError&&e.code!=='invalid')return null;throw e;})));
      } catch(e){return e instanceof ExitLookupError?err(e.message,409):err('Solana could not be reached to read this receipt. Try again shortly.',503);}
      const disposals=found.filter(r=>r!==null);
      if(disposals.length){
        if(disposals.length!==signatures.length)return err('A report must contain exit/burn receipts or Last Bid program sales, not both.',400);
        if(disposals.some((r,i)=>r.signature!==signatures[i]))return err('The finalized receipt did not match the requested signature.',409);
        if(new Set(disposals.map(r=>r.wallet)).size!==1)return err('A combined report must contain one wallet only.',400);
        const identities=disposals.map(r=>r.kind==='jupiter-exit'?r.swapSignature:r.signature);
        if(new Set(identities).size!==identities.length)return err('Multiple receipts refer to the same disposal. Include one receipt for each disposal.',409);
        for(const r of disposals){
          const date=userBasisMap[r.signature]?.acquiredAt;
          const saleAt=r.kind==='jupiter-exit'?r.swap.at:r.burn.at;
          if(walletHistory&&(r.wallet!==walletHistory.wallet||saleAt?.slice(0,4)!==String(walletHistory.year)))
            return err('Some receipts could not be verified for this wallet and disposal year. Check individual receipts by signature.',409);
          const receiptAt=r.kind==='jupiter-exit'?r.close.at:r.burn.at;
          if(date&&!validAcquisitionDate(date,saleAt??receiptAt))
            return invalidDate(saleAt?'The acquisition date must be on or before the disposal date.':
              receiptAt?'The acquisition date must be on or before the receipt date.':'The acquisition date cannot be in the future.');
        }
        const evidenceSignal=AbortSignal.any([signal,AbortSignal.timeout(EVIDENCE_TIMEOUT_MS)]);
        const archive=await loadEvidence(disposals.map(r=>r.evidenceHash),deps.getEvidence,evidenceSignal);
        const verified=await mapEvidence(disposals,r=>verifyReceiptEvidence(r,archive.get(r.evidenceHash)!.evidence,{
          rpc:async(method,params)=>{
            evidenceSignal.throwIfAborted();
            return exits.rpc?.(method,params,evidenceSignal);
          },
        }));
        let missingArchive:'not-found'|'not-archived'|'unavailable'='not-found';
        try{if(!exits.durable())missingArchive='not-archived';}
        catch{missingArchive='unavailable';}
        const market=deps.newMarket?.(signal)??new MarketSources(undefined,undefined,undefined,signal);
        const records:ReturnType<typeof exitReportRecord>[]=[];
        const sameHolding=(a:DisposalReceipt,b:DisposalReceipt)=>a.wallet===b.wallet&&a.mint===b.mint;
        const ordered=disposals.map((r,i)=>({r,i,at:parseIso(r.kind==='jupiter-exit'?r.swap.at:r.burn.at)}));
        if(useEstimate)ordered.sort((a,b)=>(a.at??Infinity)-(b.at??Infinity));
        const claimed=new Map<string,Set<string>>();
        for(const {r,i} of ordered){
          const {evidence,orderMessageState}=verified[i];
          const otherDisposals=useEstimate?disposals.filter(other=>other!==r&&sameHolding(r,other)):[];
          const fiat=await exitFiatInput(r,evidence,market,currency as Currency,{
            userBasis:userBasisMap[r.signature]??null,
            useEstimate,otherDisposals,
          });
          const allocations=fiat.estimateBasis?.allocations;
          if(allocations){
            const key=r.wallet+':'+r.mint;
            const used=claimed.get(key)??new Set<string>();
            const confirmed=new Set(otherDisposals.map(other=>confirmedBasis(other,verified[disposals.indexOf(other)].evidence)?.signature));
            // FIFO allocates the entire remaining balance of each lot. Reusing an identity
            // would claim units already assigned, even if different windows return different amounts.
            if(allocations.reduce((amount,lot)=>amount+BigInt(lot.amount),0n)!==BigInt(r.amount)||
              allocations.some(lot=>used.has(lot.signature)||confirmed.has(lot.signature)))fiat.estimateBasis=null;
            else{
              for(const lot of allocations)used.add(lot.signature);
              claimed.set(key,used);
            }
          }
          const evidenceState=evidence?'matched':archive.get(r.evidenceHash)!.unavailable?'unavailable':missingArchive;
          records[i]=exitReportRecord(r,evidence,evidenceState,fiat,orderMessageState);
        }
        const report=exitReport(records,currency as Currency,walletHistory??undefined);
        const ext=format.endsWith('csv')?'csv':format.endsWith('pdf')?'pdf':'json';
        const baseName=format.startsWith('8949-')?'last-bid-form-8949-worksheet':'last-bid-exit-record';
        const send=(body:BodyInit,type:string)=>new Response(body,{headers:{...headers,'content-type':type,
          'content-disposition':`attachment; filename="${baseName}.${ext}"`}});
        if(format==='8949-csv')return send(exitWorksheetCsv(report),'text/csv; charset=utf-8');
        if(format==='8949-pdf')return send(new Uint8Array(exitWorksheetPdf(report)),'application/pdf');
        if(format==='csv')return send(exitReportCsv(report),'text/csv; charset=utf-8');
        if(format==='pdf')return send(new Uint8Array(exitReportPdf(report)),'application/pdf');
        if(includeDownloads)return Response.json({...report,downloads:{
          csv:exitReportCsv(report),
          pdf:exitReportPdf(report).toString('base64'),
          '8949-csv':exitWorksheetCsv(report),
          '8949-pdf':exitWorksheetPdf(report).toString('base64'),
        }},{headers});
        return send(JSON.stringify(report,null,2)+'\n','application/json; charset=utf-8');
      }
    }
    if(walletHistory)return err('Wallet history coverage is available for mainnet exit and burn disposal records.',400);
    if(format==='8949-csv'||format==='8949-pdf')return err('Form 8949-style worksheet is available for mainnet exit and burn disposal records.',400);
    let settlements:(ChainReceipt[]|null)[];
    try {
      settlements=await Promise.all(signatures.map(async s=>{
        if(deps.confirmedReceipts)return deps.confirmedReceipts(s,cluster,signal);
        const row=await deps.confirmedReceipt?.(s,cluster,signal);
        return row?[row]:null;
      }));
    } catch { return err('Unable to verify the requested Last Bid settlement on the selected cluster.',409); }
    if(settlements.some((rows,i)=>!rows?.length||rows.some(r=>r.signature!==signatures[i]||r.cluster!==cluster)))return err('Every settlement must have a finalized Last Bid receipt on the selected cluster.',409);
    const results=(settlements as ChainReceipt[][]).flat().filter(r=>source===null||source===r.source);
    if(!results.length)return err('No finalized sale for the requested source.',404);
    if(new Set(results.map(r=>r.signature+':'+r.source)).size!==results.length)return err('Duplicate source receipt.',409);
    if(new Set(results.map(r=>r.wallet)).size!==1)return err('A combined report must contain one wallet only.',400);
    const evidenceSignal=AbortSignal.any([signal,AbortSignal.timeout(EVIDENCE_TIMEOUT_MS)]);
    const archive=await loadEvidence(results.map(r=>r.evidenceHash),deps.getEvidence,evidenceSignal);
    const market=deps.newMarket?.(signal)??new MarketSources(undefined,undefined,undefined,signal);
    const records=[];
    // Deterministic allocation of the bounded data call budget; do not race rows against one another.
    for(const receipt of results){
      const lookup=archive.get(receipt.evidenceHash)!;
      const {evidence,price,fx,marketContext}=await referenceInputs(receipt,lookup.evidence,market,currency as Currency);
      records.push(createRecord(receipt,evidence,price,currency as Currency,fx,marketContext,lookup.unavailable));
    }
    const report:Report={schema:'last-bid-export/1',cluster,currency,records};
    const name='last-bid-'+(cluster==='devnet'?'devnet-test-receipts':'token-disposal-record');
    const reply=(body:BodyInit,type:string)=>new Response(body,{headers:{...headers,'content-type':type,
      'content-disposition':'attachment; filename="'+name+'.'+format+'"'}});
    if(format==='csv')return reply(reportCsv(report),'text/csv; charset=utf-8');
    if(format==='pdf')return reply(new Uint8Array(reportPdf(report)),'application/pdf');
    return reply(JSON.stringify(report,null,2)+'\n','application/json; charset=utf-8');
  }catch{return err('Could not build a report from verified records. No transaction was sent.',503);}
  finally{active--;}
};
}
