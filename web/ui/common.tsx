'use client';
import {useEffect,useState} from 'react';
import type {ReactNode} from 'react';
import {Icon} from './icons';
import {cut,units,sols,explorer} from './model';
import {isWalletCancel,receiptBreakdown,receiptLines,receiptFile,evidenceDeposit} from './journey';
import type {BurnRecordData,ExitRecordData} from './journey';
import {receiptCardModel,renderCard,cardStrings} from './share-card';
import type {CardModel} from './share-card';
// Pieces shared by the check page, the receipt lookup and the recorded cases.
export const fromErrors=(x:unknown)=>x instanceof Error?x.message:'The request could not be completed.';
export function apiMessage(result:unknown,fallback:string) {
  if(typeof result==='object'&&result!==null&&'error' in result&&typeof result.error==='string')return result.error;
  return fallback;
}
export const sig=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
export const signedSols=(x:bigint|string)=>BigInt(x)>0n?'+'+sols(x):sols(x);
export const utc=(at:string|null|undefined)=>at?at.slice(0,16).replace('T',' ')+' UTC':'time unknown';
export const dollars=(x:string|null|undefined)=>{const n=Number(x);return x==null||!Number.isFinite(n)?'unknown':n===0?'$0':n<0.01?'<$0.01':'$'+n.toLocaleString('en-US',{maximumFractionDigits:2});};
export type ExitRecord={kind:'jupiter-exit';signature:string;swapSignature:string;wallet:string;source:string;mint:string;amount:string;evidenceHash:string;evidence:Record<string,unknown>|null;evidenceState:'matched'|'not-found'|'not-archived';closeStatus?:'closed-by-swap';closeDestination?:string;
  swap:ExitRecordData['swap'];close:{feeLamports:string;solChangeLamports:string;at:string|null};netSolChangeLamports:string};
