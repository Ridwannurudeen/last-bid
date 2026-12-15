'use client';
import {type ReactNode,useEffect,useRef,useState} from 'react';
import {Icon} from './icons';
import {ReportPreview,previewFiat} from './report-preview';
import {clusterName,cut,explorer,sols} from './model';
import type {Cluster} from './model';
import {isBurnRecord,isExitRecord} from './journey';
import {BurnReceiptView,ExitRecordView,ReceiptView,apiMessage,fromErrors,sig,signedSols,utc} from './common';
import type {BurnRecord,ExitRecord} from './common';
import type {ExitReport,FiatValue,UserBasisInput} from '../../src/report.ts';
import type {discoverWalletYearRecords} from '../lib/server/exit.ts';

type Currency='usd'|'eur'|'gbp';
type PacketCol=ExitReport['totals']['proceeds'];
type DownloadFormat='csv'|'pdf'|'8949-csv'|'8949-pdf'|'json';
type PacketDownloads=Record<Exclude<DownloadFormat,'json'>,string>;
type UserBasisEntry={amount:string;currency:Currency;acquiredAt:string};
type WalletYearCoverage=Omit<Awaited<ReturnType<typeof discoverWalletYearRecords>>,'records'>;

const USER_BASIS_KEY='last-bid:user-basis:v1';
const BASE58_PUBKEY=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAINNET_EXAMPLE_RECEIPT='ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba';
const MAINNET_EXAMPLE_SALE='kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf';
const MAINNET_EXAMPLE_MINT='DBRiDgJAMsM95moTzJs7M9LnkGErpbv9v6CUR1DXnUu5';
const PACKET_LAYOUT_CSS=`
  #year-end-packet .report-form .select-row{flex:1 1 15rem;flex-direction:row;align-items:center}
  #year-end-packet .select-row input{flex:none;min-height:0}
  #year-end-packet .basis-inputs{display:flex;flex-wrap:wrap;gap:4px}
  #year-end-packet .basis-inputs input,#year-end-packet .basis-inputs select{max-width:100%;min-width:0}
  @media(max-width:760px){
    #year-end-packet .lot-table,#year-end-packet .lot-table tbody,#year-end-packet .lot-table tr{display:block}
    #year-end-packet .lot-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    #year-end-packet .lot-table td{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:8px;white-space:normal;overflow-wrap:anywhere}
    #year-end-packet .lot-table td::before{content:attr(data-label);font-weight:700}
    #year-end-packet .lot-table tr+tr{border-top:1px solid var(--rim)}
    #year-end-packet .lot-table tr+tr td{border-top:0}
  }
`;
export const MAX_PACKET_SIGNATURES=50;

export function toMicros(input:string):string|null{
  const s=input.trim();
  const m=/^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(s);
  if(!m)return null;
  const whole=BigInt(m[1]),frac=BigInt((m[2]??'').padEnd(6,'0'));
  return String(whole*1_000_000n+frac);
}

export function parsePacketSignatures(text:string):{ok:true;signatures:string[]}|{ok:false;error:string}{
  const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(!lines.length)return {ok:false,error:`Paste 1 to ${MAX_PACKET_SIGNATURES} mainnet receipt signatures, one per line.`};
  if(lines.length>MAX_PACKET_SIGNATURES)return {ok:false,error:`Paste at most ${MAX_PACKET_SIGNATURES} receipt signatures per packet.`};
  if(new Set(lines).size!==lines.length)return {ok:false,error:'Remove duplicate receipt signatures.'};
  const bad=lines.find(s=>!sig.test(s));
  if(bad)return {ok:false,error:'Not a valid Solana transaction signature: '+bad.slice(0,16)+'…'};
  return {ok:true,signatures:lines};
}

export function packetReportHref(signatures:string[],currency:Currency,format:'csv'|'pdf'|'json'|'8949-csv'|'8949-pdf'){
  const params=new URLSearchParams({cluster:'mainnet-beta',currency,format});
  for(const s of signatures)params.append('signature',s);
  return '/api/report?'+params;
}

function packetAmount(v:FiatValue,currency:Currency){
  if(v.status==='amount unknown'||v.lamports===null)return 'Unknown';
  if(v.status==='price unavailable'||v.valueMicros===null)return 'Price unavailable';
  return previewFiat(v.valueMicros,currency);
}

function packetTotalText(c:PacketCol,currency:Currency){
  if(!c.complete||c.valueMicros===null)return 'Price unavailable or amount unknown (total left blank)';
  return previewFiat(c.valueMicros,currency);
}

