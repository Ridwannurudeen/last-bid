'use client';
import {useEffect,useState} from 'react';
import {clusterName,explorer,isUInt} from './model';
import type {Cluster} from './model';
type Currency='usd'|'eur'|'gbp';
type Lot={amount:string;acquisitionDate:string|null;saleDate:string;holdingPeriod:string|null;costMicros:string|null;grossProceedsMicros:string|null;gainLossBeforeFeesMicros:string|null};
type Preview={mint:string;source:string;evidenceHash:string;lots:Lot[];evidenceStatus:string};
const signed=(value:unknown):value is string=>typeof value==='string'&&/^-?(0|[1-9]\d{0,26})$/.test(value);
const day=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'));

export function validatedPreview(data:any,signature:string,network:Cluster,currency:Currency,source?:string):Preview[]{
  const c=network==='devnet'?'usd':currency;
  if(data?.schema!=='last-bid-export/1'||data.cluster!==network||data.currency!==c||!Array.isArray(data.records)||!data.records.length||data.records.length>4||(source&&data.records.length!==1))throw Error('The report did not match the finalized sale.');
  const seen=new Set<string>();
  return data.records.map((r:any)=>{
    const receipt=r?.receipt;
    if(r?.signature!==signature||r.cluster!==network||receipt?.signature!==signature||receipt.cluster!==network||
      typeof receipt.mint!=='string'||typeof receipt.source!=='string'||(source&&receipt.source!==source)||seen.has(receipt.source)||
      typeof receipt.evidenceHash!=='string'||!/^[a-f0-9]{64}$/.test(receipt.evidenceHash)||
      !Array.isArray(r.rows)||!r.rows.length||r.rows.length>1000||r.rows.some((l:any)=>!isUInt(l?.amount)||!day(l?.saleDate)||
        !(l.acquisitionDate===null||day(l.acquisitionDate))||![null,'short estimate','long estimate'].includes(l.holdingPeriod)||
        ![l.costMicros,l.grossProceedsMicros,l.gainLossBeforeFeesMicros].every(x=>x===null||signed(x))))throw Error('The report did not match the finalized sale.');
    seen.add(receipt.source);
    return {mint:receipt.mint,source:receipt.source,evidenceHash:receipt.evidenceHash,lots:r.rows,evidenceStatus:r.evidenceStatus==='hash and scope verified'?'Evidence hash verified':'Supporting evidence unavailable'};
  });
}

export function previewFiat(value:string|null,currency:Currency){
  if(!signed(value))return 'Unknown';
  const n=BigInt(value),symbol={usd:'$',eur:'€',gbp:'£'}[currency],absolute=n<0n?-n:n;
  if(n!==0n&&absolute<10_000n)return (n<0n?'−':'')+'<'+symbol+'0.01';
  const pennies=(absolute+5000n)/10000n;
  return (n<0n?'−':'')+symbol+(pennies/100n).toLocaleString('en-US')+'.'+String(pennies%100n).padStart(2,'0');
}

export function ReportPreview({signature,source,cluster,currency}:{signature:string;source?:string;cluster:Cluster;currency:Currency}){
  const [shown,setShown]=useState(false),[preview,setPreview]=useState<Preview[]|null>(null),[error,setError]=useState('');
  useEffect(()=>{
    if(!shown)return;
    const c=new AbortController();
    const params=new URLSearchParams({signature,cluster,format:'json',...(source?{source}:{}),...(cluster==='mainnet-beta'?{currency}:{})});
    setPreview(null);setError('');
    fetch('/api/report?'+params,{signal:c.signal,cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error('Report details are not available. The finalized chain receipt remains viewable.');
      return validatedPreview(await r.json(),signature,cluster,currency,source);
    }).then(data=>{if(!c.signal.aborted)setPreview(data);}).catch(e=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:'Could not read the finalized report.');});
    return ()=>c.abort();
  },[signature,source,cluster,currency,shown]);
  return <div className="report-preview">
    <button className="secondary" type="button" aria-expanded={shown} onClick={()=>setShown(x=>!x)}>{shown?'Hide lot details':'Show lot details'}</button>
    {shown&&(error?<p role="status">{error}</p>:!preview?<p role="status">Reading finalized record…</p>:preview.map(preview=><div key={preview.source}>
      <p><strong>{preview.mint.slice(0,8)} / {preview.source.slice(0,8)} · {preview.evidenceStatus}</strong> · {cluster==='devnet'?'Devnet only; no fiat or tax figures.':'Estimates before fees; not a filing document.'}</p>
      <div className="report-overflow" tabIndex={0} role="region" aria-label="Lot breakdown">
        <table className="lot-table"><thead><tr><th>Units (raw)</th><th>Acquired</th><th>Sold</th><th>Holding period</th>{cluster!=='devnet'&&<><th>Gross proceeds</th><th>Recorded cost</th><th>Gain / loss before fees</th></>}</tr></thead>
          <tbody>{preview.lots.slice(0,12).map((l,i)=><tr key={i}><td>{l.amount}</td><td>{l.acquisitionDate??'Unknown'}</td><td>{l.saleDate}</td><td>{l.holdingPeriod??'Unknown'}</td>{cluster!=='devnet'&&<><td>{previewFiat(l.grossProceedsMicros,currency)}</td><td>{previewFiat(l.costMicros,currency)}</td><td>{previewFiat(l.gainLossBeforeFeesMicros,currency)}</td></>}</tr>)}</tbody>
        </table>
      </div>
      {preview.lots.length>12&&<p>First 12 of {preview.lots.length} lots. Download the report for the full record.</p>}
      {cluster!=='devnet'&&<p className="fine">Historical CoinGecko reference price at or before the transaction, up to 90 minutes old. If no eligible price is available, fiat amounts are unknown.</p>}
      <p><a href={explorer('tx',signature,cluster)} target="_blank" rel="noreferrer">View {clusterName(cluster)} sale</a> · <a href={'/api/evidence/'+preview.evidenceHash} target="_blank" rel="noreferrer">Evidence hash</a>{cluster!=='devnet'&&<> · <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko API</a></>}</p>
    </div>))}
  </div>;
}
