'use client';
import {useEffect,useRef,useState} from 'react';
import {Icon} from './icons';
import {ReportPreview,previewFiat} from './report-preview';
import {clusterName,cut} from './model';
import type {Cluster} from './model';
import {isExitRecord} from './journey';
import {ReceiptView,apiMessage,fromErrors,sig,utc} from './common';
import type {ExitRecord} from './common';

type Currency='usd'|'eur'|'gbp';
type PacketCol={lamports:string|null;valueMicros:string|null;complete:boolean};
type PacketValue={lamports:string|null;valueMicros:string|null;status:'priced'|'price unavailable'|'amount unknown'};
type PacketRecord={mint:string;sale:{at:string|null};fiat:{
  values:{proceeds:PacketValue;proceedsWithDeposit:PacketValue;fees:PacketValue;deposit:PacketValue};
  basis:{status:'confirmed'|'unknown';valueMicros:string|null};
}};
type PacketSummary={currency:Currency;statement:string;attribution:string;records:PacketRecord[];
  totals:{records:number;proceeds:PacketCol;fees:PacketCol;deposit:PacketCol;proceedsWithDeposit:PacketCol|null}};

export function parsePacketSignatures(text:string):{ok:true;signatures:string[]}|{ok:false;error:string}{
  const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(!lines.length)return {ok:false,error:'Paste 1 to 5 mainnet receipt signatures, one per line.'};
  if(lines.length>5)return {ok:false,error:'Paste at most 5 receipt signatures per packet.'};
  if(new Set(lines).size!==lines.length)return {ok:false,error:'Remove duplicate receipt signatures.'};
  const bad=lines.find(s=>!sig.test(s));
  if(bad)return {ok:false,error:'Not a valid Solana transaction signature: '+bad.slice(0,16)+'…'};
  return {ok:true,signatures:lines};
}

export function packetReportHref(signatures:string[],currency:Currency,format:'csv'|'pdf'|'json'){
  const params=new URLSearchParams({cluster:'mainnet-beta',currency,format});
  for(const s of signatures)params.append('signature',s);
  return '/api/report?'+params;
}

function packetAmount(v:PacketValue,currency:Currency){
  if(v.status==='amount unknown'||v.lamports===null)return 'Unknown';
  if(v.status==='price unavailable'||v.valueMicros===null)return 'Price unavailable';
  return previewFiat(v.valueMicros,currency);
}

function packetTotalText(c:PacketCol,currency:Currency){
  if(!c.complete||c.valueMicros===null)return 'Price unavailable or amount unknown (total left blank)';
  return previewFiat(c.valueMicros,currency);
}

