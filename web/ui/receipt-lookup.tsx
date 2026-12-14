'use client';
import {useEffect,useRef,useState} from 'react';
import {Icon} from './icons';
import {ReportPreview} from './report-preview';
import {clusterName} from './model';
import type {Cluster} from './model';
import {isExitRecord} from './journey';
import {ReceiptView,apiMessage,fromErrors,sig} from './common';
import type {ExitRecord} from './common';

// Read-only lookup of a finished sale from its signature. No wallet, no signing: it only reads finalized transactions.
export default function ReceiptLookup(){
  const [signature,setSignature]=useState(''),[requested,setRequested]=useState<Cluster>('mainnet-beta'),[devnetEnabled,setDevnetEnabled]=useState(false);
  const [currency,setCurrency]=useState<'usd'|'eur'|'gbp'>('usd');
  const [foundExit,setFoundExit]=useState<{record:ExitRecord;evidenceOk:boolean|null}|null>(null);
  const [foundReport,setFoundReport]=useState<{signature:string;cluster:Cluster}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const started=useRef(false);
  const network=devnetEnabled?requested:'mainnet-beta';
  const href=(r:{cluster:Cluster;signature:string},format:'csv'|'pdf'|'json')=>'/api/report?'+new URLSearchParams({cluster:r.cluster,signature:r.signature,format,...(r.cluster==='mainnet-beta'?{currency}:{})});
  async function lookup(raw=signature,on=network){
    if(busy)return;
    const value=raw.trim();
    setError('');setFoundReport(null);setFoundExit(null);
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
      if(data?.signature!==value||data?.cluster!==on||
        !(typeof data.evidenceHash==='string'||(Array.isArray(data.receipts)&&data.receipts.length>1&&data.receipts.every((r:any)=>r?.signature===value&&r.cluster===on&&typeof r.evidenceHash==='string'))))throw Error('The finalized sale could not be verified.');
      setFoundReport({signature:value,cluster:on});
    }catch(e){setError(fromErrors(e));}
    finally{setBusy(false);}
  }
  useEffect(()=>{
    // A link from a finished sale (?signature=) fills the box and reads it once. Devnet is offered only with ?network=devnet.
    if(started.current)return;
    started.current=true;
    const params=new URLSearchParams(window.location.search),given=params.get('signature')?.trim()??'';
    if(params.get('network')==='devnet'){
      fetch('/api/sell-tx',{cache:'no-store'}).then(async r=>r.ok?await r.json():null)
        .then(data=>{if(data?.clusters?.devnet?.enabled===true)setDevnetEnabled(true);}).catch(()=>{});
    }
    if(given){setSignature(given);void lookup(given,'mainnet-beta');}
  },[]);
  return <section id="report" className="report table-card" aria-labelledby="report-title">
    <div className="table-head"><div><p className="micro section-index">RECEIPT LOOKUP</p><h3 id="report-title">Find a completed sale</h3><p>Enter the receipt signature for a sale on Solana. You can also enter a Last Bid program sale signature. No wallet required.</p></div></div>
    <form className="report-form" onSubmit={e=>{e.preventDefault();void lookup();}}>
      <label><span>Transaction signature</span><input autoComplete="off" spellCheck={false} required maxLength={100} disabled={busy} value={signature} onChange={e=>{setSignature(e.target.value);setFoundReport(null);setFoundExit(null);}} placeholder="Paste a receipt or completed sale signature"/></label>
      {devnetEnabled&&<label><span>Network</span><select disabled={busy} value={requested} onChange={e=>{setRequested(e.target.value as Cluster);setFoundReport(null);setFoundExit(null);setError('');}}><option value="mainnet-beta">Mainnet</option><option value="devnet">Devnet</option></select></label>}
      {network==='mainnet-beta'&&<label><span>Report currency</span><select value={currency} onChange={e=>setCurrency(e.target.value as typeof currency)}><option value="usd">USD</option><option value="eur">EUR</option><option value="gbp">GBP</option></select></label>}
      <button className="primary" type="submit" disabled={busy}><Icon name="search" size={17}/>{busy?'Checking…':'Find sale'}</button>
    </form>
    {error&&<p className="lookup-alert" role="alert">{error}</p>}
    {foundExit&&<ReceiptView r={foundExit.record} evidenceOk={foundExit.evidenceOk} href={format=>href({cluster:'mainnet-beta',signature:foundExit.record.signature},format)}/>}
    {foundReport&&<><div className="report-found" role="status"><span>Finalized on {clusterName(foundReport.cluster)}.</span><div className="report-actions"><a className="secondary" href={href(foundReport,'csv')} download>Disposal record CSV</a><a className="secondary" href={href(foundReport,'pdf')} download>Disposal PDF</a><a className="secondary" href={href(foundReport,'json')} target="_blank" rel="noreferrer">Evidence package</a></div></div><div className="lookup-preview"><ReportPreview signature={foundReport.signature} cluster={foundReport.cluster} currency={currency}/></div></>}
  </section>;
}
