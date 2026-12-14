'use client';
import {useEffect,useRef,useState} from 'react';
import {Icon} from './icons';
import {ReportPreview,previewFiat} from './report-preview';
import {clusterName,cut} from './model';
import type {Cluster} from './model';
import {isBurnRecord,isExitRecord} from './journey';
import {BurnReceiptView,ReceiptView,apiMessage,fromErrors,sig,utc} from './common';
import type {BurnRecord,ExitRecord} from './common';

type Currency='usd'|'eur'|'gbp';
type BasisStatus='confirmed'|'entered by you'|'estimate'|'unknown';
type PacketCol={lamports:string|null;valueMicros:string|null;complete:boolean};
type PacketValue={lamports:string|null;valueMicros:string|null;status:'priced'|'price unavailable'|'amount unknown'};
type PacketRecord={kind?:'jupiter-exit'|'last-bid-burn';mint:string;sale:{at:string|null};receipt:{signature:string;at:string|null};fiat:{
  values:{proceeds:PacketValue;proceedsWithDeposit:PacketValue;fees:PacketValue;deposit:PacketValue};
  basis:{status:BasisStatus;valueMicros:string|null;acquiredAt?:string|null};
  gainLossBeforeFeesMicros:string|null;
}};
type PacketSummary={currency:Currency;statement:string;attribution:string;records:PacketRecord[];
  totals:{records:number;proceeds:PacketCol;fees:PacketCol;deposit:PacketCol;proceedsWithDeposit:PacketCol|null}};
type UserBasisEntry={amount:string;currency:Currency;acquiredAt:string};

const USER_BASIS_KEY='last-bid:user-basis:v1';
const BASE58_PUBKEY=/^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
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

function packetAmount(v:PacketValue,currency:Currency){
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
    return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:{};
  }catch{return {};}
}