// Read-only lookup of a finished sale from its signature. No wallet, no signing: it only reads finalized transactions.
export default function ReceiptLookup(){
  const [signature,setSignature]=useState(''),[requested,setRequested]=useState<Cluster>('mainnet-beta'),[devnetEnabled,setDevnetEnabled]=useState(false);
  const [currency,setCurrency]=useState<Currency>('usd');
  const [foundExit,setFoundExit]=useState<{record:ExitRecord;evidenceOk:boolean|null}|null>(null);
  const [foundReport,setFoundReport]=useState<{signature:string;cluster:Cluster}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [packetText,setPacketText]=useState(''),[packetBusy,setPacketBusy]=useState(false),[packetError,setPacketError]=useState('');
  const [packet,setPacket]=useState<{signatures:string[];data:PacketSummary}|null>(null);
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

  async function buildPacket(targetCurrency=currency){
    if(packetBusy)return;
    const parsed=parsePacketSignatures(packetText);
    setPacketError('');
    if(!parsed.ok){setPacket(null);setPacketError(parsed.error);return;}
    setPacketBusy(true);
    try{
      const r=await fetch(packetReportHref(parsed.signatures,targetCurrency,'json'),{cache:'no-store'});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Error(apiMessage(data,'Could not build the disposal packet.'));
      if(data?.schema!=='last-bid-exit-export/1'||!Array.isArray(data.records))throw Error('Unexpected disposal record format.');
      setPacket({signatures:parsed.signatures,data:data as PacketSummary});
    }catch(e){setPacket(null);setPacketError(fromErrors(e));}
    finally{setPacketBusy(false);}
  }

  function changeCurrency(next:Currency){
    setCurrency(next);
    if(packet&&!packetBusy)void buildPacket(next);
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

  return <>
    <section id="report" className="report table-card" aria-labelledby="report-title">
      <div className="table-head"><div><p className="micro section-index">RECEIPT LOOKUP</p><h3 id="report-title">Find a completed sale</h3><p>Enter the receipt signature for a sale on Solana. You can also enter a Last Bid program sale signature. No wallet required.</p></div></div>
      <form className="report-form" onSubmit={e=>{e.preventDefault();void lookup();}}>
        <label><span>Transaction signature</span><input autoComplete="off" spellCheck={false} required maxLength={100} disabled={busy} value={signature} onChange={e=>{setSignature(e.target.value);setFoundReport(null);setFoundExit(null);}} placeholder="Paste a receipt or completed sale signature"/></label>
        {devnetEnabled&&<label><span>Network</span><select disabled={busy} value={requested} onChange={e=>{setRequested(e.target.value as Cluster);setFoundReport(null);setFoundExit(null);setError('');}}><option value="mainnet-beta">Mainnet</option><option value="devnet">Devnet</option></select></label>}
        {network==='mainnet-beta'&&<label><span>Report currency</span><select value={currency} onChange={e=>changeCurrency(e.target.value as Currency)}><option value="usd">USD</option><option value="eur">EUR</option><option value="gbp">GBP</option></select></label>}
        <button className="primary" type="submit" disabled={busy}><Icon name="search" size={17}/>{busy?'Checking…':'Find sale'}</button>
      </form>
      {error&&<p className="lookup-alert" role="alert">{error}</p>}
      {foundExit&&<ReceiptView r={foundExit.record} evidenceOk={foundExit.evidenceOk} href={format=>href({cluster:'mainnet-beta',signature:foundExit.record.signature},format)}/>}
      {foundReport&&<><div className="report-found" role="status"><span>Finalized on {clusterName(foundReport.cluster)}.</span><div className="report-actions"><a className="secondary" href={href(foundReport,'csv')} download>Disposal record CSV</a><a className="secondary" href={href(foundReport,'pdf')} download>Disposal PDF</a><a className="secondary" href={href(foundReport,'json')} target="_blank" rel="noreferrer">Evidence package</a></div></div><div className="lookup-preview"><ReportPreview signature={foundReport.signature} cluster={foundReport.cluster} currency={currency}/></div></>}
    </section>

    <section id="year-end-packet" className="report table-card" aria-labelledby="packet-title">
      <div className="table-head"><div><p className="micro section-index">YEAR-END PACKET</p><h3 id="packet-title">Disposal records (up to 5 receipts)</h3><p>Paste 1 to 5 mainnet receipt signatures from the same wallet, one per line, to download one combined CSV or PDF with totals in your chosen currency. Dated, verifiable on-chain disposal records for your tax adviser. Not tax advice.</p></div></div>
      <form className="report-form" onSubmit={e=>{e.preventDefault();void buildPacket();}}>
        <label><span>Receipt signatures (one per line, max 5)</span><textarea rows={4} spellCheck={false} maxLength={600} disabled={packetBusy} value={packetText} onChange={e=>{setPacketText(e.target.value);setPacket(null);setPacketError('');}} placeholder={'Paste up to 5 mainnet receipt signatures,\none per line'}/></label>
        <label><span>Currency</span><select disabled={packetBusy} value={currency} onChange={e=>changeCurrency(e.target.value as Currency)}><option value="usd">USD</option><option value="eur">EUR</option><option value="gbp">GBP</option></select></label>
        <button className="primary" type="submit" disabled={packetBusy}><Icon name="file" size={17}/>{packetBusy?'Building…':'Build disposal packet'}</button>
      </form>
      {packetError&&<p className="lookup-alert" role="alert">{packetError}</p>}
      {packet&&<div className="packet-summary" role="status">
        <p><strong>{packet.data.totals.records} {packet.data.totals.records===1?'disposal record':'disposal records'} · {packet.data.currency.toUpperCase()}</strong></p>
        <p className="fine">{packet.data.statement}</p>
        <div className="exit-record">
          <dl>
            <div><dt>Total sale proceeds</dt><dd>{packetTotalText(packet.data.totals.proceeds,packet.data.currency)}</dd></div>
            {packet.data.totals.proceedsWithDeposit&&<div><dt>Sale and deposit together (not separable)</dt><dd>{packetTotalText(packet.data.totals.proceedsWithDeposit,packet.data.currency)}</dd></div>}
            <div><dt>Total transaction fees</dt><dd>{packetTotalText(packet.data.totals.fees,packet.data.currency)}</dd></div>
            <div><dt>Total account deposits returned</dt><dd>{packetTotalText(packet.data.totals.deposit,packet.data.currency)}</dd></div>
          </dl>
          <div className="report-overflow" tabIndex={0} role="region" aria-label="Included disposal records">
            <table className="lot-table">
              <thead><tr><th>Mint</th><th>Sale time (UTC)</th><th>Proceeds</th><th>Fees</th><th>Deposit returned</th><th>Cost basis</th></tr></thead>
              <tbody>{packet.data.records.map((rec,i)=><tr key={i}>
                <td>{cut(rec.mint)}</td>
                <td>{utc(rec.sale.at)}</td>
                <td>{rec.fiat.values.proceeds.lamports!==null?packetAmount(rec.fiat.values.proceeds,packet.data.currency):packetAmount(rec.fiat.values.proceedsWithDeposit,packet.data.currency)+' (incl. deposit)'}</td>
                <td>{packetAmount(rec.fiat.values.fees,packet.data.currency)}</td>
                <td>{packetAmount(rec.fiat.values.deposit,packet.data.currency)}</td>
                <td>{rec.fiat.basis.status==='confirmed'&&rec.fiat.basis.valueMicros!==null?previewFiat(rec.fiat.basis.valueMicros,packet.data.currency):'unknown'}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </div>
        <p className="fine">{packet.data.attribution} (<a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">coingecko.com/en/api</a>).</p>
        <div className="report-actions">
          <a className="secondary" href={packetReportHref(packet.signatures,packet.data.currency,'csv')} download="last-bid-disposal-records.csv">Disposal records CSV</a>
          <a className="secondary" href={packetReportHref(packet.signatures,packet.data.currency,'pdf')} download="last-bid-disposal-records.pdf">Disposal records PDF</a>
          <a className="secondary" href={packetReportHref(packet.signatures,packet.data.currency,'json')} target="_blank" rel="noreferrer">Disposal records JSON</a>
        </div>
      </div>}
    </section>
  </>;
}