export type BurnRecord=BurnRecordData&{evidence:Record<string,unknown>|null;evidenceState:'matched'|'not-found'|'not-archived'};
export function BurnReceiptView({r,evidenceOk,href}:{r:BurnRecord;evidenceOk:boolean|null;href:(format:'csv'|'pdf'|'json'|'8949-csv'|'8949-pdf')=>string}){
  return <div className="receipt-view" role="region" aria-label="Burn receipt">
    <p className="receipt-state"><Icon name="check" size={18}/> <strong>Burn and close confirmed</strong></p>
    <p className="receipt-token">Token {cut(r.mint)} · burned on {utc(r.burn.at)} · {units(r.amount,0)} raw units from account {cut(r.source)}</p>
    <dl className="receipt-lines">
      <div><dt>Sale proceeds</dt><dd>0 SOL (burned)</dd></div>
      <div><dt>Transaction fee</dt><dd>{'\u2212'+sols(r.burn.feeLamports)}</dd></div>
      <div><dt>Account deposit returned</dt><dd>{sols(r.depositReturnedLamports)}</dd></div>
      <div className="net"><dt>Total wallet change</dt><dd>{signedSols(r.netSolChangeLamports)}</dd></div>
    </dl>
    <p className="hash">Evidence hash in the memo: {r.evidenceHash}. {evidenceOk===true?<>It matches the <a href={'/api/evidence/'+r.evidenceHash} target="_blank" rel="noreferrer">stored pre-burn evidence</a>.</>:evidenceOk===false?'The stored evidence does not match this hash.':r.evidenceState==='not-found'?'No stored copy was found, or storage could not be reached.':'This server does not archive evidence.'}</p>
    <p>Confirmed on Solana. <a href={explorer('tx',r.signature,'mainnet-beta')} target="_blank" rel="noreferrer">View burn transaction <Icon name="external" size={12}/></a></p>
    <div className="report-actions"><a className="secondary" href={href('csv')} download>Disposal CSV</a><a className="secondary" href={href('pdf')} download>Disposal PDF</a><a className="secondary" href={href('8949-csv')} download>Form 8949-style CSV</a><a className="secondary" href={href('8949-pdf')} download>Form 8949-style PDF</a><a className="secondary" href={href('json')} target="_blank" rel="noreferrer">Evidence JSON</a></div>
  </div>;
}
export function VerdictLines({headline,amount,certainty,tone}:{headline:string;amount:string;certainty:string;tone:string}){
  return <div className="verdict-lines"><p className={'fee-answer '+tone}>{headline}</p><p><strong>{amount}</strong></p><p>{certainty}</p></div>;
}
export function ExitRecordView({r,evidenceOk,href}:{r:ExitRecord;evidenceOk:boolean|null;href:(format:'csv'|'pdf'|'json')=>string}){
  const refund=BigInt(r.close.solChangeLamports)+BigInt(r.close.feeLamports),closedBySwap=r.closeStatus==='closed-by-swap';
  return <div className="exit-record">
    <p><strong>Sold and closed on Mainnet, finalized</strong> · {units(r.amount,0)} raw units of <a href={explorer('address',r.mint,'mainnet-beta')} target="_blank" rel="noreferrer">{cut(r.mint)}</a> from account {cut(r.source)}</p>
    {closedBySwap&&<p>Token account closed by the swap.{r.closeDestination&&r.closeDestination!==r.wallet?' The account deposit went to '+cut(r.closeDestination)+'.':''}</p>}
    <dl><div><dt>Sale, {utc(r.swap.at)}: wallet SOL change, fee included</dt><dd>{signedSols(r.swap.solChangeLamports)}</dd></div><div><dt>Sale fee</dt><dd>{sols(r.swap.feeLamports)}</dd></div>
      <div><dt>Receipt, {utc(r.close.at)}: {closedBySwap?'wallet SOL change, fee included':'SOL returned before its fee'}</dt><dd>{signedSols(closedBySwap?r.close.solChangeLamports:refund)}</dd></div><div><dt>Receipt fee</dt><dd>{sols(r.close.feeLamports)}</dd></div>
      <div className="net"><dt>Net change in the wallet across both</dt><dd>{signedSols(r.netSolChangeLamports)}</dd></div></dl>
    <p className="fine">These are the wallet&apos;s observed SOL balance changes in each transaction. {closedBySwap?'The receipt records the sale and its evidence hash. Any deposit returned to this wallet is included in the sale change.':'The returned SOL is mostly the account deposit; anything else that moved in the same transaction is included.'}</p>
    <p className="hash">Evidence hash in the memo: {r.evidenceHash}. {evidenceOk===true?<>It matches the <a href={'/api/evidence/'+r.evidenceHash} target="_blank" rel="noreferrer">stored pre-sale evidence</a>.</>:evidenceOk===false?'The stored evidence does not match this hash.':r.evidenceState==='not-found'?'No stored copy was found, or storage could not be reached. Compare it with the evidence JSON saved before the sale.':'This server does not archive evidence. Compare it with the evidence JSON saved before the sale.'}</p>
    <p><a href={explorer('tx',r.swapSignature,'mainnet-beta')} target="_blank" rel="noreferrer">Sale transaction <Icon name="external" size={12}/></a> · <a href={explorer('tx',r.signature,'mainnet-beta')} target="_blank" rel="noreferrer">Receipt transaction <Icon name="external" size={12}/></a></p>
    <div className="report-actions"><a className="secondary" href={href('csv')} download>Exit record CSV</a><a className="secondary" href={href('pdf')} download>Exit record PDF</a><a className="secondary" href={href('json')} target="_blank" rel="noreferrer">Exit record JSON</a></div>
  </div>;
}
// A share image is drawn in this browser, only when the button is pressed. Nothing is uploaded.
export function ShareImage({label,intro,file,build,signatureOption}:{label:string;intro:ReactNode;file:string;build:(withSignature:boolean)=>CardModel;signatureOption?:string}){
  const [made,setMade]=useState<{url:string;blob:Blob;alt:string}|null>(null),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[withSignature,setWithSignature]=useState(false),[shared,setShared]=useState('');
  useEffect(()=>()=>{if(made)URL.revokeObjectURL(made.url);},[made]);
  async function create(){
    setBusy(true);setErr('');setShared('');
    try{const model=build(withSignature),blob=await renderCard(model);setMade({url:URL.createObjectURL(blob),blob,alt:cardStrings(model).join('. ')});}
    catch(e){setErr(fromErrors(e));}
    finally{setBusy(false);}
  }
  async function share(){
    if(!made)return;
    const f=new File([made.blob],file,{type:'image/png'});
    try{if(navigator.canShare?.({files:[f]})){await navigator.share({files:[f],title:'Last Bid'});setShared('Shared.');}else setShared('This browser cannot share images. Download it instead.');}
    catch(e){setShared(isWalletCancel(e)||(e as Error)?.name==='AbortError'?'Sharing cancelled.':'This browser could not share the image. Download it instead.');}
  }
  return <details className="share-box"><summary>{label}</summary><div className="share-body">{intro}
    {signatureOption&&<label className="select-row"><input type="checkbox" checked={withSignature} onChange={ev=>{setWithSignature(ev.target.checked);setMade(null);}}/> {signatureOption}</label>}
    <div className="row-actions"><button type="button" className="secondary" disabled={busy} onClick={()=>void create()}>{busy?'Drawing…':made?'Draw it again':'Create image'}</button></div>
    {err&&<p role="alert">{err}</p>}
    {made&&<><img className="share-preview" src={made.url} alt={made.alt}/><div className="row-actions"><a className="secondary" href={made.url} download={file}>Download image</a>
      <button type="button" className="secondary" onClick={()=>void share()}>Share…</button></div>{shared&&<p className="fine" role="status">{shared}</p>}</>}
  </div></details>;
}
// What actually happened, read from the finalized transactions. Opens from a signature alone, with no wallet.
export function ReceiptView({r,evidenceOk,href,name}:{r:ExitRecord;evidenceOk:boolean|null;href:(format:'csv'|'pdf'|'json')=>string;name?:string|null}){
  const data=r as unknown as ExitRecordData,b=receiptBreakdown(data,evidenceDeposit(r,evidenceOk)),lines=receiptLines(b);
  function save(){
    const url=URL.createObjectURL(new Blob([JSON.stringify(receiptFile(data,b),null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='last-bid-receipt-'+r.signature.slice(0,8)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  return <div className="receipt-view" role="region" aria-label="Sale receipt">
    <p className="receipt-state"><Icon name="check" size={18}/> <strong>Sale confirmed</strong></p>
    <p className="receipt-token">{name??'Token '+cut(r.mint)} · sold on {utc(r.swap.at)}</p>
    <dl className="receipt-lines">{lines.map(l=><div key={l.label} className={l.kind==='total'?'net':undefined}><dt>{l.label}</dt><dd>{l.value}</dd></div>)}</dl>
    <p className="fine">{b.note} These are the wallet&apos;s observed SOL changes in the two finalized transactions{b.closedBySwap&&b.depositTo==='wallet'&&b.received!==null?', except the split between sale and deposit, which uses the deposit recorded before the sale.':', not an estimate.'}</p>
    <p>Confirmed on Solana. <a href={explorer('tx',r.swapSignature,'mainnet-beta')} target="_blank" rel="noreferrer">View transaction <Icon name="external" size={12}/></a> · <a href={explorer('tx',r.signature,'mainnet-beta')} target="_blank" rel="noreferrer">View receipt transaction <Icon name="external" size={12}/></a></p>
    <div className="row-actions"><button type="button" className="secondary" onClick={save}><Icon name="file" size={16}/> Save receipt</button></div>
    <ShareImage label="Share proof" file="last-bid-receipt.png" signatureOption="Include the transaction signature in the image"
      intro={<p className="fine">The image shows what the sale returned. It has no wallet address, no token account and, unless you tick the box, no signature. Solana transactions are public: anyone with a signature can look up the wallet behind it. Nothing is uploaded, and the image is only made when you press Create image.</p>}
      build={withSignature=>receiptCardModel(b,{at:r.swap.at,signature:withSignature?r.swapSignature:null})}/>
    <details className="verdict-details"><summary>Exact records and exports</summary><ExitRecordView r={r} evidenceOk={evidenceOk} href={href}/></details>
  </div>;
}
