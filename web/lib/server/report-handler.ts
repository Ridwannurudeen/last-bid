import {MarketSources,referenceInputs} from './report-sources.ts';
import {exitFiatInput} from './exit-fiat.ts';
import {createRecord,exitReport,exitReportCsv,exitReportPdf,exitReportRecord,exitWorksheetCsv,exitWorksheetPdf,reportCsv} from '../../../src/report.ts';
import type {ChainReceipt,Currency,DisposalReceipt,Report,ReportCluster,UserBasisInput} from '../../../src/report.ts';
import {hash,pubkey,raw} from '../../../src/core.ts';
import {ExitLookupError} from './exit.ts';
import {reportPdf} from '../../../src/report-pdf.ts';
import {boundedBody} from './market.ts';

const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff'};
const SIG=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const DATE=/^\d{4}-\d{2}-\d{2}$/;
export const MAX_PACKET_SIGNATURES=50;
const err=(error:string,status:number)=>Response.json({error},{status,headers});

function parseUserBasisMap(input:unknown):Record<string,UserBasisInput>{
  if(!input||typeof input!=='object'||Array.isArray(input))return {};
  const out:Record<string,UserBasisInput>={};
  for(const [k,v] of Object.entries(input as Record<string,unknown>)){
    if(!SIG.test(k)||!v||typeof v!=='object'||Array.isArray(v))continue;
    const item=v as Record<string,unknown>;
    if((item.currency!=='usd'&&item.currency!=='eur'&&item.currency!=='gbp')||!raw(item.micros))continue;
    const acquiredAt=typeof item.acquiredAt==='string'&&DATE.test(item.acquiredAt)?item.acquiredAt:null;
    out[k]={micros:item.micros as string,currency:item.currency,acquiredAt};
  }
  return out;
}

