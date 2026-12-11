import {open} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pubkey,raw,stable} from '../src/core.ts';
import {parseIso,verifiedEvidence,type ChainReceipt} from '../src/report.ts';
import {archiveEvidence} from '../web/lib/server/evidence-store.ts';

const signature=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const receiptKeys=['signature','cluster','source','wallet','mint','amount','evidenceHash','slot','soldAt',
  'priceLamports','feeLamports','rentRefundLamports','networkFeeLamports'] as const;
const object=(value:unknown):Record<string,unknown>|null=>
  value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;

function isReceipt(value:unknown):value is ChainReceipt {
  const r=object(value);
  if(!r||(r.cluster!=='devnet'&&r.cluster!=='mainnet-beta')||typeof r.signature!=='string'||!signature.test(r.signature)||
    typeof r.evidenceHash!=='string'||!/^[a-f0-9]{64}$/.test(r.evidenceHash)||parseIso(r.soldAt)===null)return false;
  return [r.source,r.wallet,r.mint].every(pubkey)&&
    [r.amount,r.slot,r.priceLamports,r.feeLamports,r.rentRefundLamports,r.networkFeeLamports].every(raw);
}

export async function recoverEvidence(report:unknown,readReceipt:(receipt:ChainReceipt)=>Promise<unknown>,
  restore?:typeof archiveEvidence){
  const input=object(report);
  if(input?.schema!=='last-bid-export/1'||(input.cluster!=='devnet'&&input.cluster!=='mainnet-beta')||
    !Array.isArray(input.records)||input.records.length<1||input.records.length>10)
    throw Error('Use a Last Bid JSON export with one to ten finalized records on one cluster.');
  const sources=new Set<string>();
  const candidates=input.records.map((value:unknown)=>{
    const record=object(value),receipt=record?.receipt,evidence=object(record?.evidence);
    if(!isReceipt(receipt)||receipt.cluster!==input.cluster||!evidence||evidence.schema!=='last-bid-evidence/1'||
      !verifiedEvidence(receipt,evidence)||evidence.mode!==(input.cluster==='devnet'?'devnet-fixture':'mainnet-readonly')||
      Buffer.byteLength(stable(evidence))>250_000)
      throw Error('Export contains an invalid scope or evidence record.');
    const scope=receipt.signature+':'+receipt.source;
    if(sources.has(scope))throw Error('Duplicate source receipt.');
    sources.add(scope);
    return {receipt,evidence};
  });
  for(const {receipt} of candidates){
    const confirmed=await readReceipt(receipt);
    if(!isReceipt(confirmed)||receiptKeys.some(k=>receipt[k]!==confirmed[k]))
      throw Error('A matching finalized receipt could not be verified.');
  }
  if(restore){
    for(const {receipt,evidence} of candidates){
      if(await restore(evidence,receipt.cluster)!==receipt.evidenceHash)throw Error('Evidence restore could not be verified.');
    }
  }
  return candidates.map(c=>c.receipt.evidenceHash);
}

async function main(){
  const [mode,file,address,...extra]=process.argv.slice(2);
  if((mode!=='--check'&&mode!=='--apply')||!file||!address||extra.length)
    throw Error('Usage: node scripts/recover-evidence.ts --check|--apply PRIVATE_REPORT.json TRUSTED_HTTPS_ORIGIN');
  const origin=new URL(address);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=='/')
    throw Error('Use the trusted Last Bid deployment HTTPS origin.');
  const reportFile=await open(file,'r');
  let report:unknown;
  try{
    const stat=await reportFile.stat();
    if(!stat.isFile()||stat.size>6_000_000)throw Error('Expected a bounded Last Bid JSON report file.');
    report=JSON.parse(await reportFile.readFile('utf8'));
  }finally{await reportFile.close();}
  const restored=await recoverEvidence(report,async receipt=>{
    const query=new URLSearchParams({cluster:receipt.cluster,signature:receipt.signature,source:receipt.source});
    const response=await fetch(origin.origin+'/api/receipt?'+query,{redirect:'error',signal:AbortSignal.timeout(10_000),cache:'no-store'});
    return response.status===200?response.json():null;
  },mode==='--apply'?archiveEvidence:undefined);
  console.log(mode==='--apply'?`Restored and verified ${restored.length} evidence records.`:`Verified ${restored.length} evidence records for restoration.`);
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  main().catch(error=>{
    console.error(error instanceof Error&&!(error instanceof SyntaxError)?error.message:'Invalid recovery report.');
    process.exitCode=1;
  });
}