function loadSavedBasis():Record<string,UserBasisEntry>{
  try{
    const raw=localStorage.getItem(USER_BASIS_KEY);
    if(!raw)return {};
    const parsed=JSON.parse(raw);
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry):entry is [string,UserBasisEntry]=>{
      const [key,value]=entry;
      if(!sig.test(key)||!value||typeof value!=='object')return false;
      const candidate=value as Partial<UserBasisEntry>;
      return typeof candidate.amount==='string'&&typeof candidate.acquiredAt==='string'&&
        (candidate.currency==='usd'||candidate.currency==='eur'||candidate.currency==='gbp');
    }));
  }catch{return {};}
}

// Read-only lookup of a finished sale or burn from its signature. No wallet, no signing: it only reads finalized transactions.
export default function ReceiptLookup({children}:{children:ReactNode}){
  const [signature,setSignature]=useState(''),[requested,setRequested]=useState<Cluster>('mainnet-beta'),[devnetEnabled,setDevnetEnabled]=useState(false);
  const [currency,setCurrency]=useState<Currency>('usd');
  const [foundExit,setFoundExit]=useState<{record:ExitRecord;evidenceOk:boolean|null}|null>(null);
  const [foundBurn,setFoundBurn]=useState<{record:BurnRecord;evidenceOk:boolean|null}|null>(null);
  const [foundReport,setFoundReport]=useState<{signature:string;cluster:Cluster}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [packetText,setPacketText]=useState(''),[packetBusy,setPacketBusy]=useState(false),[packetError,setPacketError]=useState('');
  const [packet,setPacket]=useState<{signatures:string[];data:ExitReport;downloads:PacketDownloads;coverage:WalletYearCoverage|null}|null>(null);
  const [packetDirty,setPacketDirty]=useState(false);
  const [yearWallet,setYearWallet]=useState(''),[yearValue,setYearValue]=useState(()=>String(new Date().getUTCFullYear()));
  const [yearBusy,setYearBusy]=useState(false),[yearCoverage,setYearCoverage]=useState<WalletYearCoverage|null>(null);
  const [useEstimate,setUseEstimate]=useState(false);
  const [userBasis,setUserBasis]=useState<Record<string,UserBasisEntry>>({});
  const started=useRef(false);
  const packetRequest=useRef<AbortController|null>(null);
  const [showExample,setShowExample]=useState(false);
  const exampleFocus=useRef(false),exampleRegion=useRef<HTMLDivElement>(null);
  const packetFresh=!!packet&&!packetDirty&&!packetBusy&&!yearBusy;
  const coverage=packet?.coverage??yearCoverage;
  const example=packet?.data.records.length===1&&packet.data.records[0].receipt.signature===MAINNET_EXAMPLE_RECEIPT?
    packet.data.records[0]:null;
  useEffect(()=>{
    if(!example||!exampleFocus.current)return;
    exampleFocus.current=false;
    exampleRegion.current?.focus();
  },[example]);
  useEffect(()=>()=>packetRequest.current?.abort(),[]);
  const network=devnetEnabled?requested:'mainnet-beta';
  const href=(r:{cluster:Cluster;signature:string},format:'csv'|'pdf'|'json'|'8949-csv'|'8949-pdf')=>'/api/report?'+new URLSearchParams({cluster:r.cluster,signature:r.signature,format,...(r.cluster==='mainnet-beta'?{currency}:{})});

  const foundExitProps=foundExit&&{r:foundExit.record,evidenceOk:foundExit.evidenceOk,
    href:(format:DownloadFormat)=>href({cluster:'mainnet-beta',signature:foundExit.record.signature},format)};

  function basisPayload(signatures:string[]){
    const out:Record<string,UserBasisInput>={};
    for(const k of signatures){
      const v=userBasis[k];
      if(!v)continue;
      const micros=toMicros(v.amount);
      if(!micros)continue;
      out[k]={micros,currency:v.currency,acquiredAt:v.acquiredAt||null};
    }
    return out;
  }

  function updateEntry(sigKey:string,patch:Partial<UserBasisEntry>){
    setPacketDirty(true);
    setUserBasis(prev=>{
      const cur=prev[sigKey]??{amount:'',currency,acquiredAt:''};
      const next={...prev,[sigKey]:{...cur,...patch}};
      try{localStorage.setItem(USER_BASIS_KEY,JSON.stringify(next));}catch{}
      return next;
    });
  }

  async function lookup(raw=signature,on=network){
    if(busy)return;
    exampleFocus.current=false;
    const value=raw.trim();
    setShowExample(false);setError('');setFoundReport(null);setFoundExit(null);setFoundBurn(null);
    if(!sig.test(value)){setError('Enter a Solana transaction signature.');return;}
    setBusy(true);
    try{
      const r=await fetch('/api/receipt?cluster='+on+'&signature='+encodeURIComponent(value),{cache:'no-store'});
      const data=await r.json().catch(()=>null);
      if(r.status===202)throw Error('This signature is not finalized yet, or has no Last Bid sale. Finalization usually takes about a minute.');
      if(!r.ok)throw Error(apiMessage(data,'No finalized Last Bid sale was found for this signature.'));
      if(data?.kind==='jupiter-exit'){
        if(!isExitRecord(data,value))throw Error('The exit receipt could not be verified.');
        const {exitEvidenceHash}=await import('./wallet');
        setFoundExit({record:data as unknown as ExitRecord,evidenceOk:data.evidence?await exitEvidenceHash(data.evidence)===data.evidenceHash:null});
        return;
      }
      if(data?.kind==='last-bid-burn'){
        if(!isBurnRecord(data,value))throw Error('The burn receipt could not be verified.');
        const {exitEvidenceHash}=await import('./wallet');
        setFoundBurn({record:data as unknown as BurnRecord,evidenceOk:data.evidence?await exitEvidenceHash(data.evidence)===data.evidenceHash:null});
        return;
      }
      if(data?.signature!==value||data?.cluster!==on||
        !(typeof data.evidenceHash==='string'||(Array.isArray(data.receipts)&&data.receipts.length>1&&data.receipts.every((r:any)=>r?.signature===value&&r.cluster===on&&typeof r.evidenceHash==='string'))))throw Error('The finalized sale could not be verified.');
      setFoundReport({signature:value,cluster:on});
    }catch(e){setError(fromErrors(e));}
    finally{setBusy(false);}
  }

  async function buildPacket(targetCurrency=currency,overrideText?:string,overrideEstimate=useEstimate,scope=yearCoverage,search?:AbortController){
    if(packetBusy)return;
    const parsed=parsePacketSignatures(overrideText??packetText);
    setPacketError('');
    if(!parsed.ok){setPacket(null);setPacketError(parsed.error);return;}
    const samePacket=packet?.coverage===scope&&packet.signatures.join('\n')===parsed.signatures.join('\n');
    if(!samePacket)setPacket(null);
    setPacketDirty(true);
    const entries=basisPayload(parsed.signatures);
    const invalidAmount=parsed.signatures.some(s=>userBasis[s]?.amount.trim()&&!entries[s]);
    const amountError='Enter a nonnegative cost basis with up to 12 whole digits and 6 decimal places.';
    if(invalidAmount&&samePacket){exampleFocus.current=false;setPacketError(amountError);return;}
    const request=search??new AbortController(),{signal}=request;
    packetRequest.current=request;
    setPacketBusy(true);
    try{
      const post=async (userBasis:Record<string,UserBasisInput>)=>{
        const response=await fetch('/api/report',{
          method:'POST',
          headers:{'content-type':'application/json'},
          cache:'no-store',
          signal,
          body:JSON.stringify({
            cluster:'mainnet-beta',currency:targetCurrency,format:'json',
            signatures:parsed.signatures,useEstimate:overrideEstimate,
            userBasis:scope?parsed.signatures.map(s=>userBasis[s]??null):userBasis,includeDownloads:true,
            ...(scope?{walletHistory:{wallet:scope.wallet,year:scope.year,scannedSignatures:scope.scannedSignatures,
              pagesScanned:scope.pagesScanned,truncated:scope.truncated,truncatedReason:scope.truncatedReason,
              unresolvedCandidates:scope.unresolvedCandidates}}:{}),
          }),
        });
        return {response,data:await response.json().catch(()=>null)};
      };
      let correction=invalidAmount?amountError:'';
      let {response,data}=await post(invalidAmount?{}:entries);
      if(signal.aborted)return;
      if(!samePacket&&response.status===400&&data?.code==='invalid-acquisition-date'){
        correction=apiMessage(data,'Correct the acquisition date.');
        // A saved draft may predate validation. Open the editors with downloads disabled.
        ({response,data}=await post({}));
        if(signal.aborted)return;
      }
      if(!response.ok)throw Error(apiMessage(data,'Could not build the disposal packet.'));
      if(data?.schema!=='last-bid-exit-export/1'||data.cluster!=='mainnet-beta'||data.currency!==targetCurrency||
        !Array.isArray(data.records)||data.records.length!==parsed.signatures.length||data.totals?.records!==parsed.signatures.length||
        !data.records.every((record:ExitReport['records'][number],i:number)=>record?.receipt?.signature===parsed.signatures[i]&&
          (record.receipt.signature!==MAINNET_EXAMPLE_RECEIPT||(record.kind==='jupiter-exit'&&record.sale?.signature===MAINNET_EXAMPLE_SALE&&record.mint===MAINNET_EXAMPLE_MINT)))||
        !(['csv','pdf','8949-csv','8949-pdf'] as const).every(format=>typeof data.downloads?.[format]==='string'&&data.downloads[format]))
        throw Error('The disposal packet did not match the requested receipts.');
      const {downloads,...report}=data as ExitReport&{downloads:PacketDownloads};
      if(scope&&report.records.some(r=>r.wallet!==scope.wallet||r.sale.at?.slice(0,4)!==String(scope.year))){
        throw Error('Some receipts could not be verified for this wallet and disposal year. Check individual receipts by signature.');
      }
      setPacket({signatures:parsed.signatures,data:report,downloads,coverage:scope});
      setPacketDirty(!!correction);
      if(correction)setPacketError(correction);
    }catch(e){if(!signal.aborted){exampleFocus.current=false;setPacketError(fromErrors(e));}}
    finally{
      if(!signal.aborted){
        setPacketBusy(false);
        if(!search)packetRequest.current=null;
      }
    }
  }

  async function findWalletYear(){
    if(yearBusy||packetBusy)return;
    setShowExample(false);
    const w=yearWallet.trim();
    const y=Number(yearValue.trim());
    setPacket(null);setPacketText('');
    setPacketError('');setYearCoverage(null);
    if(!BASE58_PUBKEY.test(w)){setPacketError('Enter a valid Solana wallet address.');return;}
    if(!Number.isInteger(y)||y<2020||y>2100){setPacketError('Enter a valid calendar year (2020 to 2100).');return;}
    const request=new AbortController(),{signal}=request;
    packetRequest.current=request;
    setYearBusy(true);
    try{
      const r=await fetch('/api/receipts?wallet='+encodeURIComponent(w)+'&year='+y,{cache:'no-store',signal});
      const data=await r.json().catch(()=>null);
      if(signal.aborted)return;
      if(!r.ok)throw Error(apiMessage(data,'Could not scan wallet history.'));
      if(data?.wallet!==w||data.year!==y||!Array.isArray(data.signatures)||!data.signatures.every((value:unknown)=>typeof value==='string'&&sig.test(value))||
        !Number.isSafeInteger(data.scannedSignatures)||data.scannedSignatures<0||!Number.isSafeInteger(data.pagesScanned)||data.pagesScanned<0||
        typeof data.truncated!=='boolean'||!(data.truncatedReason===null||typeof data.truncatedReason==='string')||
        !Array.isArray(data.unresolvedCandidates)||!data.unresolvedCandidates.every((value:unknown)=>
          value!==null&&typeof value==='object'&&'signature' in value&&typeof value.signature==='string'&&sig.test(value.signature)&&
          'reason' in value&&(value.reason==='unavailable'||value.reason==='missing-disposal-time')))
        throw Error('The history scan did not match the requested wallet and year.');
      const scope=data as WalletYearCoverage;
      setYearCoverage(scope);
      if(!scope.signatures.length)return;
      const text=scope.signatures.join('\n');
      setPacketText(text);
      await buildPacket(currency,text,useEstimate,scope,request);
    }catch(e){if(!signal.aborted)setPacketError(fromErrors(e));}
    finally{if(!signal.aborted){setYearBusy(false);packetRequest.current=null;}}
  }

  function invalidateWalletYear(){
    packetRequest.current?.abort();
    packetRequest.current=null;
    exampleFocus.current=false;
    setShowExample(false);
    if(coverage)setPacketText('');
    setYearCoverage(null);setPacket(null);setPacketError('');
    setYearBusy(false);setPacketBusy(false);
  }

  function downloadPacket(format:DownloadFormat){
    if(!packet||!packetFresh)return;
    setPacketError('');
    try{
      const ext=format.endsWith('csv')?'csv':format.endsWith('pdf')?'pdf':'json';
      const payload=format==='json'?JSON.stringify(packet.data,null,2)+'\n':packet.downloads[format];
      const blob=ext==='pdf'?new Blob([Uint8Array.from(atob(payload),c=>c.charCodeAt(0))],{type:'application/pdf'}):
        new Blob([payload],{type:ext==='json'?'application/json':'text/csv;charset=utf-8'});
      const name=format.startsWith('8949-')?`last-bid-form-8949-worksheet.${ext}`:`last-bid-disposal-records.${ext}`;
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download=name;a.click();
      setTimeout(()=>URL.revokeObjectURL(url),2000);
    }catch(e){setPacketError(fromErrors(e));}
  }

  function changeCurrency(next:Currency){
    setCurrency(next);
    if(packet&&!packetBusy&&!yearBusy)void buildPacket(next);
  }

  useEffect(()=>{
    // A link from a finished sale (?signature=) fills the box and reads it once. Devnet is offered only with ?network=devnet.
    if(started.current)return;
    started.current=true;
    setUserBasis(loadSavedBasis());
    const params=new URLSearchParams(window.location.search),given=params.get('signature')?.trim()??'';
    if(params.get('network')==='devnet'){
      fetch('/api/sell-tx',{cache:'no-store'}).then(async r=>r.ok?await r.json():null)
        .then(data=>{if(data?.clusters?.devnet?.enabled===true)setDevnetEnabled(true);}).catch(()=>{});
    }
    if(given){setSignature(given);void lookup(given,'mainnet-beta');}
  },[]);

  return <>
    <div className="desk-head"><div><p className="micro section-index">RECEIPTS</p><h1 id="report-title" className="page-title">Find a receipt</h1></div></div>
    <section id="report" className="report table-card" aria-labelledby="report-title">
      <div className="table-head"><div><p>Enter the receipt signature for a Solana sale or burn, or a Last Bid program sale signature. No wallet required.</p></div></div>
      <form className="report-form" onSubmit={e=>{e.preventDefault();void lookup();}}>
        <label><span>Transaction signature</span><input autoComplete="off" spellCheck={false} required maxLength={100} disabled={busy} value={signature} onChange={e=>{setShowExample(false);setSignature(e.target.value);setFoundReport(null);setFoundExit(null);setFoundBurn(null);}} placeholder="Paste a receipt or completed sale/burn signature"/></label>
        {devnetEnabled&&<label><span>Network</span><select disabled={busy} value={requested} onChange={e=>{setShowExample(false);setRequested(e.target.value as Cluster);setFoundReport(null);setFoundExit(null);setFoundBurn(null);setError('');}}><option value="mainnet-beta">Mainnet</option><option value="devnet">Devnet</option></select></label>}
        <button className="primary" type="submit" disabled={busy}><Icon name="search" size={17}/>{busy?'Checking…':'Find record'}</button>
        <button className="secondary" type="button" disabled={busy||yearBusy||packetBusy} onClick={()=>{
          setError('');setFoundExit(null);setFoundBurn(null);setFoundReport(null);
          setShowExample(true);exampleFocus.current=true;setYearCoverage(null);setPacketText(MAINNET_EXAMPLE_RECEIPT);
          void buildPacket(currency,MAINNET_EXAMPLE_RECEIPT,useEstimate,null);
        }}>{showExample&&packetBusy?'Loading receipt\u2026':'View a real receipt'}</button>
      </form>
      {error&&<p className="lookup-alert" role="alert">{error}</p>}
      {foundExitProps&&<ReceiptView {...foundExitProps}/>}
      {foundBurn&&<div className="receipt-view" role="status">
        <p className="receipt-state"><Icon name="check" size={18}/> <strong>Burn and close confirmed</strong></p>
        <p className="receipt-token">Token {cut(foundBurn.record.mint)} &middot; burned on {utc(foundBurn.record.burn.at)}</p>
        <dl className="receipt-lines">
          <div><dt>Transaction fee</dt><dd>&minus;{sols(foundBurn.record.burn.feeLamports)}</dd></div>
          <div><dt>Account deposit returned</dt><dd>{sols(foundBurn.record.depositReturnedLamports)}</dd></div>
          <div className="net"><dt>Total wallet change</dt><dd>{signedSols(foundBurn.record.netSolChangeLamports)}</dd></div>
        </dl>
        <a href={explorer('tx',foundBurn.record.signature,'mainnet-beta')} target="_blank" rel="noreferrer">View burn transaction</a>
      </div>}
      {foundReport&&<p className="report-found" role="status">Finalized on {clusterName(foundReport.cluster)}. <a href={explorer('tx',foundReport.signature,foundReport.cluster)} target="_blank" rel="noreferrer">View sale transaction</a></p>}
      {showExample&&packetError&&!example&&<p className="lookup-alert" role="alert">{packetError}</p>}
      {showExample&&packet&&example&&<div className="receipt-view" ref={exampleRegion} tabIndex={-1} role="region" aria-label="Verified mainnet example">
        <p className="micro section-index">Real receipt example</p>
        <p className="receipt-state"><Icon name="check" size={18}/> <strong>{example.fiat.values.proceeds.lamports===null?'Finalized Solana mainnet receipt':'Finalized Solana mainnet sale'}</strong></p>
        <p className="receipt-token"><strong>{example.tokenAmount?example.tokenAmount+' deBridge':'deBridge ('+example.amount+' raw units)'}</strong> · {utc(example.sale.at)}</p>
        <dl className="receipt-lines">
          <div><dt>Sale proceeds</dt><dd>{example.fiat.values.proceeds.lamports===null?'Unknown':sols(example.fiat.values.proceeds.lamports)}</dd></div>
          <div><dt>Transaction fees</dt><dd>{example.fiat.values.fees.lamports===null?'Unknown':sols(example.fiat.values.fees.lamports)}</dd></div>
          <div><dt>Account deposit returned</dt><dd>{example.fiat.values.deposit.lamports===null?'Unknown':sols(example.fiat.values.deposit.lamports)}</dd></div>
          <div className="net"><dt>Total wallet change</dt><dd>{signedSols(example.netSolChangeLamports)}</dd></div>
        </dl>
        <p className="fine">Historical CoinGecko reference currency is {packet.data.currency.toUpperCase()}. {example.fiat.prices.sale?
          <>SOL reference price at the sale was {previewFiat(example.fiat.prices.sale.priceMicros,packet.data.currency)} per SOL, observed {utc(example.fiat.prices.sale.at)}.</>:
          'No eligible SOL reference price was available for the sale.'}</p>
        <p><a href={explorer('tx',example.sale.signature,'mainnet-beta')} target="_blank" rel="noreferrer">Sale transaction</a> · <a href={explorer('tx',example.receipt.signature,'mainnet-beta')} target="_blank" rel="noreferrer">Receipt transaction</a></p>
      </div>}
    </section>

    <details className="tax-records">
      <summary>Tax records and downloads</summary>
      {(foundExit||foundBurn||foundReport)&&<div className="report table-card">
        <div className="table-head"><h3>Receipt downloads</h3></div>
        {network==='mainnet-beta'&&<div className="report-form">
          <label><span>Report currency</span><select disabled={packetBusy||yearBusy} value={currency} onChange={e=>changeCurrency(e.target.value as Currency)}><option value="usd">USD</option><option value="eur">EUR</option><option value="gbp">GBP</option></select></label>
        </div>}
        {foundExitProps&&<ExitRecordView {...foundExitProps}/>}
        {foundBurn&&<BurnReceiptView r={foundBurn.record} evidenceOk={foundBurn.evidenceOk} href={format=>href({cluster:'mainnet-beta',signature:foundBurn.record.signature},format)}/>}
        {foundReport&&<><div className="report-found"><div className="report-actions"><a className="secondary" href={href(foundReport,'csv')} download>Disposal record CSV</a><a className="secondary" href={href(foundReport,'pdf')} download>Disposal PDF</a><a className="secondary" href={href(foundReport,'json')} target="_blank" rel="noreferrer">Evidence package</a></div></div><div className="lookup-preview"><ReportPreview signature={foundReport.signature} cluster={foundReport.cluster} currency={currency}/></div></>}
      </div>}

    <section id="year-end-packet" className="report table-card" aria-labelledby="packet-title">
      <style>{PACKET_LAYOUT_CSS}</style>
      <div className="table-head"><div><p className="micro section-index">YEAR-END PACKET</p><h3 id="packet-title">Find records for a wallet and year</h3><p>Search wallet history for Last Bid sale and burn receipts, or paste up to {MAX_PACKET_SIGNATURES} mainnet receipt signatures manually. Enter your own cost basis per record or opt into CoinGecko wallet estimates where available.</p><p>Your entries are saved in this browser. Only entries for this packet are sent to Last Bid when you calculate it. Downloads use that calculation.</p><p>Verifiable on-chain records with disposal dates when available. Share them with your tax adviser. Not tax advice.</p></div></div>
      <form className="report-form" noValidate onSubmit={e=>{e.preventDefault();void findWalletYear();}}>
        <label><span>Wallet address</span><input autoComplete="off" spellCheck={false} maxLength={60} value={yearWallet} onChange={e=>{setYearWallet(e.target.value);invalidateWalletYear();}} placeholder="Paste a Solana wallet address"/></label>
        <label><span>Year (UTC)</span><input type="number" min={2020} max={2100} value={yearValue} onChange={e=>{setYearValue(e.target.value);invalidateWalletYear();}}/></label>
        <button className="secondary" type="submit" disabled={yearBusy||packetBusy}><Icon name="search" size={17}/>{yearBusy?'Scanning…':'Find records for year'}</button>
      </form>
      {coverage&&<div className="fine">
        <p role="status">Scanned {coverage.scannedSignatures.toLocaleString('en-US')} finalized transactions for {coverage.year} and found {coverage.signatures.length} {coverage.signatures.length===1?'receipt':'receipts'}. {coverage.truncated&&(coverage.truncatedReason||'Some records may be missing.')}</p>
        {coverage.unresolvedCandidates.length>0&&<ul aria-label="Unresolved receipt signatures" style={{overflowWrap:'anywhere'}}>
          {coverage.unresolvedCandidates.map(candidate=><li key={candidate.signature}>
            <a href={explorer('tx',candidate.signature,'mainnet-beta')} target="_blank" rel="noreferrer">{candidate.signature}</a> · {candidate.reason==='missing-disposal-time'?'Disposal time unavailable.':'The receipt could not be read.'}
          </li>)}
        </ul>}
      </div>}
      <form className="report-form" onSubmit={e=>{e.preventDefault();void buildPacket();}}>
        <label><span>Receipt signatures (one per line, max {MAX_PACKET_SIGNATURES})</span><textarea rows={4} spellCheck={false} maxLength={5000} disabled={packetBusy||yearBusy} value={packetText} onChange={e=>{setShowExample(false);setPacketText(e.target.value);setPacket(null);setPacketError('');setYearCoverage(null);}} placeholder={`Paste up to ${MAX_PACKET_SIGNATURES} mainnet receipt signatures,\none per line`}/></label>
        <label><span>Currency</span><select disabled={packetBusy||yearBusy} value={currency} onChange={e=>changeCurrency(e.target.value as Currency)}><option value="usd">USD</option><option value="eur">EUR</option><option value="gbp">GBP</option></select></label>
        <label className="select-row"><input type="checkbox" disabled={packetBusy||yearBusy} checked={useEstimate} onChange={e=>{const next=e.target.checked;setUseEstimate(next);if(packet)void buildPacket(currency,undefined,next);}}/> Use CoinGecko wallet-estimate basis where available (labelled &ldquo;estimate&rdquo;)</label>
        <button className="primary" type="submit" disabled={packetBusy||yearBusy}><Icon name="file" size={17}/>{packetBusy?'Building…':'Build disposal packet'}</button>
      </form>
      {packetError&&(!showExample||example)&&<p className="lookup-alert" role="alert">{packetError}</p>}
      {packet&&<div className="packet-summary" aria-busy={packetBusy}>
        <p role="status"><strong>{example&&'deBridge example \u00b7 '}{packet.data.totals.records} {packet.data.totals.records===1?'disposal record':'disposal records'} · {packet.data.currency.toUpperCase()}</strong></p>
        <p className="fine">{packet.data.statement}</p>
        <div className="exit-record">
          {packetFresh?<dl>
            <div><dt>Total sale proceeds</dt><dd>{packetTotalText(packet.data.totals.proceeds,packet.data.currency)}</dd></div>
            {packet.data.totals.proceedsWithDeposit&&<div><dt>Sale and deposit together (not separable)</dt><dd>{packetTotalText(packet.data.totals.proceedsWithDeposit,packet.data.currency)}</dd></div>}
            <div><dt>Total transaction fees</dt><dd>{packetTotalText(packet.data.totals.fees,packet.data.currency)}</dd></div>
            <div><dt>Total account deposits returned</dt><dd>{packetTotalText(packet.data.totals.deposit,packet.data.currency)}</dd></div>
          </dl>:<p className="fine" role="status">{packetBusy?'Calculating this packet…':'Recalculate to update the packet and enable downloads.'}</p>}
          <div className="report-overflow" tabIndex={0} role="region" aria-label="Included disposal records">
            <table className="lot-table" role="table">
              <thead><tr><th>Kind</th><th>Mint</th><th>Disposed (UTC)</th><th>Proceeds</th><th>Fees</th><th>Deposit</th><th>Cost basis</th><th>Basis source</th><th>Gain / loss before fees</th><th>Your basis</th></tr></thead>
              <tbody role="rowgroup">{packet.data.records.map(rec=>{
                const sigKey=rec.receipt.signature;
                const entry=userBasis[sigKey]??{amount:'',currency:packet.data.currency,acquiredAt:''};
                const isConfirmed=rec.fiat.basis.status==='confirmed';
                const {proceeds,proceedsWithDeposit}=rec.fiat.values;
                return <tr key={sigKey} role="row">
                  <td data-label="Kind" role="cell">{rec.kind==='last-bid-burn'?'Burn/close':proceeds.lamports===null?'Swap receipt':'Sale'}</td>
                  <td data-label="Mint" role="cell">{cut(rec.mint)}</td>
                  <td data-label="Disposed (UTC)" role="cell">{utc(rec.sale.at)}</td>
                  <td data-label="Proceeds" role="cell">{proceeds.lamports===null&&proceedsWithDeposit.lamports!==null?packetAmount(proceedsWithDeposit,packet.data.currency)+' (incl. deposit)':packetAmount(proceeds,packet.data.currency)}</td>
                  <td data-label="Fees" role="cell">{packetAmount(rec.fiat.values.fees,packet.data.currency)}</td>
                  <td data-label="Deposit" role="cell">{packetAmount(rec.fiat.values.deposit,packet.data.currency)}</td>
                  <td data-label="Cost basis" role="cell">{!packetFresh?'—':previewFiat(rec.fiat.basis.valueMicros,packet.data.currency)}</td>
                  <td data-label="Basis source" role="cell">{packetFresh?rec.fiat.basis.status:'—'}</td>
                  <td data-label="Gain / loss before fees" role="cell">{!packetFresh?'—':previewFiat(rec.fiat.gainLossBeforeFeesMicros,packet.data.currency)}</td>
                  <td data-label="Your basis" role="cell">{isConfirmed?<span className="fine">Confirmed basis wins</span>:<div className="basis-inputs">
                    <input aria-label={`Cost basis amount for ${cut(rec.mint)}`} type="text" inputMode="decimal" size={8} maxLength={19} placeholder="0.00" disabled={packetBusy||yearBusy} value={entry.amount} onChange={e=>updateEntry(sigKey,{amount:e.target.value})}/>
                    <select aria-label={`Cost basis currency for ${cut(rec.mint)}`} disabled={packetBusy||yearBusy} value={entry.currency} onChange={e=>updateEntry(sigKey,{currency:e.target.value as Currency})}><option value="usd">USD</option><option value="eur">EUR</option><option value="gbp">GBP</option></select>
                    <input aria-label={`Acquisition date for ${cut(rec.mint)}`} type="date" max={rec.sale.at?.slice(0,10)} disabled={packetBusy||yearBusy} value={entry.acquiredAt} onChange={e=>updateEntry(sigKey,{acquiredAt:e.target.value})}/>
                  </div>}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <div className="row-actions"><button type="button" className="secondary" disabled={packetBusy} onClick={()=>void buildPacket()}>Recalculate with entered basis</button></div>
        </div>
        <p className="fine">Historical CoinGecko reference price at or before the transaction, up to 90 minutes old. {packet.data.attribution} (<a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">coingecko.com/en/api</a>). Worksheet for your tax adviser. Not a filed form. Not tax advice. US-style layout (Form 8949-style columns); rules and layouts in other countries may differ.</p>
        <div className="report-actions">
          <button type="button" className="secondary" disabled={!packetFresh} onClick={()=>downloadPacket('csv')}>Disposal records CSV</button>
          <button type="button" className="secondary" disabled={!packetFresh} onClick={()=>downloadPacket('pdf')}>Disposal records PDF</button>
          <button type="button" className="secondary" disabled={!packetFresh} onClick={()=>downloadPacket('8949-csv')}>Form 8949-style worksheet CSV</button>
          <button type="button" className="secondary" disabled={!packetFresh} onClick={()=>downloadPacket('8949-pdf')}>Form 8949-style worksheet PDF</button>
          <button type="button" className="secondary" disabled={!packetFresh} onClick={()=>downloadPacket('json')}>Disposal records JSON</button>
        </div>
      </div>}
    </section>
    {children}
    </details>
  </>;
}