type ReportDeps={
  confirmedReceipts?:(signature:string,cluster:ReportCluster)=>Promise<ChainReceipt[]|null>;
  confirmedReceipt?:(signature:string,cluster:ReportCluster)=>Promise<ChainReceipt|null>;
  getEvidence:(id:string)=>Promise<unknown>;
  newMarket?:()=>MarketSources;
  exits?:{read:(signature:string)=>Promise<DisposalReceipt>;durable:()=>boolean};
};
export function reportHandler(deps:ReportDeps){
let active=0;
return async function HANDLE(req:Request){
  let signatures:string[]=[],source:string|null=null,givenCluster:string|null=null,currency='usd',format='json';
  let useEstimate=false,userBasisMap:Record<string,UserBasisInput>={};
  if(req.method==='POST'){
    const body=await boundedBody(req);
    if(!body||typeof body!=='object')return err('Invalid report request body.',400);
    signatures=Array.isArray(body.signatures)?body.signatures.filter((s:unknown):s is string=>typeof s==='string'):[];
    source=typeof body.source==='string'?body.source:null;
    givenCluster=typeof body.cluster==='string'?body.cluster:null;
    currency=typeof body.currency==='string'?body.currency:'usd';
    format=typeof body.format==='string'?body.format:'json';
    useEstimate=body.useEstimate===true;
    userBasisMap=parseUserBasisMap(body.userBasis);
  }else{
    const q=new URL(req.url).searchParams;
    signatures=q.getAll('signature');
    source=q.get('source');
    givenCluster=q.get('cluster');
    currency=q.get('currency')??'usd';
    format=q.get('format')??'json';
    useEstimate=q.get('useEstimate')==='1';
    const rawBasis=q.get('basis');
    if(rawBasis&&rawBasis.length<=16_000){
      try{userBasisMap=parseUserBasisMap(JSON.parse(rawBasis));}catch{}
    }
  }
  if(!signatures.length||signatures.length>MAX_PACKET_SIGNATURES||new Set(signatures).size!==signatures.length||signatures.some(s=>!SIG.test(s)))
    return err(`Use one to ${MAX_PACKET_SIGNATURES} distinct Solana transaction signatures.`,400);
  if(source!==null&&(!pubkey(source)||signatures.length!==1))return err('Use one transaction signature for a specific source.',400);
  if(givenCluster!=='mainnet-beta'&&givenCluster!=='mainnet'&&givenCluster!=='devnet')return err('Specify the settlement cluster.',400);
  const cluster:ReportCluster=givenCluster==='devnet'?'devnet':'mainnet-beta';
  if(currency!=='usd'&&currency!=='eur'&&currency!=='gbp')return err('Unsupported report currency.',400);
  if(cluster==='devnet'&&currency!=='usd')return err('Devnet receipts do not use a fiat currency.',400);
  if(!['json','csv','pdf','8949-csv','8949-pdf'].includes(format))return err('Invalid report format.',400);
  if(active>=3)return err('Report generation is busy. Try again shortly.',429);
  active++;
  try {
    // An exit or burn is read from its receipt first, as the receipt lookup does. Any other
    // transaction falls through to the program reader unchanged.
    if(cluster==='mainnet-beta'&&source===null&&deps.exits){
      const exits=deps.exits;
      let found:(DisposalReceipt|null)[];
      try {
        found=await Promise.all(signatures.map(s=>exits.read(s).catch(e=>{if(e instanceof ExitLookupError&&e.code!=='invalid')return null;throw e;})));
      } catch(e){return e instanceof ExitLookupError?err(e.message,409):err('Solana could not be reached to read this receipt. Try again shortly.',503);}
      if(found.some(Boolean)){
        if(!found.every(Boolean))return err('A report must contain exit/burn receipts or Last Bid program sales, not both.',400);
        if(new Set(found.map(r=>r!.wallet)).size!==1)return err('A combined report must contain one wallet only.',400);
        const market=deps.newMarket?.()??new MarketSources();
        const records=[];
        for(const r of found as DisposalReceipt[]){
          const stored=await deps.getEvidence(r.evidenceHash).catch(()=>null);
          const order=stored&&typeof stored==='object'?stored as Record<string,unknown>:null;
          const quote=order?.quote;
          const isExitOrder=r.kind==='jupiter-exit'&&order?.schema==='last-bid-exit/1'&&order.mode==='mainnet-readonly'&&
            order.wallet===r.wallet&&order.source===r.source&&order.mint===r.mint&&order.amount===r.amount&&
            !!quote&&typeof quote==='object'&&'venue' in quote&&quote.venue==='jupiter'&&hash(order)===r.evidenceHash;
          const isBurnOrder=r.kind==='last-bid-burn'&&order?.schema==='last-bid-burn/1'&&order.mode==='mainnet-readonly'&&
            order.wallet===r.wallet&&order.source===r.source&&order.mint===r.mint&&order.amount===r.amount&&
            hash(order)===r.evidenceHash;
          const matched=isExitOrder||isBurnOrder;
          const fiat=await exitFiatInput(r,matched?order:null,market,currency as Currency,{
            userBasis:userBasisMap[r.signature]??null,
            useEstimate,
          });
          records.push(exitReportRecord(r,stored,matched?'matched':exits.durable()?'not-found':'not-archived',fiat));
        }
        const report=exitReport(records,currency as Currency);
        const ext=format.endsWith('csv')?'csv':format.endsWith('pdf')?'pdf':'json';
        const baseName=format.startsWith('8949-')?'last-bid-form-8949-worksheet':'last-bid-exit-record';
        const send=(body:BodyInit,type:string)=>new Response(body,{headers:{...headers,'content-type':type,
          'content-disposition':`attachment; filename="${baseName}.${ext}"`}});
        if(format==='8949-csv')return send(exitWorksheetCsv(report),'text/csv; charset=utf-8');
        if(format==='8949-pdf')return send(new Uint8Array(exitWorksheetPdf(report)),'application/pdf');
        if(format==='csv')return send(exitReportCsv(report),'text/csv; charset=utf-8');
        if(format==='pdf')return send(new Uint8Array(exitReportPdf(report)),'application/pdf');
        return send(JSON.stringify(report,null,2)+'\n','application/json; charset=utf-8');
      }
    }
    if(format==='8949-csv'||format==='8949-pdf')return err('Form 8949-style worksheet is available for mainnet exit and burn disposal records.',400);
    let settlements:(ChainReceipt[]|null)[];
    try {
      settlements=await Promise.all(signatures.map(async s=>{
        if(deps.confirmedReceipts)return deps.confirmedReceipts(s,cluster);
        const row=await deps.confirmedReceipt?.(s,cluster);
        return row?[row]:null;
      }));
    } catch { return err('Unable to verify the requested Last Bid settlement on the selected cluster.',409); }
    if(settlements.some((rows,i)=>!rows?.length||rows.some(r=>r.signature!==signatures[i]||r.cluster!==cluster)))return err('Every settlement must have a finalized Last Bid receipt on the selected cluster.',409);
    const results=(settlements as ChainReceipt[][]).flat().filter(r=>source===null||source===r.source);
    if(!results.length)return err('No finalized sale for the requested source.',404);
    if(new Set(results.map(r=>r.signature+':'+r.source)).size!==results.length)return err('Duplicate source receipt.',409);
    if(new Set(results.map(r=>r.wallet)).size!==1)return err('A combined report must contain one wallet only.',400);
    const market=deps.newMarket?.()??new MarketSources();
    const records=[];
    // Deterministic allocation of the bounded data call budget; do not race rows against one another.
    for(const receipt of results){
      const rawEv=await deps.getEvidence(receipt.evidenceHash).catch(()=>null);
      const {evidence,price,fx,marketContext}=await referenceInputs(receipt,rawEv,market,currency as Currency);
      records.push(createRecord(receipt,evidence,price,currency as Currency,fx,marketContext));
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