// Read-only lookup of a finished sale or burn from its signature. No wallet, no signing: it only reads finalized transactions.
export default function ReceiptLookup(){
  const [signature,setSignature]=useState(''),[requested,setRequested]=useState<Cluster>('mainnet-beta'),[devnetEnabled,setDevnetEnabled]=useState(false);
  const [currency,setCurrency]=useState<Currency>('usd');
  const [foundExit,setFoundExit]=useState<{record:ExitRecord;evidenceOk:boolean|null}|null>(null);
  const [foundBurn,setFoundBurn]=useState<{record:BurnRecord;evidenceOk:boolean|null}|null>(null);
  const [foundReport,setFoundReport]=useState<{signature:string;cluster:Cluster}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [packetText,setPacketText]=useState(''),[packetBusy,setPacketBusy]=useState(false),[packetError,setPacketError]=useState('');
  const [packet,setPacket]=useState<{signatures:string[];data:PacketSummary}|null>(null);
  const [yearWallet,setYearWallet]=useState(''),[yearValue,setYearValue]=useState(()=>String(new Date().getUTCFullYear()));
  const [yearBusy,setYearBusy]=useState(false),[yearNote,setYearNote]=useState('');
  const [useEstimate,setUseEstimate]=useState(false);
  const [userBasis,setUserBasis]=useState<Record<string,UserBasisEntry>>({});
  const [downloadBusy,setDownloadBusy]=useState('');
  const started=useRef(false);
  const network=devnetEnabled?requested:'mainnet-beta';
  const href=(r:{cluster:Cluster;signature:string},format:'csv'|'pdf'|'json'|'8949-csv'|'8949-pdf')=>'/api/report?'+new URLSearchParams({cluster:r.cluster,signature:r.signature,format,...(r.cluster==='mainnet-beta'?{currency}:{})});

  function basisPayload(map:Record<string,UserBasisEntry>=userBasis){
    const out:Record<string,{micros:string;currency:Currency;acquiredAt:string|null}>={};
    for(const [k,v] of Object.entries(map)){
      const micros=toMicros(v.amount);
      if(!micros)continue;
      const acquiredAt=/^\d{4}-\d{2}-\d{2}$/.test(v.acquiredAt)?v.acquiredAt:null;
      out[k]={micros,currency:v.currency,acquiredAt};
    }
    return out;
  }

  function updateEntry(sigKey:string,patch:Partial<UserBasisEntry>){
    setUserBasis(prev=>{
      const cur=prev[sigKey]??{amount:'',currency,acquiredAt:''};
      const next={...prev,[sigKey]:{...cur,...patch}};
      try{localStorage.setItem(USER_BASIS_KEY,JSON.stringify(next));}catch{}
      return next;
    });
  }

  async function lookup(raw=signature,on=network){
    if(busy)return;
    const value=raw.trim();
    setError('');setFoundReport(null);setFoundExit(null);setFoundBurn(null);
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

  async function buildPacket(targetCurrency=currency,overrideText?:string,overrideEstimate=useEstimate,overrideBasis=userBasis){
    if(packetBusy)return;
    const parsed=parsePacketSignatures(overrideText??packetText);
    setPacketError('');
    if(!parsed.ok){setPacket(null);setPacketError(parsed.error);return;}
    setPacketBusy(true);
    try{
      const r=await fetch('/api/report',{
        method:'POST',
        headers:{'content-type':'application/json'},
        cache:'no-store',
        body:JSON.stringify({
          cluster:'mainnet-beta',currency:targetCurrency,format:'json',
          signatures:parsed.signatures,useEstimate:overrideEstimate,userBasis:basisPayload(overrideBasis),
        }),
      });
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Error(apiMessage(data,'Could not build the disposal packet.'));
      if(data?.schema!=='last-bid-exit-export/1'||!Array.isArray(data.records))throw Error('Unexpected disposal record format.');
      setPacket({signatures:parsed.signatures,data:data as PacketSummary});
    }catch(e){setPacket(null);setPacketError(fromErrors(e));}
    finally{setPacketBusy(false);}
  }

const REAL_2026_WALLET='Et5qth4PNBHrWLDzwnaC9crTx3uH6vWZeTVR32BEHJ44';

  async function findWalletYear(walletOverride?:string,yearOverride?:string){
    if(yearBusy||packetBusy)return;
    const w=(walletOverride??yearWallet).trim();
    const y=Number((yearOverride??yearValue).trim());
    setPacketError('');setYearNote('');
    if(!BASE58_PUBKEY.test(w)){setPacketError('Enter a valid Solana wallet address.');return;}
    if(!Number.isInteger(y)||y<2020||y>2100){setPacketError('Enter a valid calendar year (2020 to 2100).');return;}
    setYearBusy(true);
    try{
      const r=await fetch('/api/receipts?wallet='+encodeURIComponent(w)+'&year='+y,{cache:'no-store'});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Error(apiMessage(data,'Could not scan wallet history.'));
      const sigs=Array.isArray(data?.signatures)?data.signatures as string[]:[];
      const note=`Scanned ${Number(data?.scannedSignatures??0).toLocaleString('en-US')} finalized transactions for ${y}: found ${sigs.length} Last Bid ${sigs.length===1?'record':'records'}.${data?.truncated&&data?.truncatedReason?' '+data.truncatedReason:''}`;
      setYearNote(note);
      if(!sigs.length){setPacket(null);setPacketText('');return;}
      const text=sigs.join('\n');
      setPacketText(text);
      await buildPacket(currency,text);
    }catch(e){setPacketError(fromErrors(e));}
    finally{setYearBusy(false);}
  }

  async function downloadPacket(format:'csv'|'pdf'|'json'|'8949-csv'|'8949-pdf'){
    if(!packet||downloadBusy)return;
    setDownloadBusy(format);
    setPacketError('');
    try{
      const r=await fetch('/api/report',{
        method:'POST',
        headers:{'content-type':'application/json'},
        cache:'no-store',
        body:JSON.stringify({
          cluster:'mainnet-beta',currency:packet.data.currency,format,
          signatures:packet.signatures,useEstimate,userBasis:basisPayload(),
        }),
      });
      if(!r.ok){const d=await r.json().catch(()=>null);throw Error(apiMessage(d,'Could not export the disposal packet.'));}
      const blob=await r.blob();
      const ext=format.endsWith('csv')?'csv':format.endsWith('pdf')?'pdf':'json';
      const name=format.startsWith('8949-')?`last-bid-form-8949-worksheet.${ext}`:`last-bid-disposal-records.${ext}`;
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download=name;a.click();
      setTimeout(()=>URL.revokeObjectURL(url),2000);
    }catch(e){setPacketError(fromErrors(e));}
    finally{setDownloadBusy('');}
  }

  function changeCurrency(next:Currency){
    setCurrency(next);
    if(packet&&!packetBusy)void buildPacket(next);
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
    <section id="report" className="report table-card" aria-labelledby="report-title">
      <div className="table-head"><div><p className="micro section-index">RECEIPT LOOKUP</p><h3 id="report-title">Find a completed sale or burn</h3><p>Enter the receipt signature for a sale or burn on Solana. You can also enter a Last Bid program sale signature. No wallet required.</p></div></div>
      <form className="report-form" onSubmit={e=>{e.preventDefault();void lookup();}}>
        <label><span>Transaction signature</span><input autoComplete="off" spellCheck={false} required maxLength={100} disabled={busy} value={signature} onChange={e=>{setSignature(e.target.value);setFoundReport(null);setFoundExit(null);setFoundBurn(null);}} placeholder="Paste a receipt or completed sale/burn signature"/></label>
        {devnetEnabled&&<label><span>Network</span><select disabled={busy} value={requested} onChange={e=>{setRequested(e.target.value as Cluster);setFoundReport(null);setFoundExit(null);setFoundBurn(null);setError('');}}><option value="mainnet-beta">Mainnet</option><option value="devnet">Devnet</option></select></label>}
        {network==='mainnet-beta'&&<label><span>Report currency</span><select value={currency} onChange={e=>changeCurrency(e.target.value as Currency)}><option value="usd">USD</option><option value="eur">EUR</option><option value="gbp">GBP</option></select></label>}
        <button className="primary" type="submit" disabled={busy}><Icon name="search" size={17}/>{busy?'Checking…':'Find record'}</button>
      </form>
      {error&&<p className="lookup-alert" role="alert">{error}</p>}
      {foundExit&&<ReceiptView r={foundExit.record} evidenceOk={foundExit.evidenceOk} href={format=>href({cluster:'mainnet-beta',signature:foundExit.record.signature},format)}/>}
      {foundBurn&&<BurnReceiptView r={foundBurn.record} evidenceOk={foundBurn.evidenceOk} href={format=>href({cluster:'mainnet-beta',signature:foundBurn.record.signature},format)}/>}
      {foundReport&&<><div className="report-found" role="status"><span>Finalized on {clusterName(foundReport.cluster)}.</span><div className="report-actions"><a className="secondary" href={href(foundReport,'csv')} download>Disposal record CSV</a><a className="secondary" href={href(foundReport,'pdf')} download>Disposal PDF</a><a className="secondary" href={href(foundReport,'json')} target="_blank" rel="noreferrer">Evidence package</a></div></div><div className="lookup-preview"><ReportPreview signature={foundReport.signature} cluster={foundReport.cluster} currency={currency}/></div></>}
    </section>

    <section id="year-end-packet" className="report table-card" aria-labelledby="packet-title">
      <div className="table-head"><div><p className="micro section-index">YEAR-END PACKET</p><h3 id="packet-title">All records for a wallet and year (up to {MAX_PACKET_SIGNATURES})</h3><p>Find all Last Bid sale and burn receipts for a wallet and calendar year, or paste up to {MAX_PACKET_SIGNATURES} mainnet receipt signatures manually. Enter your own cost basis per record (stored only in this browser) or opt into CoinGecko wallet estimates where available. Dated, verifiable on-chain disposal records for your tax adviser. Not tax advice.</p></div></div>
      <form className="report-form" onSubmit={e=>{e.preventDefault();void findWalletYear();}}>
        <label><span>Wallet address</span><input autoComplete="off" spellCheck={false} maxLength={60} disabled={yearBusy||packetBusy} value={yearWallet} onChange={e=>{setYearWallet(e.target.value);setYearNote('');}} placeholder="Paste a Solana wallet address"/></label>
        <label><span>Year (UTC)</span><input type="number" min={2020} max={2100} disabled={yearBusy||packetBusy} value={yearValue} onChange={e=>{setYearValue(e.target.value);setYearNote('');}}/></label>
        <button className="secondary" type="submit" disabled={yearBusy||packetBusy}><Icon name="search" size={17}/>{yearBusy?'Scanning…':'Find all records for year'}</button>
        <button className="secondary" type="button" disabled={yearBusy||packetBusy} onClick={()=>{setYearWallet(REAL_2026_WALLET);setYearValue('2026');void findWalletYear(REAL_2026_WALLET,'2026');}}>Load real 2026 mainnet packet</button>
      </form>
      {yearNote&&<p className="fine" role="status">{yearNote}</p>}
      <form className="report-form" onSubmit={e=>{e.preventDefault();void buildPacket();}}>
        <label><span>Receipt signatures (one per line, max {MAX_PACKET_SIGNATURES})</span><textarea rows={4} spellCheck={false} maxLength={5000} disabled={packetBusy} value={packetText} onChange={e=>{setPacketText(e.target.value);setPacket(null);setPacketError('');}} placeholder={`Paste up to ${MAX_PACKET_SIGNATURES} mainnet receipt signatures,\none per line`}/></label>
        <label><span>Currency</span><select disabled={packetBusy} value={currency} onChange={e=>changeCurrency(e.target.value as Currency)}><option value="usd">USD</option><option value="eur">EUR</option><option value="gbp">GBP</option></select></label>
        <label className="select-row"><input type="checkbox" disabled={packetBusy} checked={useEstimate} onChange={e=>{const next=e.target.checked;setUseEstimate(next);if(packet)void buildPacket(currency,undefined,next);}}/> Use CoinGecko wallet-estimate basis where available (labelled &ldquo;estimate&rdquo;)</label>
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
              <thead><tr><th>Kind</th><th>Mint</th><th>Disposed (UTC)</th><th>Proceeds</th><th>Fees</th><th>Deposit</th><th>Cost basis</th><th>Basis source</th><th>Gain / loss</th><th>Your basis (browser-only)</th></tr></thead>
              <tbody>{packet.data.records.map((rec,i)=>{
                const sigKey=rec.receipt.signature;
                const entry=userBasis[sigKey]??{amount:'',currency:packet.data.currency,acquiredAt:''};
                const isConfirmed=rec.fiat.basis.status==='confirmed';
                return <tr key={sigKey+':'+i}>
                  <td>{rec.kind==='last-bid-burn'?'Burn/close':'Sale'}</td>
                  <td>{cut(rec.mint)}</td>
                  <td>{utc(rec.sale.at??rec.receipt.at)}</td>
                  <td>{rec.fiat.values.proceeds.lamports!==null?packetAmount(rec.fiat.values.proceeds,packet.data.currency):packetAmount(rec.fiat.values.proceedsWithDeposit,packet.data.currency)+' (incl. deposit)'}</td>
                  <td>{packetAmount(rec.fiat.values.fees,packet.data.currency)}</td>
                  <td>{packetAmount(rec.fiat.values.deposit,packet.data.currency)}</td>
                  <td>{rec.fiat.basis.valueMicros!==null?previewFiat(rec.fiat.basis.valueMicros,packet.data.currency):'unknown'}</td>
                  <td>{rec.fiat.basis.status}</td>
                  <td>{rec.fiat.gainLossBeforeFeesMicros!==null?previewFiat(rec.fiat.gainLossBeforeFeesMicros,packet.data.currency):'unknown'}</td>
                  <td>{isConfirmed?<span className="fine">Confirmed basis wins</span>:<div className="basis-inputs">
                    <input aria-label={`Cost basis amount for ${cut(rec.mint)}`} type="text" inputMode="decimal" size={8} placeholder="0.00" value={entry.amount} onChange={e=>updateEntry(sigKey,{amount:e.target.value})}/>
                    <select aria-label={`Cost basis currency for ${cut(rec.mint)}`} value={entry.currency} onChange={e=>updateEntry(sigKey,{currency:e.target.value as Currency})}><option value="usd">USD</option><option value="eur">EUR</option><option value="gbp">GBP</option></select>
                    <input aria-label={`Acquisition date for ${cut(rec.mint)}`} type="date" value={entry.acquiredAt} onChange={e=>updateEntry(sigKey,{acquiredAt:e.target.value})}/>
                  </div>}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <div className="row-actions"><button type="button" className="secondary" disabled={packetBusy} onClick={()=>void buildPacket()}>Recalculate with entered basis</button></div>
        </div>
        <p className="fine">{packet.data.attribution} (<a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">coingecko.com/en/api</a>). Worksheet for your tax adviser. Not a filed form. Not tax advice. US-style layout (Form 8949-style columns); rules and layouts in other countries may differ.</p>
        <div className="report-actions">
          <button type="button" className="secondary" disabled={!!downloadBusy} onClick={()=>void downloadPacket('csv')}>{downloadBusy==='csv'?'Exporting…':'Disposal records CSV'}</button>
          <button type="button" className="secondary" disabled={!!downloadBusy} onClick={()=>void downloadPacket('pdf')}>{downloadBusy==='pdf'?'Exporting…':'Disposal records PDF'}</button>
          <button type="button" className="secondary" disabled={!!downloadBusy} onClick={()=>void downloadPacket('8949-csv')}>{downloadBusy==='8949-csv'?'Exporting…':'Form 8949-style worksheet CSV'}</button>
          <button type="button" className="secondary" disabled={!!downloadBusy} onClick={()=>void downloadPacket('8949-pdf')}>{downloadBusy==='8949-pdf'?'Exporting…':'Form 8949-style worksheet PDF'}</button>
          <button type="button" className="secondary" disabled={!!downloadBusy} onClick={()=>void downloadPacket('json')}>{downloadBusy==='json'?'Exporting…':'Disposal records JSON'}</button>
        </div>
      </div>}
    </section>
  </>;
}
