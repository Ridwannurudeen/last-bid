'use client';
import {createContext,useContext,useEffect,useId,useMemo,useRef,useState} from 'react';
import {canReclaim,checkDeposits,depositLine,inspectReclaim,reclaimLimit,reclaimSigner,reclaimStatus,recordedDeposits,runReclaim,scanSolRate} from './model';
import type {RegisteredProvider,ReclaimPosition,ReclaimRecord} from './model';
import type {ReclaimBatch,ReclaimSummary} from '../lib/server/reclaim';
import type {ReactNode} from 'react';
import {Icon} from './icons';
import {fromErrors,apiMessage,sig,signedSols,utc,dollars,VerdictLines,ShareImage,ReceiptView,finalizedReceiptBreakdown} from './common';
import type {ExitRecord} from './common';
import {ReportPreview} from './report-preview';
import recordedFile from './recorded-check.json';
import {simulationExtras,examples,statusLabel,cut,units,burnBalance,money,net,sols,receiptCsv,clusterName,explorer,isUInt,resaleAvailableTime,exitAnswer,exitComparison,minimumAdvantage,fineMoney,marginDollars,solRateExpires,simulatedAdvantage,previewGaps,shownVerdict,recoveryRecord,evidenceView,marketNumbers,marketRule,rankBatchCandidates,scanDecision,summarizeScanDecisions,usdText,summarizeChecks,shareText,plural,checkLabel,checkReason,rateDollars,recordedItems,recordedTeaser,cleanName,providerUrl,marketChips,chipText,boughtKind,comparisonCurrent,resultHeadline,minDifferenceChoices,minDifferenceOptions,minDifferenceLamports,coverageLine,readDiscovery,discoveryNote,recordedChips,rowReasons,marketReasonText,boughtText,marketBadge,liveCheckItem,exitRecovery} from './model';
import type {BoughtInfo,CheckItem,Check,Cluster,Discovery,MarketScope,MinDifference,Config,Draft,ExitMarket as Market,RecordedCheck,ExitTerms,Offer,Receipt,ResaleOffer,Row,Scan,SimulationView,Status,Vault,VaultRow} from './model';
import type {BurnIntent,Wallet} from './wallet';
import type {BurnRecordData} from './journey';
import type {burnOrder} from '../lib/server/exit';
import type {VersionedTransaction} from '@solana/web3.js';
import type {WalletBrand} from './wallet-standard';
import {useWallet} from './wallet-provider';
import {snapshot,reviewTarget,verifySource,saleInFlight,finishFirstNote,orderMatches,compareSnapshots,approvalChanges,orderStop,explainSides,surpriseNote,nextExitStep,isWalletCancel,cancelMessage,isExitRecord,EXIT_KEY,largeSale,largeSaleWarning,connectWalletMessage,saleSteps,withWalletTimeout,isWalletTimeout,timeoutMessage,finishState,withDeadline,WALLET_SIGN_MS} from './journey';
import type {Change,ReviewTarget,ExitRecordData} from './journey';
import {checkCardModel} from './share-card';
import {matchesSale,readNativeSale,updateSale,type PendingSale} from './sale-recovery';
type Mode='example'|'address'|'mainnet'|'devnet';
type Review={kind:'sale';rows:Row[];draft:Draft;expiresAt:number;previous?:{offers:Offer[];changes:string[]};retry?:string;offered:Offer[];included:Row[];remaining:Row[]}|{kind:'resale';row:VaultRow;draft:ResaleOffer};
type ExitEvidence=Record<string,unknown>&ExitTerms&{wallet:string;quote:{at:string;messageHash:string;charges:{kind:string;lamports:string|null;payer:string|null}[]};accountDepositLamports:string};
type ExitOrder={evidence:ExitEvidence;evidenceHash:string;market:Market|null;simulation?:Simulation;archived:boolean;transaction:string;outLamports:string;networkFeeLamports:string;accountDepositLamports:string};
type Exit={row:Row;order:ExitOrder;swapSignature?:string;receiptSignature?:string;receiptBlockhash?:string;receiptConfirmed?:boolean;closeStatus?:'closed-by-swap';saleConfirmed?:boolean;changes?:{changes:Change[];material:boolean};orderAt?:number;retry?:boolean};
type BurnOrder=Awaited<ReturnType<typeof burnOrder>>;
type BurnReview={row:Row;wallet:string;order:BurnOrder;previous?:BurnOrder;retry?:string;sendError?:string};
type BurnState={kind:'pending';intent:BurnIntent&{expectedNet:string};status:string}|{kind:'verified';record:BurnRecordData}|{kind:'failed';error:string};
type Simulation=SimulationView&{unitsConsumed?:number|null;logs?:string[];at:string};
type MarketRead={source:string;data?:Parameters<typeof evidenceView>[0];error?:string};
type PreviewData={terms:ExitEvidence;market:Market;simulation:Simulation};
type Preview={row:Row;wallet:string;data?:PreviewData;error?:string;refused?:boolean;noRoute?:boolean;rateLimited?:boolean;timedOut?:boolean};
type ScanBatch={sources:string[];total:number;stopped:boolean;completedAt?:string;scope:MarketScope};
const MAX_SCAN_CHECKS=8;
const recordedCheck=recordedFile as unknown as RecordedCheck;
const recordedChipList=recordedChips(recordedCheck),teaser=recordedTeaser(recordedCheck);
type Pending=PendingSale|{kind:'resale';signature:string;cluster:Cluster;lastValidBlockHeight:number};

// An exit in flight is saved in this browser before each send, so a reload can finish the receipt.
function savedExit():(Exit&{wallet:string})|null{
  const raw=localStorage.getItem(EXIT_KEY);
  if(!raw)return null;
  let x;
  try{x=JSON.parse(raw);}catch{return null;}
  if(typeof x?.wallet!=='string'||!sig.test(x.swapSignature)||typeof x.row?.address!=='string'||typeof x.order?.evidenceHash!=='string')return null;
  return x;
}
const modeCluster=(mode:Mode):Cluster|null=>mode==='mainnet'?'mainnet-beta':mode==='devnet'?'devnet':null;

function tokenName(row:Row,market?:Market|null){
  return cleanName(market?.name)??cleanName(market&&'symbol' in market?market.symbol:null)??cleanName(row.label)??cleanName(row.symbol);
}
function TokenLabel({row,market}:{row:Row;market?:Market|null}){
  const name=tokenName(row,market);
  return <><strong>{name??cut(row.mint)}</strong>{name&&<> <small>{cut(row.mint)}</small></>}</>;
}

const statusOrder:Status[]=['eligible','sellable','market_signal','no_purchase_record','blocked','unknown'];
const groupFor=(s:Status)=>s==='eligible'?0:s==='sellable'?1:2;
const colors=['peach','yellow','sage','gray','blue'];
function note(check:Check|undefined,fallback:string){return check?.reason||fallback;}
function isAllowedLink(s:string){
  try{const u=new URL(s);return ['https://pro-api.coingecko.com','https://api.geckoterminal.com','https://api.jup.ag'].includes(u.origin)&&!u.username&&!u.password&&!u.hash&&
    [...u.searchParams.keys()].every(k=>!/key|secret|auth|token(?!_address)/i.test(k));}catch{return false;}
}
const providerName=(s:string)=>{const u=new URL(s);return u.hostname==='api.jup.ag'?'Jupiter':u.hostname==='api.geckoterminal.com'?'GeckoTerminal':'CoinGecko';};
function MarketView({market,verdict,outLamports}:{market:Market;verdict:string;outLamports:string}){
  const name=market.source==='coingecko'?'CoinGecko':'GeckoTerminal';
  if(!market.available)return <p>{name} market data was unavailable for this token ({market.reason}). The bid above does not depend on it.</p>;
  const reserve=market.reserveUsd==null||!Number.isFinite(Number(market.reserveUsd))?null:Number(market.reserveUsd);
  const screen=marketRule(market);
  const {mark,bidText,percent:pct}=marketNumbers(market,outLamports);
  return <p><strong>Market view.</strong> {name} {!market.priceUsd?'has no reported price for this token':mark===null?'has a token price, and the total value for this balance is unavailable':mark===0n?'marks this balance below $0.000001':'marks this balance at '+fineMoney(market.markMicros)}, with {reserve===null?'unreported':dollars(market.reserveUsd)} reserves summed across its indexed pools and {dollars(market.volume24hUsd)} traded in 24 hours ({utc(market.at)}). Jupiter&apos;s quoted bid is {sols(outLamports)} ({bidText}){pct?', '+pct+' of that mark':''}.{' '}
    {screen==='worthless'?(verdict==='sell'?'The illustrative market rule treats this balance as unwanted: no reported price, or under $500 in reserves. Selling was estimated to return more.':'The illustrative market rule treats this balance as unwanted: no reported price, or under $500 in reserves.'):screen==='unknown'?'Reserves were not reported, so the market rule cannot be applied here.':'The balance has a market price and at least $500 in indexed reserves.'}{' '}
    Token data by <a href={market.source==='coingecko'?'https://www.coingecko.com/en/api':'https://www.geckoterminal.com/'} target="_blank" rel="noreferrer">{market.source==='coingecko'?'CoinGecko API':'GeckoTerminal'}</a>. SOL price by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>. Shown only, not stored in the evidence.</p>;
}
// Real milestones only. Each balance finishes its market read, buyer quote and comparison before it counts as done.
function Progress({stage,done,total}:{stage:'scan'|'batch'|'finished';done:number;total:number}){
  const state=(own:'scan'|'batch')=>stage==='finished'||(own==='scan'&&stage==='batch')?'done':stage===own?'active':'waiting';
  const mark=(s:string)=>s==='done'?' ✓':s==='active'?' …':'';
  return <div className="progress" role="status"><ol className="milestones">
    <li data-state={state('scan')}>Reading token accounts{mark(state('scan'))}</li>
    <li data-state={state('batch')}>Checking market prices and buyers{mark(state('batch'))}{stage==='batch'&&total>0?' ('+done+' of '+total+' balances done)':''}</li>
    <li data-state={state('batch')}>Comparing the sale with burning{mark(state('batch'))}</li>
  </ol><p>Nothing will be signed.</p></div>;
}

// Deposit data is keyed by the exact token account, not by its mint or position in a list.
const DepositContext=createContext<ReadonlyMap<string,ReclaimPosition>>(new Map());
const measured={depositLamports:'9549340830',surplusLamports:'4685379555',accounts:6342,accountsWithSurplus:6280};
const measuredPositions=recordedDeposits(recordedCheck);
function KeepLine({source}:{source:string}){
  const deposit=useContext(DepositContext).get(source);
  return <p className="fine"><strong>Keep it and reclaim the surplus:</strong> {deposit?
    sols(deposit.surplusLamports)+' before fees. Burn and close returns the full '+sols(deposit.depositLamports)+' deposit before fees.':
    'Surplus unavailable for this account.'}</p>;
}

type TimedSigner={signTransaction?:(tx:VersionedTransaction)=>Promise<VersionedTransaction>;signAllTransactions?:(txs:VersionedTransaction[])=>Promise<VersionedTransaction[]>};
// Reclaim approvals get the same deadline as every other wallet call.
function timedSigner(raw:TimedSigner):TimedSigner{
  return {
    signTransaction:raw.signTransaction&&(tx=>withWalletTimeout(()=>raw.signTransaction!(tx),WALLET_SIGN_MS)),
    signAllTransactions:raw.signAllTransactions&&(txs=>withWalletTimeout(()=>raw.signAllTransactions!(txs),WALLET_SIGN_MS)),
  };
}
const refreshFailure='Couldn’t refresh this transaction. Nothing was sent.';
const tooManyChecks='Too many checks just now. Wait a few seconds and try again. Nothing was sent.';
function refreshError(e:unknown){
  const reason=fromErrors(e);
  return reason===tooManyChecks||/^429\b/.test(reason)?tooManyChecks:refreshFailure+' '+reason;
}
async function readDeposits(owner:string,signal:AbortSignal){
  const r=await fetch('/api/reclaim?wallet='+encodeURIComponent(owner),{cache:'no-store',signal});
  if(!r.ok)throw Error(r.status===429?tooManyChecks:apiMessage(await r.json().catch(()=>null),'Could not verify account deposits.'));
  return checkDeposits(await r.json());
}
async function requestReclaim(owner:string,cursor:number){
  const r=await fetch('/api/reclaim',{method:'POST',headers:{'content-type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(30000),
    body:JSON.stringify({wallet:owner,cursor,maxTransactions:reclaimLimit})});
  const next=await r.json().catch(()=>null);
  if(!r.ok)throw Error(r.status===429?tooManyChecks:apiMessage(next,'Could not simulate this batch. Check holdings again.'));
  return next as ReclaimBatch;
}
function ReclaimPanel({owner,summary,canAct,provider,registered,brand,isCurrent,disabled,lock,setBusy,refresh,openReview,onOpened}:{
  owner:string;brand:string;summary:ReclaimSummary|null;canAct:boolean;provider:Wallet|null;registered?:RegisteredProvider;isCurrent:()=>boolean;
  disabled:boolean;lock:{current:boolean};setBusy:(busy:boolean)=>void;refresh:()=>void;openReview?:boolean;onOpened?:()=>void;
}){
  const [reviewed,setReviewed]=useState<{batch:ReclaimBatch;deposits:ReclaimSummary;previous?:ReclaimBatch}|null>(null),[cursor,setCursor]=useState<number|null>(0);
  const batch=reviewed?.batch,previous=reviewed?.previous;
  const panel=useRef<HTMLDivElement>(null);
  const [checking,setChecking]=useState(false);
  const [records,setRecords]=useState<ReclaimRecord[]>([]),[message,setMessage]=useState(''),[waiting,setWaiting]=useState(false);
  const [ready,setReady]=useState(false),[cooldown,setCooldown]=useState(false);
  const used=useRef(new Set<string>()),timer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const key='last-bid:pending-reclaim:'+owner;
  const pending=records.find(x=>x.state==='pending'),resolved=records.filter(x=>x.state!=='pending');
  const total=resolved.every(x=>x.net!==null)?resolved.reduce((sum,x)=>sum+BigInt(x.net!),0n):null;
  useEffect(()=>{
    if(!canAct)return;
    try{
      const signature=localStorage.getItem(key);
      if(signature&&!sig.test(signature))throw Error();
      if(signature)setRecords([{signature,state:'pending',net:null}]);
      setReady(true);
    }catch{setMessage('Browser storage is unavailable. Cannot safely track a pending reclaim.');}
    return ()=>{if(timer.current)clearTimeout(timer.current);};
  },[canAct,key]);
  useEffect(()=>{if(disabled&&!waiting)setReviewed(null);},[disabled,waiting]);
  useEffect(()=>{
    if(!openReview||!ready||!canAct||disabled||!summary||pending||waiting||lock.current||!isCurrent())return;
    onOpened?.();
    panel.current?.scrollIntoView({block:'center'});
    void act('review');
  },[openReview,ready,canAct,disabled,summary,pending,waiting]);
  function remember(r:ReclaimRecord,accounts:string[]){
    if(r.state==='pending'){
      if(localStorage.getItem(key))throw Error('A reclaim is already pending. Check its signature before continuing.');
      localStorage.setItem(key,r.signature); // Public signature only; no signed bytes stored.
    }else if(localStorage.getItem(key)===r.signature)localStorage.removeItem(key);
    if(r.state==='confirmed')accounts.forEach(a=>used.current.add(a));
    setRecords(old=>[...old.filter(x=>x.signature!==r.signature),r]);
  }
  async function act(step:'review'|'approve'|'status'){
    if(!canAct||!provider||!isCurrent()||disabled||!ready||lock.current||waiting)return;
    lock.current=true;setBusy(true);setWaiting(true);setMessage('');
    let attempted=false,signing=false;
    setChecking(step==='approve');
    try{
      if(step==='status'&&pending){
        const {connectChain}=await import('./wallet');
        const state=await reclaimStatus(connectChain('mainnet-beta'),pending.signature);
        if(state==='pending'){setMessage('Not confirmed yet. Check Explorer before taking any further action.');return;}
        remember({...pending,state},[]);setCursor(null);refresh();return;
      }
      if(!summary||cursor===null||cooldown||pending||localStorage.getItem(key))throw Error('Check holdings and any pending signature first.');
      if(step==='review'){
        const next=await requestReclaim(owner,cursor);
        await inspectReclaim(next,summary,owner,cursor,used.current);
        if(!isCurrent())return;
        if(!next.transactions.length){
          setMessage('No positive simulated return for this batch. Excluded accounts: '+next.excludedAccounts+'. Nothing sent.');
          setCursor(next.nextCursor);return;
        }
        setReviewed({batch:next,deposits:summary});return;
      }
      if(step!=='approve'||!reviewed)return;
      const {connectChain}=await import('./wallet');
      const result=await runReclaim({batch:reviewed.batch,deposits:reviewed.deposits,owner,cursor,completed:used.current,signer:timedSigner(reclaimSigner(provider,registered,owner)),
        refresh:async()=>{
          const batch=await requestReclaim(owner,cursor);
          const accounts=(b:ReclaimBatch)=>b.transactions.flatMap(t=>t.accounts).sort();
          const deposits=JSON.stringify(accounts(batch))===JSON.stringify(accounts(reviewed.batch))?
            reviewed.deposits:await readDeposits(owner,AbortSignal.timeout(30000));
          return {batch,deposits};
        },
        onSigning:()=>{signing=true;setChecking(false);},
        onFees:batch=>setReviewed({...reviewed,batch}),
        rpc:connectChain('mainnet-beta'),active:isCurrent,record:(entry,accounts)=>{
          remember(entry,accounts);
          if(entry.state==='pending')attempted=true;
        }});
      if(result.changed){
        setReviewed({batch:result.batch,deposits:result.deposits,previous:reviewed.batch});return;
      }
      setCursor(result.batch.nextCursor);
      if(result.batch.nextCursor!==null){
        setCooldown(true);timer.current=setTimeout(()=>setCooldown(false),61000);
      }
    }catch(e){
      if(attempted)setCursor(null);
      setMessage(step==='approve'&&!signing&&!attempted?refreshError(e):isWalletTimeout(e)?timeoutMessage(brand):isWalletCancel(e)?'Approval cancelled. Any earlier confirmations still stand.':fromErrors(e));
    }finally{
      if(signing||attempted)setReviewed(null);
      if(attempted&&isCurrent())refresh();
      setChecking(false);setWaiting(false);lock.current=false;setBusy(false);
    }
  }
  if(!canAct||!provider)return null;
  const pump=batch?.transactions[0]?.kind==='pump';
  const eligible=summary&&(BigInt(summary.surplusLamports)>0n||summary.pumpAccumulator.exists);
  return <div ref={panel} aria-label="Reclaim deposits" role="region">
    {records.length>0&&<div aria-live="polite">
      <ul>{records.map(r=><li key={r.signature}><a href={explorer('tx',r.signature,'mainnet-beta')} target="_blank" rel="noreferrer">{cut(r.signature)}</a>
        {' · '+r.state+(r.net===null?'':' · '+signedSols(r.net))}</li>)}</ul>
      {resolved.length>0&&<p><strong>{total===null?'Confirmed total not verified.':'Net wallet change after fees: '+signedSols(total)+'.'}</strong> Pending transactions are not counted.</p>}
    </div>}
    {pending&&!waiting&&<button type="button" className="secondary" disabled={disabled} onClick={()=>void act('status')}>Recheck pending signature</button>}
    {!batch&&message&&<p role="status">{message}</p>}
    {waiting&&<p role="status">{checking?'Checking the latest amounts…':batch?'Checking wallet approvals and confirmations.':'Checking the batch.'}</p>}
    {!batch&&!pending&&eligible&&cursor!==null&&<div className="row-actions">
      <button type="button" className="secondary" disabled={!ready||disabled||waiting||cooldown} onClick={()=>void act('review')}>{cursor?'Next batch':'Get SOL back and keep my tokens'}</button>
      <span className="fine">{cooldown?'Wait one minute for the relay limit before reviewing more.':'Review first. Nothing is sent without your wallet approval.'}</span>
    </div>}
    {!batch&&!pending&&cursor===null&&<p className="fine">Check holdings again for a fresh review. Nothing will be resent automatically.</p>}
    {batch&&<section className="review-sale" aria-label="Review reclaim">
      <span className="chain-chip live">REAL FUNDS / MAINNET</span>
      <h4>Review this batch</h4>
      {previous&&<><p role="alert">This batch changed. Previously, you would get {sols(previous.expectedChangeLamports)} after {sols(previous.feeLamports)} in fees. Review the new batch below before approving.</p>
        <details><summary>Previous accounts and operations</summary>{previous.transactions.map((t,i)=><div key={i}>
          <p>{t.kind==='pump'?'Close pump.fun accumulator':'Withdraw surplus'} · {sols(t.expectedChangeLamports)} after {sols(t.feeLamports)} fee</p>
          {t.accounts.map(a=><p key={a} className="hash">{a}</p>)}</div>)}</details></>}
      <p><strong>Your tokens stay where they are.</strong> The surplus goes back to {cut(owner)}. No token account closes.</p>
      {pump&&<p className="mainnet-warning"><strong>The first transaction closes your separate pump.fun volume accumulator.</strong> Its refund is included below. This is not a trade or token-account surplus.</p>}
      <dl><div><dt>Token accounts</dt><dd>{batch.transactions.filter(t=>t.kind==='withdraw').reduce((n,t)=>n+t.accounts.length,0)}</dd></div>
        <div><dt>Network fees</dt><dd>{sols(batch.feeLamports)}</dd></div>
        <div className="net"><dt>Expected after fees, simulated</dt><dd>{sols(batch.expectedChangeLamports)}</dd></div></dl>
      {batch.excludedAccounts>0&&<p>{batch.excludedAccounts} excluded after verification or simulation.</p>}
      {batch.transactions.map((t,i)=><details key={i}><summary>{i+1}. {t.kind==='pump'?'Close pump.fun accumulator':plural(t.accounts.length,'token account','token accounts')}{' · '+sols(t.expectedChangeLamports)+' after '+sols(t.feeLamports)+' fee'}</summary>
        {t.accounts.map(a=><p className="hash" key={a}><a href={explorer('address',a,'mainnet-beta')} target="_blank" rel="noreferrer">{a}</a></p>)}</details>)}
      <p className="mainnet-warning"><strong>Real funds.</strong> A finalized transaction cannot be undone. Fees can apply even if a transaction fails. Each transaction settles separately. A failure stops the batch without reversing earlier confirmations.</p>
      <p className="fine">{registered||provider.signAllTransactions?'Your wallet will be asked to sign this batch together.':'Your wallet will be asked to sign one transaction at a time.'} Nothing is sent until you approve.</p>
      {message&&<p role="alert">{message}</p>}
      <div className="row-actions"><button type="button" className="secondary" disabled={waiting} onClick={()=>{setReviewed(null);setMessage('');}}>Cancel</button>
        <button type="button" className="primary" disabled={disabled||waiting} onClick={()=>void act('approve')}>{message.startsWith(refreshFailure)||message===tooManyChecks?'Try again':'Approve in wallet on Mainnet'}</button></div>
    </section>}
  </div>;
}

function ResultRow({item,rate,onReview,paired=false,belowMinimum}:{item:CheckItem;rate:string|null;onReview?:(item:CheckItem)=>void;paired?:boolean;belowMinimum?:string|null}){
  const amount=item.lamports===null?null:item.lamports<0n?-item.lamports:item.lamports;
  const usd=amount===null?'':rateDollars(amount,rate,false);
  const difference=amount===null?'':usd&&usd!=='<$0.01'?usd:sols(amount);
  const conclusion=item.clear?'Selling could earn you '+difference+' more than burning.':
    item.verdict==='burn'&&item.lamports!==null&&item.lamports<0n?'Selling could return '+difference+' less than burning.':
    item.cannotSellMark!==null?'Check again before burning':checkLabel[item.verdict];
  const comparison=item.lamports===null?'':signedSols(item.lamports);
  const reason=paired&&item.clear?'The simulated offer covered the costs of selling.':checkReason(item);
  return <li className="result-row"><div className="result-line"><span className="result-name"><strong>{item.name??cut(item.mint)}</strong>{item.name&&<small>{cut(item.mint)}</small>}</span>
    {belowMinimum&&<span className="result-amount"><small>Below your {belowMinimum} minimum</small></span>}</div>
    <p><strong>{conclusion}</strong></p>
    <p className="fine result-market">{marketBadge(item,rate)}</p>
    <details className="verdict-details"><summary>Why this result?</summary>
      {comparison&&<p className="fine"><strong>Estimated selling advantage</strong> {comparison} vs burning</p>}
      <p className="result-reason">{reason}</p>{item.extras.map(t=><p className="fine" key={t}>{t}</p>)}<KeepLine source={item.key}/>
    </details>
    {onReview&&item.clear&&<>{largeSale(item.bidLamports)&&<p className="large-note" role="note"><strong>Large balance.</strong> {largeSaleWarning}</p>}
    <div className="row-actions"><button type="button" className="secondary" onClick={()=>onReview(item)}>Sell this balance</button><span className="fine">Review the latest offer before signing.</span></div></>}</li>;
}
// One answer screen for the recorded check and for a live batch. Dollars come only from the rate passed in.
// The market questions: each one changes which balances are checked and how the result is explained. Counts overlap.
function MarketChips({chips,scope,onSelect,disabled,note}:{chips:{scope:MarketScope;label:string;count:number}[];scope:MarketScope;onSelect:(scope:MarketScope)=>void;disabled?:boolean;note?:ReactNode}){
  const id=useId();
  return <div className="market-chips" role="group" aria-labelledby={id}><p className="micro" id={id}>What should we check?</p>
    <div className="chip-row">{chips.map(chip=><button key={chip.scope} type="button" className="chip" aria-pressed={scope===chip.scope} data-scope={chip.scope} disabled={disabled} onClick={()=>onSelect(chip.scope)}>{chipText(chip)}</button>)}</div>
    {chips.length>2&&<p className="fine">These questions overlap. A balance can appear under more than one, so the counts are not a total.</p>}{note}</div>;
}
// A personal filter on the estimated difference. It only hides rows from this list; it never changes what can be signed.
function MinDifferenceControl({rate,rateAt,asOf,value,onChange,hiddenCount,paired=false}:{rate:string|null;rateAt:string|null;asOf:number;value:MinDifference;onChange:(v:MinDifference)=>void;hiddenCount:number;paired?:boolean}){
  const options=minDifferenceOptions({solUsdMicros:rate,solUsdAt:rateAt},asOf),dollarsOff=options.some(o=>o.disabled);
  // A chosen dollar threshold whose rate has gone stale is not applied, so "Any" shows as the active choice.
  const effective=options.find(o=>o.id===value&&!o.disabled)?.id??'any',active=effective!=='any';
  const id=useId();
  return <div className="min-difference" role="group" aria-labelledby={id}><p className="micro" id={id}>{paired?'Personal minimum':'Only show differences of at least:'}</p>
    <div className="chip-row">{options.map(o=><button key={o.id} type="button" className="chip" aria-pressed={o.id===effective} data-min={o.id} disabled={o.disabled} title={o.disabled?'Needs a current SOL/USD rate':undefined} onClick={()=>onChange(o.id)}>{o.label}</button>)}</div>
    {dollarsOff&&<p className="fine" role="status">Dollar choices are off because the SOL/USD rate is missing or out of date. SOL amounts are still shown.</p>}
    {active&&!paired&&<p className="fine" role="status">{hiddenCount===0?'No clear result is hidden.':plural(hiddenCount,'clear result is','clear results are')+' hidden.'} This only filters this list. It does not change what you can sell or sign.</p>}</div>;
}
function CheckResult({items,rate,rateAt=null,asOf,scope='all',tag,rateNote,onReview,actions,chips,card}:{items:CheckItem[];rate:string|null;rateAt?:string|null;asOf?:number;scope?:MarketScope;tag:string;rateNote:string;card?:{recorded:boolean;at:string};onReview?:(item:CheckItem)=>void;actions?:ReactNode;chips?:ReactNode}){
  const [minDiff,setMinDiff]=useState<MinDifference>('any'),[uncertainOpen,setUncertainOpen]=useState(false),now=asOf??Date.now();
  const min=minDifferenceLamports(minDiff,{solUsdMicros:rate,solUsdAt:rateAt},now);
  // A chosen minimum opens the uncertain group so those items stay visible. The user can still close it; a new minimum opens it again.
  const minKey=String(min);
  useEffect(()=>{setUncertainOpen(minKey!=='null');},[minKey]);
  const s=summarizeChecks(items,min),all=summarizeChecks(items,null),n=s.clear.length,totalUsd=rateDollars(s.total,rate,false),titleId=useId();
  const minLabel=minDifferenceChoices.find(c=>c.id===minDiff&&min!==null)?.label??null;
  const providers=[...new Set(items.map(i=>i.provider))].sort();
  const paired=card?.recorded&&scope==='small';
  const counts=[s.checked+' checked',s.uncertain.length+' uncertain',s.notAhead.length?s.notAhead.length+' where selling wasn\'t ahead':'',s.checkAgain.length?plural(s.checkAgain.length,'balance','balances')+' to check again':'',s.belowThreshold.length?plural(s.belowThreshold.length,'clear result','clear results')+' under the minimum':'','Nothing sold'].filter(Boolean).join(' · ');
  const more=(list:CheckItem[],one:string,many:string,control?:{open:boolean;set:(open:boolean)=>void})=>list.length>0&&<details className="result-more" {...(control?{open:control.open,onToggle:(e:{currentTarget:HTMLDetailsElement})=>control.set(e.currentTarget.open)}:{})}><summary><span>{plural(list.length,one,many)}</span><span className="show-label"><span className="when-closed">Show</span><span className="when-open">Hide</span></span></summary>
    <ul className="result-list">{list.map(item=><ResultRow key={item.key} item={item} rate={rate}/>)}</ul></details>;
  return <section className="result table-card" aria-labelledby={titleId}><p className="micro result-tag">{tag}</p>
    <div className="result-body">
      <h3 id={titleId} tabIndex={-1}>{paired?'Same market signals, different decisions':resultHeadline(scope,s.checked,n,minLabel,s.belowThreshold.length)}</h3>
      {paired&&<div className="result-first"><ul className="result-list">{items.map(item=><ResultRow key={item.key} item={item} rate={rate} paired belowMinimum={s.belowThreshold.includes(item)?minLabel:null}/>)}</ul></div>}
      {s.checkAgain.length>0&&!paired&&<div className="result-first"><h4>Check again before burning</h4><ul className="result-list">{s.checkAgain.map(item=><ResultRow key={item.key} item={item} rate={rate}/>)}</ul></div>}
      {card?.recorded&&<div className="deposit-line"><p><strong>Wallet-wide deposits, measured 14 Dec 2026.</strong> {depositLine(measured,{solUsdMicros:rate,solUsdAt:rateAt},now)}</p>
        <p className="fine">{measured.accountsWithSurplus.toLocaleString('en-US')} of {measured.accounts.toLocaleString('en-US')} accounts held surplus, before network fees. Separate from the earlier bid check. Nothing was withdrawn.</p></div>}
      {n>0&&<><p className="result-lead">Selling {n===1?'it was':'them was'} estimated to return {totalUsd?'about '+totalUsd+' ':''}more than burning.</p><p className="result-sol"><strong>{sols(s.total)}</strong> estimated difference</p></>}
      <p className="result-counts">{counts}</p>
      {!paired&&s.leader&&<div className="result-first"><h4>The one to look at first</h4><ul className="result-list"><ResultRow item={s.leader} rate={rate} onReview={onReview}/></ul>
        {s.shareTenths!==null&&n>1&&<p className="result-share">{shareText(s.shareTenths)} of the estimated total.</p>}</div>}
      {!paired&&s.others.length>0&&<div className="result-also"><h4>Also worth checking</h4><ul className="result-list">{s.others.map(item=><ResultRow key={item.key} item={item} rate={rate} onReview={onReview}/>)}</ul></div>}
      {!paired&&more(s.uncertain,'uncertain result','uncertain results',{open:uncertainOpen,set:setUncertainOpen})}
      {!paired&&more(s.notAhead,'result where selling wasn\'t ahead','results where selling wasn\'t ahead')}
      <details className="verdict-details"><summary>Why this result?</summary>
        {chips}
        <MinDifferenceControl rate={rate} rateAt={rateAt} asOf={now} value={minDiff} onChange={setMinDiff} hiddenCount={s.belowThreshold.length} paired={paired}/>
        <p>The total adds only the clear sells, from exact lamports. Uncertain results and results where selling wasn&apos;t ahead add nothing. Each answer compares one burn-and-close with selling the whole balance at the Jupiter quote, checked by an unsigned simulation. If the swap closes the account, we compare its simulated wallet change with the deposit you would get by burning. The price can move before a real sale.</p>
        <p>{rateNote} Dollar figures are rounded to the cent, so the rows can add up to a cent or two away from the total, which is calculated from the exact amounts.</p></details>
      {card&&<ShareImage label="Make a result card" file="last-bid-result.png"
        intro={<p className="fine">The card shows the counts and the estimated difference only{card.recorded?', and says it is a recorded example':''}. It has no wallet address, no signature and no list of token accounts, and it says no sale was made. Nothing is uploaded. The image is only made when you press Create image.</p>}
        build={()=>checkCardModel({unpriced:all.unpriced,clear:all.clear.length,uncertain:all.uncertain.length,totalText:rateDollars(all.total,rate,false)||sols(all.total),recorded:card.recorded,at:card.at})}/>}
      {actions}
      <p className="fine">Token data by {providers.length?providers.map((p,i)=><span key={p}>{i>0&&' and '}<a href={providerUrl(p)} target="_blank" rel="noreferrer">{p==='GeckoTerminal'?'GeckoTerminal':'CoinGecko API'}</a></span>):<a href={providerUrl('CoinGecko')} target="_blank" rel="noreferrer">CoinGecko API</a>}. SOL price by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>. Bids by Jupiter. Nothing was signed or sent.</p>
    </div></section>;
}
const ratePhrase=(micros:string|null)=>micros?rateDollars(1000000000n,micros,false):'';
function ScanBatchPanel({candidates,loaded,pool,scope,chips,bought,onScope,discovery,discoveryBusy,discoveryError,onDiscover,selected,toggle,scanned,batch,checks,running,disabled,start,stop,onReview}:{candidates:Row[];loaded:number;pool:Row[];scope:MarketScope;chips:{scope:MarketScope;label:string;count:number}[];bought:BoughtInfo;onScope:(scope:MarketScope)=>void;discovery:Discovery|null;discoveryBusy:boolean;discoveryError:string;onDiscover:()=>void;selected:string[];toggle:(address:string,on:boolean)=>void;scanned:Scan;batch:ScanBatch|null;checks:Record<string,Preview>;running:boolean;disabled:boolean;start:()=>void;stop:()=>void;onReview:(item:CheckItem)=>void}){
  // A comparison belongs to the exact account and balance it was made for. If the balance changed, it is dropped.
  const made=batch?.sources.flatMap(source=>checks[source]?[checks[source]]:[])??[];
  const current=(result:Preview)=>{const row=pool.find(r=>r.address===result.row.address);return row!==undefined&&row.amount===result.row.amount&&(!result.data||comparisonCurrent(row,result.data.terms as unknown as {source?:string;mint?:string;amount?:string}));};
  const batchScope=batch?.scope??'all';
  const decided=made.filter(current).map(result=>({result,decision:scanDecision(result.data,result.row,result.noRoute,batchScope,bought)}));
  const dropped=made.length-decided.length;
  const summary=summarizeScanDecisions(decided.map(x=>x.decision),batchScope);
  const fresh=decided.reduce<Market|null>((latest,{result})=>{
    const current=result.data?.market,expiry=solRateExpires(current);
    return current&&expiry!==null&&expiry>(solRateExpires(latest)??0)?current:latest;
  },null);
  const rate=fresh?.solUsdMicros??null;
  const items=decided.map(({result})=>liveCheckItem(result.row,result.data,result.noRoute,Boolean(result.error),batchScope,bought));
  const verdict={sell:'Selling ahead',burn:'Burning ahead',tie:'Estimated tie',depends:'The final price could change the answer',failed:'Sale failed simulation',no_route:'Couldn\'t find a buyer',unknown:'Fees incomplete',unchecked:'Not checked'};
  const count=(n:number,singular:string,plural:string)=>n+' '+(n===1?singular:plural);
  const finished=decided.length>0&&!running,routes=candidates.filter(row=>isUInt(row.quote.outLamports)).length;
  const stamps=decided.flatMap(({result})=>[result.data?.simulation.at,result.data?.terms.quote.at]).filter((t):t is string=>typeof t==='string'&&!Number.isNaN(Date.parse(t))).sort((x,y)=>Date.parse(x)-Date.parse(y));
  const dateTime=batch&&decided.length?utc(stamps.length?stamps[stamps.length-1]:batch.completedAt):'';
  return <><section className="control-panel" aria-labelledby="batch-title"><h3 id="batch-title">Balances worth checking</h3>
    {running&&batch&&<><div className="connect-controls">
      <span role="status">{batch.stopped?'Stopping checks…':'Checking '+Math.min(batch.sources.length+1,batch.total)+' of '+plural(batch.total,'balance','balances')+'…'}</span>
      <button type="button" className="secondary" disabled={batch.stopped} onClick={stop}>Stop</button>
    </div><Progress stage="batch" done={batch.sources.length} total={batch.total}/></>}
    {batch&&!running&&<p role="status">{batch.stopped?'Checks stopped. ':''}{batch.sources.length} of {batch.total} checks attempted</p>}
    {!batch&&!candidates.length&&<p role="status">No balances matched this check.</p>}
    <details className="verdict-details"><summary>Choose balances</summary>
    <p>{count(routes,'loaded balance has','loaded balances have')} a buyer quoted in SOL. Pick a question to choose which balances are checked, and in what order. Each row says why it is there. Untick any you do not want checked. Up to {MAX_SCAN_CHECKS} run, one at a time, without signing.</p>
    <MarketChips chips={chips} scope={scope} onSelect={onScope} disabled={running}
      note={<div className="discover"><button type="button" className="secondary" disabled={disabled||running||discoveryBusy} onClick={onDiscover}>{discoveryBusy?'Looking for past purchases…':discovery?'Look for past purchases again':'Look for tokens you bought before'}</button>
        {discoveryError&&<p className="fine" role="alert">{discoveryError}</p>}{discovery&&<p className="fine" role="status">{discoveryNote(discovery)}</p>}</div>}/>
    {candidates.length>0?<ul className="pick-list">{candidates.map(row=>{const on=selected.includes(row.address),why=rowReasons(row,bought),kind=boughtKind(row,bought);
      return <li key={row.address}><label className="select-row"><input type="checkbox" checked={on} disabled={running||(!on&&selected.length>=MAX_SCAN_CHECKS)} onChange={()=>toggle(row.address,!on)}/> <span><TokenLabel row={row} market={checks[row.address]?.data?.market}/> <small>{isUInt(row.quote.outLamports)?'Bid '+sols(row.quote.outLamports):'No bid in the scan'}</small>
        <small className="why">{(why.filter(r=>r!=='bought').map(r=>marketReasonText[r]).join(' ')+' '+boughtText(kind)).trim()||(isUInt(row.quote.outLamports)?'It has a buyer and a market price in line with the bid.':'')}</small></span></label></li>;})}</ul>:
      <p role="status">{scope==='all'?'None of the loaded balances has a buyer or a market price worth checking.':'None of the loaded balances with a buyer matches this question.'}</p>}
    <div className="connect-controls"><button type="button" className="primary" disabled={disabled||running||discoveryBusy||selected.length===0} onClick={start}>Check {plural(selected.length,'balance','balances')}</button></div>
    </details>
  </section>
  {dropped>0&&<p className="notice" role="status">{plural(dropped,'earlier comparison was','earlier comparisons were')} dropped because the balance changed since it was made. Check it again.</p>}
  {finished&&<><CheckResult card={{recorded:false,at:stamps.length?stamps[stamps.length-1]:batch?.completedAt??new Date().toISOString()}} items={items} rate={rate} rateAt={fresh?.solUsdAt??null} scope={batchScope} tag={'Live check · '+dateTime+' · '+coverageLine(loaded,scanned.tokenAccounts)+' · Nothing sold'}
      rateNote={rate?'Dollar figures use the SOL/USD rate CoinGecko reported for this check ('+ratePhrase(rate)+').':'No fresh CoinGecko SOL/USD rate came back, so only exact SOL amounts are shown.'} onReview={onReview}/>
    <details className="verdict-details batch-details"><summary>Every check, one by one</summary><div className="batch-summary">
      <p>{count(summary.cannotSell,'apparently valuable balance cannot sell now','apparently valuable balances cannot sell now')} (market price of at least $0.10, with no buyer or a failed simulation).</p>
      <p>{count(summary.notChecked,'balance could not be checked','balances could not be checked')}.{summary.marketUnknown>0?' '+count(summary.marketUnknown,'market reading was inconclusive','market readings were inconclusive')+'.':''}</p></div>
      <ul className="gaps">{decided.map(({result,decision})=>{const market=result.data?.market,s=result.data?.simulation;
        const source=market?.source==='coingecko'?'CoinGecko':'GeckoTerminal';
        return <li key={result.row.address}><TokenLabel row={result.row} market={market}/> · {market?source+(market.available?' · '+(market.priceUsd?dollars(market.priceUsd)+' token price':'No reported token price')+' · '+dollars(market.reserveUsd)+' in reserves':' · Market data unavailable'):decision.cannotSellMark?'Estimated market value '+usdText(decision.cannotSellMark):'Market data unavailable'}<br/>
          {verdict[decision.verdict]} · {decision.margin===null?'Margin unavailable':signedSols(decision.margin)+' vs burning'+marginDollars(decision.margin,solRateExpires(market)===null?fresh:market)} · {s?.status==='passed'?'Unsigned simulation passed':s?.status==='failed'?'Unsigned simulation failed':result.noRoute?'No simulation without a buyer':'Simulation unavailable'}{result.error?' · '+result.error:''}<KeepLine source={result.row.address}/></li>;
      })}</ul></details></>}
  </>;
}
// Sell-and-close against burn-and-close and keeping, shared by the signable sale and the wallet-free preview.
function SimulationExtras({s}:{s:Simulation}){
  return <>{simulationExtras(s).map(t=><p key={t}>{t}</p>)}</>;
}
function Comparison({e,holder,sim,rate,source}:{source:string;e:ExitEvidence;holder:string;sim?:Simulation;rate?:Market|null}){
  const c=exitComparison(e),others=e.quote.charges.filter(x=>x.payer!==null&&x.payer!==holder&&x.lamports).reduce((t,x)=>t+BigInt(x.lamports!),0n);
  const simulated=sim?simulatedAdvantage(e,sim):null,shown=shownVerdict(e,sim),floor=minimumAdvantage(e,sim);
  return <>
    <dl><div><dt>Quoted proceeds</dt><dd>{sols(e.quote.outLamports)}</dd></div><div><dt>Minimum after slippage</dt><dd>{e.quote.minOutLamports?sols(e.quote.minOutLamports):'Not stated'}</dd></div>
      <div><dt>Swap fees the holder pays{e.quote.feesComplete?'':' (incomplete)'}, rent estimated</dt><dd>{sols(e.quote.networkFeeLamports)}</dd></div>{others>0n&&<div><dt>Charges paid by someone else</dt><dd>{sols(others)}</dd></div>}<div><dt>{sim?.sourceClosed?'Memo receipt fee':'Receipt fee, close and memo'}</dt><dd>{sols(e.closeFeeLamports)}</dd></div>
      <div><dt>Burn-and-close fee avoided</dt><dd>{sols(e.burnAlternative.feeLamports)}</dd></div><div><dt>Account deposit counted for burning</dt><dd>{sols(e.accountDepositLamports)}</dd></div>
      {sim?.status==='passed'&&sim.solChangeLamports!=null&&<div><dt>Simulated wallet SOL change, swap fees included</dt><dd>{signedSols(sim.solChangeLamports)}</dd></div>}
      {floor!==null&&<div><dt>Selling vs burning at the minimum output</dt><dd>{signedSols(floor)+marginDollars(floor,rate)}</dd></div>}<div className="net"><dt>Selling vs burning at the quote</dt><dd>{c.verdict==='unknown'?'Cannot say':signedSols(c.advantage)+marginDollars(c.advantage,rate)}</dd></div>
      {simulated!==null&&<div className="net"><dt>Selling vs burning, by simulation</dt><dd>{signedSols(simulated)+marginDollars(simulated,rate)}</dd></div>}
      </dl><KeepLine source={source}/>
    <p>{shown==='failed'?'The sale failed simulation, so it would not go through as quoted.':!e.quote.feesComplete?'The quoted comparison includes stated charges and provisionally counts charges with an unknown payer. At the quote, the provisional difference is '+signedSols(c.advantage)+marginDollars(c.advantage,rate)+'.':shown==='unknown'||!sim?'The quoted comparison is provisional while the simulated SOL change is unavailable.':shown!==c.verdict?'The simulated sale answers differently from the quote. The simulation includes the swap charges in the wallet’s SOL change.':''} The burn is one burn-and-close transaction at the base fee. Both leave a transaction on chain. A sale also records what was received. Keeping is not ranked: nothing is sold or burned.</p>
  </>;
}
// Display only: the CoinGecko or GeckoTerminal mark against the Jupiter bid, and the three cost-basis kinds.
function MarketEvidence({read,row,check}:{read:MarketRead;row:Row;check?:{quote:ExitEvidence['quote'];market:Market}}){
  const view=evidenceView(read.data??null,row.address,row.mint,check,row.amount);
  if(read.error||!view)return <p className="evidence-note" role="status">Market comparison unavailable: {read.error??'the response did not match this account and balance. Check the wallet again.'}</p>;
  const {comparison:m,cost}=view;
  return <div className="market-evidence"><p className="micro">Market price and bid</p>
    <dl><div><dt>{m.provider} mark for this balance, {utc(m.marketAt)}</dt><dd>{m.mark}</dd></div>
      <div><dt>{check?'Holder’s Jupiter bid':'Jupiter scan bid'}, {utc(m.bidAt)}</dt><dd>{m.bidLamports?sols(m.bidLamports)+' · '+m.bid:'unavailable'}{m.percent?' · '+m.percent+' of market mark':''}</dd></div>
      <div><dt>SOL rate used for the bid</dt><dd>{m.solRate}</dd></div><div><dt>Time between the two reads</dt><dd>{m.gap}</dd></div>
      <div><dt>This token&apos;s reserves summed across indexed pools</dt><dd>{m.reserves}</dd></div><div><dt>24h volume · last trade</dt><dd>{m.volume} · {m.lastTrade}</dd></div>
      <div className="net"><dt>Agreement</dt><dd>{m.agreement}</dd></div></dl>
    <p className="micro">Cost basis, three separate kinds</p>
    <dl>{cost.map(c=><div key={c.kind}><dt>{c.kind}<br/><small>{c.detail}{c.signature&&sig.test(c.signature)?<> · <a href={explorer('tx',c.signature,'mainnet-beta')} target="_blank" rel="noreferrer">transaction</a></>:null}</small></dt><dd>{c.cost}</dd></div>)}</dl>
    <p className="fine">Token data by <a href={m.providerUrl} target="_blank" rel="noreferrer">{m.provider==='CoinGecko'?'CoinGecko API':'GeckoTerminal'}</a>. SOL rate and price history by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>. Bid by Jupiter. Shown only: not saved, stored or exported.</p></div>;
}
// Explanation screen: burn and sell side by side, the deposit on its own line, and the real market reason behind the result.
function ExplainScreen({e,sim,market,source}:{source:string;e:ExitEvidence;sim?:Simulation;market:Market|null}){
  const s=explainSides(e,sim),notes=surpriseNote(market,e,sim),verdict=shownVerdict(e,sim),rate=market,minus=(x:bigint)=>'\u2212'+sols(x);
  return <div className="explain">
    <div className="sides">
      <div className="side"><h4>If you burn</h4><dl><div><dt>Transaction cost</dt><dd>{minus(s.burn.fees)}</dd></div>
        <div className="net"><dt>Wallet change, before the deposit</dt><dd>{signedSols(s.burn.beforeDeposit)}</dd></div></dl></div>
      <div className="side"><h4>If you sell</h4><dl><div><dt>Sale proceeds</dt><dd>{sols(s.sell.proceeds)}</dd></div><div><dt>Transaction costs</dt><dd>{minus(s.sell.fees)}</dd></div>
        <div className="net"><dt>Wallet change, before the deposit</dt><dd>{signedSols(s.sell.beforeDeposit)}</dd></div></dl><p className="fine">Figures at the Jupiter quote.{s.fromSimulation?' The estimated difference below comes from the simulation, so it can differ a little.':''}</p></div>
    </div>
    <div className="deposit-line"><p><strong>{sim?.status==='passed'&&!sim.sourceClosed?'Account deposit, back either way':'Account deposit'}</strong> <span>{s.deposit!==null?sols(s.deposit):'not stated'}</span></p>
      <p className="fine">{s.depositNote}</p>
      {(sim?.sourceClosed||sim?.status!=='passed')&&<p>Simulated wallet change from the swap, including fees: {sim?.solChangeLamports!=null?signedSols(sim.solChangeLamports):'unavailable'}.</p>}
      <KeepLine source={source}/></div>
    {s.difference!==null&&<p className="difference"><strong>Estimated difference</strong> <span>{signedSols(s.difference)+marginDollars(s.difference,rate)}{s.fromSimulation?' by simulation':' at the quote'}</span></p>}
    <div className="surprise"><h4>{verdict==='sell'||verdict==='depends'?'Why this surprised us':'What the market showed'}</h4>{notes.map(n=><p key={n}>{n}</p>)}</div>
  </div>;
}
function ChangesNotice({changes,seen,onSeen}:{changes:{changes:Change[];material:boolean}|undefined;seen:boolean;onSeen:()=>void}){
  if(!changes||changes.changes.length===0)return null;
  const list=<ul style={{overflowWrap:'anywhere'}}>{changes.changes.map(c=><li key={c.label}><strong>{c.label}:</strong> {c.before} then, {c.after} now</li>)}</ul>;
  return changes.material?<div className="changes" role="alert"><h4>This sale changed since your check</h4>{list}
    {seen?<p className="fine">You accepted the new figures. They are the ones shown here.</p>:<><p>The figures below are the fresh ones. Read what changed before you go on.</p><button type="button" className="secondary" onClick={onSeen}>I have read what changed</button></>}</div>:
    <details className="changes small"><summary>Small differences since your check</summary>{list}</details>;
}
function ReviewSale({e,sim,row,name,override,gate,busy,retry,onBack,onGo}:{e:ExitEvidence;sim?:Simulation;row:Row;name:string;override:boolean;gate:boolean;busy:boolean;retry:boolean;onBack:()=>void;onGo:()=>void}){
  const fees=BigInt(e.quote.networkFeeLamports)+BigInt(e.closeFeeLamports);
  return <div className="review-sale" role="group" aria-label="Review this sale"><h4>Review this sale</h4>
    <dl><div><dt>You give</dt><dd>Full balance of {name} ({units(row.amount,row.decimals)})</dd></div>
      <div><dt>You receive</dt><dd>About {sols(e.quote.outLamports)}</dd></div>
      <div><dt>Minimum return</dt><dd>{e.quote.minOutLamports?sols(e.quote.minOutLamports):'Not stated'}</dd></div>
      <div><dt>Estimated fees</dt><dd>{sols(fees)}{e.quote.feesComplete?'':' (incomplete)'}</dd></div>
      <div><dt>Account deposit</dt><dd>{isUInt(e.accountDepositLamports)?sols(e.accountDepositLamports):'Not stated'}</dd></div>
      {sim?.accountOperations?.map(o=><div key={o.account}><dt>{o.kind}<br/>{cut(o.account)}</dt><dd>{sols(o.lamports)}</dd></div>)}
      {(sim?.sourceClosed||sim?.status!=='passed')&&<div><dt>Simulated wallet change from the swap</dt><dd>{sim?.solChangeLamports!=null?signedSols(sim.solChangeLamports):'Unavailable'}</dd></div>}</dl>
    {(sim?.sourceClosed||sim?.status!=='passed')&&<p>{explainSides(e,sim).depositNote}</p>}
    <p><strong>Two wallet approvals follow.</strong> First you approve a real transaction that sells the tokens. Then a second approval records the receipt on Solana. If you decline the receipt, the sale still stands, and you can approve the receipt later.</p>
    <p className="fine">Quoted {utc(e.quote.at)}. We check the order again before opening your wallet.</p>
    <div className="row-actions"><button type="button" className={override?'secondary':'primary'} disabled={busy||gate} onClick={onGo}>{override?'Sell anyway':retry?'Try again':'Continue to wallet'} <Icon name="arrow" size={17}/></button>
      <button type="button" className="text-button on-light" disabled={busy} onClick={onBack}>Back</button></div>
  </div>;
}
function checkedRows(scan:Scan,mode:string,wallet:string){
  if(!scan||scan.mode!==mode||scan.wallet!==wallet||!Array.isArray(scan.rows)||!Array.isArray(scan.notes)||
    scan.rows.some(row=>!row||typeof row.mint!=='string'||typeof row.address!=='string'||typeof row.amount!=='string'||!statusOrder.includes(row.status)||
      ![row.transfer,row.quote,row.pools,row.trades,row.purchase].every(c=>c&&typeof c.kind==='string')))throw Error('The scan response did not match the requested wallet and network.');
  return scan.rows;
}
function sourceLinks(check:Check){return [...new Set([...(check.sources||[]), ...(check.url?[check.url]:[]),...(check.price?.url?[check.price.url]:[])])].filter(isAllowedLink);}
function Evidence({row,mode,history}:{row:Row;mode:Mode;history?:string[]}) {
  const values=[
    {name:'Jupiter scan quote',caption:row.quote.kind==='no_route'?'No route returned':row.quote.kind==='sellable'||row.quote.kind==='dust'?isUInt(row.quote.outLamports)?sols(row.quote.outLamports)+' quoted · '+money(row.quote.outMicros)+' estimated':money(row.quote.outMicros)+' estimated value':note(row.quote,'Quote not verified'),check:row.quote},
    {name:'Indexed pools',caption:row.pools.kind==='low'?'No indexed pool above the reserve threshold':row.pools.kind==='live'?'Pool above the reserve threshold':note(row.pools,'Pool coverage not verified'),check:row.pools},
    {name:'Recent trades',caption:row.trades.latest?'Latest observed: '+row.trades.latest.slice(0,16).replace('T',' ')+' UTC':row.trades.kind==='stale'?'No indexed trades in reviewed window':note(row.trades,'Trade coverage not verified'),check:row.trades},
    {name:'Purchase record',caption:row.purchase.kind==='purchased'?'Recorded purchase found':row.purchase.kind==='no_purchase'?'No matching record found':note(row.purchase,'Purchase not verified'),check:row.purchase},
  ];
  const txProof=(row.purchase.signatures||[]).filter(s=>sig.test(s)).slice(0,3);
  const indexedHistory=(history||[]).filter(isAllowedLink).filter(s=>new URL(s).pathname.endsWith('/trades')).slice(0,3);
  const transfer=row.transfer.kind==='ok'?'Transfer check passed':note(row.transfer,'Transfer not verified');
  return <div className="evidence-grid">{values.map(({name,caption,check},idx)=><div className="evidence-cell" key={name}><span className="micro">0{idx+1} / {name}</span><strong>{caption}</strong>
    {idx===1&&check.observed?.slice(0,3).map((pool,i)=><span className="reserve-detail" key={pool.address}>Pool {i+1}: {money(pool.reserveMicros)} indexed reserves</span>)}
    {sourceLinks(check).map((u,i)=><a href={u} key={u} target="_blank" rel="noreferrer">{providerName(u)} source {i+1} <Icon name="external" size={12}/></a>)}
    {idx===3&&txProof.map((t,i)=><a key={t} href={explorer('tx',t,'mainnet-beta')} target="_blank" rel="noreferrer">Purchase transaction {i+1} <Icon name="external" size={12}/></a>)}</div>)}
    <p className="evidence-note"><strong>Transfer:</strong> {transfer}</p>
    <p className="evidence-note">Recorded acquisition cost: {money(row.costMicros)}.{row.costSource?.includes('coingecko_trades')?' Source: CoinGecko wallet trades.':''}{row.costSource?.includes('rpc_derived')?' Source: verified Solana swap and historical pricing.':''}
    {row.costSource?.includes('coingecko_trades')&&indexedHistory.map((u,i)=><span key={u}> <a href={u} target="_blank" rel="noreferrer">Wallet trade source {i+1}</a>.</span>)} {mode==='example'?'Synthetic example. No live sources or transactions.':mode==='devnet'?'Allowlisted test fixture. Market and purchase checks are deliberately skipped on devnet.':row.status==='eligible'?'These checks cover the observed providers, not every possible market. A fresh check is required before any sale.':'An unverified or incomplete check cannot authorize a sale.'}</p>
    {(mode==='address'||mode==='mainnet')&&row.evidenceHash&&/^[a-f0-9]{64}$/.test(row.evidenceHash)&&<p className="evidence-note"><a href={'/api/evidence/'+row.evidenceHash} target="_blank" rel="noreferrer">Read the captured evidence JSON <Icon name="external" size={13}/></a></p>}
  </div>;
}

// The visible path through a sale. Each step is a real milestone: nothing is shown done until it is.
function SaleSteps({recovery,approving}:{recovery:Parameters<typeof saleSteps>[0];approving:boolean}){
  return <ol className="sale-steps" aria-label="Sale progress">{saleSteps(recovery,approving).map((x,i)=><li key={x.id} data-state={x.state} aria-current={x.state==='active'?'step':undefined}><span className="step-num">{x.state==='done'?<Icon name="check" size={13}/>:i+1}</span><span>{x.label}</span></li>)}</ol>;
}
function ConnectPrompt({message,children}:{message:string;children?:ReactNode}){
  return <div className="connect-prompt" role="alert"><p><strong>Connect your wallet to continue.</strong> {message}</p>{children&&<div className="connect-controls">{children}</div>}</div>;
}
export default function Workbench(){
  const [requestedMode,setMode]=useState<Mode>('example'),[address,setAddress]=useState(''),[scan,setScan]=useState<Scan|null>(null);
  const [open,setOpen]=useState<string|null>(null),[filter,setFilter]=useState<'all'|Status>('all');
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const {session,walletProvider,saleLock,connect:connectWallet,disconnect,connecting,dropped,checkId}=useWallet();
  const seenCheck=useRef(checkId);
  const [review,setReview]=useState<Review|null>(null),[receipt,setReceipt]=useState<Receipt[]>([]),[pending,setPending]=useState<Pending|null>(null);
  const [otherNative,setOtherNative]=useState(false);
  const [unreviewed,setUnreviewed]=useState<{wallet:string;cluster:Cluster;rows:Row[]}|null>(null);
  const [burnReview,setBurnReview]=useState<BurnReview|null>(null),[burns,setBurns]=useState<Record<string,BurnState|undefined>>({});
  const [checkingBurn,setCheckingBurn]=useState(false);
  const [burnTick,setBurnTick]=useState(0),[approvingSale,setApprovingSale]=useState(false);
  const [saleConfig,setSaleConfig]=useState<Config|null>(null),[configurationBusy,setConfigurationBusy]=useState(false),[picks,setPicks]=useState<string[]>([]),[resaleDone,setResaleDone]=useState<{signature:string;cluster:Cluster}|null>(null);
  const [reportCurrency,setReportCurrency]=useState<'usd'|'eur'|'gbp'>('usd');
  const [copiedAction,setCopiedAction]=useState<string|null>(null);
  const [vault,setVault]=useState<Vault|null>(null),[vaultError,setVaultError]=useState(''),[vaultBusy,setVaultBusy]=useState(false);
  const [connectPrompt,setConnectPrompt]=useState(''),[largeAck,setLargeAck]=useState(false),[vaultClock,setVaultClock]=useState(0),[exit,setExit]=useState<Exit|null>(null),[unfinished,setUnfinished]=useState<ReturnType<typeof savedExit>>(null),[exitNote,setExitNote]=useState<{kind:'error'|'progress';text:string}|null>(null);
  const [previewBusy,setPreviewBusy]=useState(false),[marketRead,setMarketRead]=useState<MarketRead|null>(null),[marketBusy,setMarketBusy]=useState(false);
  const [holderChecks,setHolderChecks]=useState<Record<string,Preview>>({}),[,setRateClock]=useState(0);
  const orderMarket=exit?.order.market;
  const [scanBatch,setScanBatch]=useState<ScanBatch|null>(null),[batchBusy,setBatchBusy]=useState(false);
  const [scope,setScope]=useState<MarketScope>('all'),[recordedScope,setRecordedScope]=useState<MarketScope>('all');
  const [discovery,setDiscovery]=useState<Discovery|null>(null),[discoveryBusy,setDiscoveryBusy]=useState(false),[discoveryError,setDiscoveryError]=useState('');
  const activePreview=useRef<AbortController|null>(null);
  const [showSynthetic,setShowSynthetic]=useState(false),[showRecorded,setShowRecorded]=useState(false),[batchOn,setBatchOn]=useState<Record<string,boolean>>({}),[reviewFocus,setReviewFocus]=useState<string|null>(null),[reviewOwner,setReviewOwner]=useState(''),[reviewRow,setReviewRow]=useState<Row|null>(null),[reviewNote,setReviewNote]=useState('');
  const [target,setTarget]=useState<ReviewTarget|null>(null),[step,setStep]=useState<'explain'|'review'>('explain'),[changesSeen,setChangesSeen]=useState(false);
  const [sold,setSold]=useState<{signature:string;record?:{record:ExitRecord;evidenceOk:boolean|null};waiting:boolean;error:string}|null>(null);
  const stash=useRef<{scan:Scan|null;holderChecks:Record<string,Preview>;scanBatch:ScanBatch|null;batchOn:Record<string,boolean>;scope:MarketScope;discovery:Discovery|null}|null>(null);
  const resaleClosed=vault?.resalePriceLamports==='0';
  const nextUnlock=vault?.vault.reduce<number|null>((next,row)=>{
    const release=resaleAvailableTime(row.resaleAvailableAt);
    return release!==null&&release>vaultClock&&(next===null||release<next)?release:next;
  },null)??null;
  const activeScan=useRef<AbortController|null>(null),generation=useRef(0),discoveryRun=useRef<AbortController|null>(null);
  // The recorded example makes no requests. A wallet visit or a vault link loads configuration.
  const devnetEnabled=saleConfig?.clusters?.devnet?.enabled===true;
  const mode=requestedMode==='devnet'&&!devnetEnabled?'example':requestedMode;
  const connected=session?.cluster===modeCluster(mode)?session:null;
  const wallet=connected?.address??'',brand=connected?.brand??'';
  const burn=mode==='mainnet'&&wallet?burns[wallet]:undefined;
  const burnPending=burn?.kind==='pending'?burn.intent:null,burnDone=burn?.kind==='verified'?burn.record:null;
  const burnAmount=burnReview&&burnBalance(burnReview.order.amount,burnReview.order.decimals);
  const requestedCluster=modeCluster(requestedMode);
  const depositOwner=scan?.mode==='mainnet-readonly'?scan.wallet:'';
  const [depositRead,setDepositRead]=useState<{owner:string;summary:ReclaimSummary|null}|null>(null);
  const [refreshDeposits,setRefreshDeposits]=useState(0);
  const [reclaimOwner,setReclaimOwner]=useState('');
  const deposits=depositRead?.owner===depositOwner?depositRead.summary:null;
  const positions=useMemo(()=>new Map(deposits?.positions.map(p=>[p.address,p])),[deposits]);
  const depositRate=scanSolRate(scan?.rows??[],[orderMarket,...Object.values(holderChecks).map(check=>check.data?.market)]);
  useEffect(()=>{
    setDepositRead(null);
    if(!depositOwner)return;
    const controller=new AbortController();
    void (async()=>{
      try{
        const summary=await readDeposits(depositOwner,AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]));
        if(!controller.signal.aborted)setDepositRead({owner:depositOwner,summary});
      }catch{if(!controller.signal.aborted)setDepositRead({owner:depositOwner,summary:null});}
    })();
    return ()=>controller.abort();
  },[depositOwner,refreshDeposits]);
  const activeProvider=connected?.provider??null;
  const cluster=modeCluster(mode),config=cluster&&saleConfig?.clusters?.[cluster],maxAssets=Math.max(1,Math.min(4,saleConfig?.maxAssets||1));
  const addressBox=useRef<HTMLInputElement|null>(null), desk=useRef<HTMLElement|null>(null), dialog=useRef<HTMLDialogElement|null>(null),burnDialog=useRef<HTMLDialogElement|null>(null),exampleButton=useRef<HTMLButtonElement|null>(null);

  useEffect(()=>{
    const params=new URLSearchParams(window.location.search);
    if(params.get('view')==='vault'){
      setMode('devnet');
      setConfigurationBusy(true);
    }else if(params.get('resume')==='1'){
      // A sale waiting for its receipt: open the wallet panel so the saved sale can be finished.
      setMode(readNativeSale()?.cluster==='devnet'?'devnet':'mainnet');
      setConfigurationBusy(true);
    }else if(params.get('example')==='1')openExample();
  },[]);
  useEffect(()=>{
    if(mode==='devnet'&&new URLSearchParams(window.location.search).get('view')==='vault')
      document.getElementById('vault')?.scrollIntoView();
  },[mode]);
  useEffect(()=>{
    const now=Date.now();
    const expiries=[depositRate,orderMarket,...Object.values(holderChecks).map(check=>check.data?.market)].map(rate=>solRateExpires(rate,now));
    const timers=[...new Set(expiries)].flatMap(at=>at===null?[]:[setTimeout(()=>setRateClock(Date.now()),at-now)]);
    return ()=>timers.forEach(timer=>clearTimeout(timer));
  },[orderMarket,holderChecks,depositRate?.solUsdAt]);
  useEffect(()=>{
    const restore=()=>{
      const record=savedExit(),native=readNativeSale(session);
      setOtherNative(!record&&!native&&!!readNativeSale());
      setUnfinished(record);
      setPending(current=>current?.kind==='resale'?current:native);
      setExit(current=>current?.swapSignature&&!current.receiptConfirmed&&
        (current.swapSignature!==record?.swapSignature||current.receiptSignature!==record.receiptSignature)?null:current);
    };
    restore();
    window.addEventListener('storage',restore);window.addEventListener('last-bid-sale',restore);
    return ()=>{window.removeEventListener('storage',restore);window.removeEventListener('last-bid-sale',restore);};
  },[session]);
  useEffect(()=>{
    if(mode!=='mainnet'||!wallet||exit)return;
    const saved=savedExit();
    if(saved?.wallet!==wallet)return;
    setExit({row:saved.row,order:saved.order,swapSignature:saved.swapSignature,receiptSignature:saved.receiptSignature,receiptBlockhash:saved.receiptBlockhash,closeStatus:saved.closeStatus});
    // A read-only look at whether the saved sale landed. It never signs or sends, and a failed look leaves the neutral wording.
    const swapSignature=saved.swapSignature;
    if(!swapSignature)return;
    void (async()=>{
      try{
        const {connectChain}=await import('./wallet');
        const s=(await connectChain('mainnet-beta').getSignatureStatuses([swapSignature],{searchTransactionHistory:true})).value[0];
        if(s&&!s.err&&(s.confirmationStatus==='confirmed'||s.confirmationStatus==='finalized'))setExit(x=>x&&x.swapSignature===swapSignature?{...x,saleConfirmed:true}:x);
      }catch{/* the wording stays neutral */}
    })();
  },[mode,wallet,exit]);
  function actionPath(row:Row,c:Cluster){
    return '/api/actions/sell?'+new URLSearchParams({cluster:c,mint:row.mint});
  }
  async function copyAction(row:Row,c:Cluster){
    try {
      await navigator.clipboard.writeText('solana-action:'+new URL(actionPath(row,c),location.origin).href);
      setCopiedAction('Action link copied for '+cut(row.mint)+'.');
    } catch {setCopiedAction('Could not copy. Open the Action metadata link to get its address.');}
  }
  useEffect(()=>{
    if(nextUnlock===null)return;
    const timeout=setTimeout(()=>setVaultClock(Date.now()),Math.max(1,Math.min(60_000,nextUnlock-Date.now())));
    return ()=>clearTimeout(timeout);
  },[nextUnlock,vaultClock]);
  useEffect(()=>{
    if(review&&!dialog.current?.open)dialog.current?.showModal();
    else if(!review&&dialog.current?.open)dialog.current.close();
  },[review]);
  useEffect(()=>{
    if(burnReview&&!burnDialog.current?.open)burnDialog.current?.showModal();
    else if(!burnReview&&burnDialog.current?.open)burnDialog.current.close();
  },[burnReview]);
  useEffect(()=>{
    const explicit=checkId!==seenCheck.current;
    seenCheck.current=checkId;
    if(!session||saleLock.current)return;
    const params=new URLSearchParams(window.location.search);
    if(!explicit&&(params.get('view')==='vault'||params.get('example')==='1'||showRecorded||showSynthetic||
      (mode==='address'&&(busy||batchBusy||scan?.wallet!==session.address))||
      (address.trim()&&address.trim()!==session.address)))return;
    if(explicit)closeExample();
    if(explicit||mode==='example'||mode==='address')change(session.cluster==='devnet'?'devnet':'mainnet',true);
  },[session,checkId]);
  const previousSession=useRef(session);
  useEffect(()=>{
    const previous=previousSession.current;
    previousSession.current=session;
    if(!previous||previous===session||!cluster)return;
    generation.current++;activeScan.current?.abort();
    setExit(current=>current?.swapSignature?current:null);
    setReview(null);setBurnReview(null);setChangesSeen(false);setLargeAck(false);setStep('explain');setExitNote(null);
  },[session,cluster]);
  useEffect(()=>{
    if(!connected)return;
    setConnectPrompt('');
    const next=connected.address;
    async function load(){
      if(savedExit()?.wallet!==next)await fetchScan(next,connected?.cluster==='devnet');
    }
    void load();
  },[connected]);
  useEffect(()=>()=>{generation.current++;activeScan.current?.abort();discoveryRun.current?.abort();activePreview.current?.abort();},[]);
  useEffect(()=>{
    if(session||!cluster)return;
    generation.current++;activeScan.current?.abort();
    setBusy(false);setUnreviewed(null);setScan(null);setPicks([]);setReview(null);setBurnReview(null);
    if(dropped)setError('Wallet session changed. Connect again.');
  },[session,dropped]);
  useEffect(()=>{
    if(!requestedCluster)return;
    const c=new AbortController();
    fetch('/api/sell-tx',{cache:'no-store',signal:c.signal}).then(async r=>r.ok?await r.json():null)
      .then(data=>{if(!c.signal.aborted){setSaleConfig(data?.clusters&&Number.isInteger(data.maxAssets)?data:null);setConfigurationBusy(false);}})
      .catch(()=>{if(!c.signal.aborted){setSaleConfig(null);setConfigurationBusy(false);}});
    return ()=>c.abort();
  },[requestedCluster]);
  // A sale step that needs a wallet never fails silently: it says so and shows how to connect.
  function needWallet(action:string){
    if(wallet&&walletProvider.current)return false;
    setConnectPrompt(connectWalletMessage(action));
    return true;
  }
  function change(m:Mode,scroll=false){
    if(saleLock.current||m===mode){if(scroll)desk.current?.scrollIntoView();return;}
    generation.current++; activeScan.current?.abort();discoveryRun.current?.abort();setDiscoveryBusy(false);
    activePreview.current?.abort();setPreviewBusy(false);setReclaimOwner('');setBatchBusy(false);
    setBurnReview(null);
    if(modeCluster(m)!==cluster)setUnreviewed(null);
    setConfigurationBusy(Boolean(modeCluster(m)));setConnectPrompt('');setExitNote(null);setMode(m);setExit(null);setHolderChecks({});setScanBatch(null);setBatchOn({});setScope('all');setDiscovery(null);setDiscoveryError('');setReviewFocus(null);setReviewNote('');setTarget(null);setSold(null);setStep('explain');setChangesSeen(false);setMarketRead(null);setScan(null);setPicks([]);setVault(null);setVaultError('');setError('');setOpen(null);setFilter('all');setReview(null);setBusy(false);
    if(scroll)requestAnimationFrame(()=>{desk.current?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});if(m==='address')addressBox.current?.focus({preventScroll:true});});
  }
  const reducedMotion=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function toDesk(){requestAnimationFrame(()=>desk.current?.scrollIntoView({behavior:reducedMotion()?'auto':'smooth'}));}
  // Run the same unsigned checks as manual selection, using only this scan's verified rows.
  async function startCheck(){
    if(saleLock.current||busy||review||batchBusy)return;
    closeExample();setReviewNote('');
    if(mode!=='address')change('address');
    toDesk();
    const owner=address.trim(),loaded=await fetchScan(owner,false);
    if(loaded)await checkScan(rankBatchCandidates(loaded).slice(0,MAX_SCAN_CHECKS),owner,'all');
  }
  // The recorded example is a stored file: no request, wallet or transaction.
  function openExample(){
    setRecordedScope('small');
    setShowRecorded(true);
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const example=document.getElementById('example');
      example?.querySelector<HTMLElement>('.result h3')?.focus({preventScroll:true});
      example?.scrollIntoView({behavior:reducedMotion()?'auto':'smooth',block:'start'});
    }));
  }
  function closeExample(){
    setShowRecorded(false);
    const url=new URL(window.location.href);
    if(url.searchParams.has('example')){
      url.searchParams.delete('example');
      window.history.replaceState(window.history.state,'',url);
    }
  }
  function ownAddress(){closeExample();window.scrollTo({top:0,behavior:reducedMotion()?'auto':'smooth'});addressBox.current?.focus({preventScroll:true});}
  // A sale is reached from a result: connect the wallet that holds the balance, then its row opens ready to check.
  function reviewBalance(item:CheckItem){
    const owner=scan?.wallet??'',checked=holderChecks[item.key];
    // A balance found by purchase discovery may lie beyond the first page. Carry its verified row along.
    const carried=pool.find(r=>r.address===item.key)??null,source=checked?.row??carried;
    if(!source||!owner||!checked?.data||saleLock.current)return;
    // The read-only result stays in memory, so leaving the review brings the same result back.
    stash.current={scan,holderChecks,scanBatch,batchOn,scope,discovery};
    const chosen=reviewTarget({account:source.address,mint:source.mint,amount:source.amount,decimals:source.decimals,owner,name:item.name,
      check:{terms:checked.data.terms,simulation:checked.data.simulation,market:checked.data.market}});
    change('mainnet',true);
    setReviewFocus(item.key);setReviewOwner(owner);setReviewRow(carried);setTarget(chosen);setStep('explain');setChangesSeen(false);
  }
  // Back to the read-only result exactly as it was. Nothing was signed, so there is nothing to undo.
  function leaveAlone(){
    if(saleLock.current||(exit?.swapSignature&&!exit.receiptConfirmed))return;
    const kept=stash.current;
    change('address',true);
    if(kept){setScan(kept.scan);setHolderChecks(kept.holderChecks);setScanBatch(kept.scanBatch);setBatchOn(kept.batchOn);setScope(kept.scope);setDiscovery(kept.discovery);}
    stash.current=null;
    setReviewNote('Nothing was sold and nothing was signed. Your earlier check is unchanged.');
  }
  // Open the balance once its wallet is connected and loaded, then forget it so "Load more" never reopens it.
  useEffect(()=>{
    if(mode!=='mainnet'||!reviewFocus||!wallet)return;
    if(reviewOwner&&wallet!==reviewOwner){setReviewNote('This balance belongs to wallet '+cut(reviewOwner)+', but wallet '+cut(wallet)+' is connected. Disconnect and connect the wallet that holds it. Nothing was prepared or signed.');return;}
    if(!scan||scan.wallet!==wallet||busy)return;
    const found=scan.rows.find(r=>r.address===reviewFocus),row=found??(reviewRow?.address===reviewFocus?reviewRow:undefined);
    if(row){
      // The account must still be the one that was checked, still hold exactly that balance, and belong to this wallet.
      const verified=target?verifySource(target,wallet,row):null;
      if(verified&&!verified.ok){setReviewNote(verified.message);setReviewFocus(null);setReviewRow(null);return;}
      if(saleInFlight(exit,savedExit()?.wallet)){setReviewNote(finishFirstNote);setReviewFocus(null);setReviewRow(null);return;}
      if(!found)setScan(previous=>previous&&previous.wallet===wallet&&!previous.rows.some(r=>r.address===row.address)?{...previous,rows:[...previous.rows,row]}:previous);
      setOpen(row.address||row.mint);setReviewNote('');
      // A fresh order and a fresh simulation, never the earlier preview.
      void prepareExit(row);
    }
    else setReviewNote('That balance is not among the accounts loaded for this wallet. Choose Load more holdings, or check that this is the wallet that holds it.');
    setReviewFocus(null);setReviewRow(null);
  },[mode,reviewFocus,reviewOwner,reviewRow,wallet,scan,busy]);
  // The observed receipt is read from finalized transactions, which takes about a minute. Reading never signs or sends anything.
  async function readSold(signature:string):Promise<'pending'|{record:ExitRecord;evidenceOk:boolean|null}|{error:string}>{
    try{
      const r=await fetch('/api/receipt?cluster=mainnet-beta&signature='+encodeURIComponent(signature),{cache:'no-store'});
      if(r.status===202)return 'pending';
      const data=await r.json().catch(()=>null);
      if(!r.ok)return {error:apiMessage(data,'The finalized receipt could not be read yet.')};
      if(!isExitRecord(data,signature))return {error:'The finalized receipt could not be verified.'};
      const {exitEvidenceHash}=await import('./wallet');
      const record=data as unknown as ExitRecord;
      return {record,evidenceOk:record.evidence?await exitEvidenceHash(record.evidence)===record.evidenceHash:null};
    }catch(e){return {error:fromErrors(e)};}
  }
  const [soldTick,setSoldTick]=useState(0);
  useEffect(()=>{
    const signature=exit?.receiptConfirmed?exit.receiptSignature:undefined;
    if(!signature)return;
    let stopped=false;
    (async()=>{
      setSold(s=>s?.signature===signature&&s.record?s:{signature,waiting:true,error:''});
      for(let i=0;i<40&&!stopped;i++){
        const result=await readSold(signature);
        if(stopped)return;
        if(result!=='pending'&&'record' in result){setSold({signature,record:result,waiting:false,error:''});return;}
        if(result!=='pending'){setSold({signature,waiting:false,error:result.error});return;}
        await new Promise(resolve=>setTimeout(resolve,6000));
      }
      if(!stopped)setSold({signature,waiting:false,error:'Solana has not finalized the receipt yet. Check again in a moment.'});
    })();
    return ()=>{stopped=true;};
  },[exit?.receiptConfirmed,exit?.receiptSignature,soldTick]);
  async function fetchScan(w:string, dev:boolean,cursor?:string){
    activePreview.current?.abort();setPreviewBusy(false);
    const t=++generation.current; activeScan.current?.abort(); const controller=new AbortController();activeScan.current=controller;
    setError('');if(!cursor){discoveryRun.current?.abort();setDiscoveryBusy(false);setScan(null);setPicks([]);setOpen(null);setFilter('all');setHolderChecks({});setScanBatch(null);setBatchOn({});setScope('all');setDiscovery(null);setDiscoveryError('');setMarketRead(null);}setBusy(true);
    try{
      const {validAddress}=await import('./wallet');
      if(!validAddress(w))throw Error('Enter a valid Solana address. Never enter a seed phrase.');
      const query=new URLSearchParams({wallet:w});if(cursor)query.set('cursor',cursor);
      const r=await fetch((dev?'/api/devnet':'/api/scan')+'?'+query,{signal:controller.signal,cache:'no-store'});
      const result=await r.json().catch(()=>null);
      if(!r.ok)throw Error(apiMessage(result,dev?'Devnet is not available in this build.':'Wallet data could not be verified. Try again.'));
      const loaded=checkedRows(result,dev?'devnet':'mainnet-readonly',w);
      if(result.nextCursor!=null&&(!validAddress(result.nextCursor)||result.nextCursor===cursor))throw Error('The next scan page could not be verified.');
      if(generation.current!==t)return;
      setScan(previous=>{
        if(!cursor||!previous||previous.wallet!==result.wallet||previous.mode!==result.mode)return result;
        const merged=new Map(previous.rows.map(row=>[row.address,row]));
        for(const row of result.rows)merged.set(row.address,row);
        return {...result,rows:[...merged.values()],notes:[...new Set<string>([...previous.notes,...result.notes])]};
      });
      return loaded;
    }catch(e){if(generation.current===t)setError(fromErrors(e));}
    finally{if(generation.current===t)setBusy(false);}
  }
  async function connect(which:WalletBrand){
    if(!cluster||(cluster==='devnet'&&!config?.enabled)||busy||saleLock.current)return;
    setError('');setExitNote(null);setBusy(true);
    try{await connectWallet(which,cluster);}
    catch(e){setError(fromErrors(e));}
    finally{setBusy(false);}
  }
  async function endWallet(){
    if(saleLock.current)return;
    setBusy(false);setError('');
    try{await disconnect();}
    catch(e){setError(fromErrors(e));}
  }
  // Resets the connection so a stuck or wrong wallet can be chosen again. It never touches a saved sale.
  async function reconnect(){
    if(saleLock.current){setError('Your wallet is still answering a signing request. It stops waiting after one minute. Then choose Reconnect wallet again.');return;}
    await endWallet();
    setConnectPrompt('Choose the wallet to connect again. Nothing was signed or sent.');
  }
  async function requestDraft(cluster:Cluster,rows:Row[],versioned:boolean):Promise<Draft>{
      const r=await fetch('/api/sell-tx',{signal:AbortSignal.timeout(30000),method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cluster,wallet,versioned,assets:rows.map(row=>({mint:row.mint,source:row.address}))})});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Error(r.status===429?tooManyChecks:apiMessage(data,'Unable to build a verifiable sale.'));
      return data;
  }
  async function prepare(rows:Row[]){
    if(!cluster||!config?.enabled||!rows.length||rows.length>maxAssets||rows.some(r=>r.status!=='eligible'))return;
    if(!matchesSale(null)){setError(finishFirstNote);return;}
    if(needWallet('review this sale'))return;
    if(busy||saleLock.current||pending)return;
    const provider=walletProvider.current!,versioned=Boolean(provider.supportsV0&&provider.signVersionedTransaction);
    const t=++generation.current;
    setBusy(true);setError('');setReview(null);
    try{
      const data=await requestDraft(cluster,rows,versioned);
      const {inspectSaleDraft,connectChain}=await import('./wallet');
      const verified=await inspectSaleDraft(data,rows,wallet,cluster,connectChain(cluster),versioned);
      if(generation.current===t)setReview({kind:'sale',rows,draft:data,expiresAt:verified.expiresAt,offered:verified.pairs.map(p=>p.offered),included:verified.included,remaining:verified.remaining});
    }catch(e){if(generation.current===t)setError(fromErrors(e));}
    finally{if(generation.current===t)setBusy(false);}
  }
  async function requestOrder(row:Row):Promise<ExitOrder>{
      const r=await fetch('/api/exit',{signal:AbortSignal.timeout(30000),method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({step:'order',wallet,source:row.address})});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Error(r.status===429?tooManyChecks:apiMessage(data,'No sale could be prepared for this balance.'));
      const {inspectExitSwap,exitEvidenceHash}=await import('./wallet');
      const tx=inspectExitSwap(data.transaction,wallet);
      const digest=await crypto.subtle.digest('SHA-256',Uint8Array.from(tx.message.serialize()));
      const messageHash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      if(data.evidence?.quote?.messageHash!==messageHash||data.evidence?.wallet!==wallet||data.evidence?.source!==row.address||await exitEvidenceHash(data.evidence)!==data.evidenceHash)
        throw Error('The sale evidence could not be verified. No signature requested.');
      // The order must be for exactly the account and balance on screen. A changed amount never reuses an earlier decision.
      if(!orderMatches(data.evidence,{owner:wallet,account:row.address,mint:row.mint,amount:row.amount}))
        throw Error('The balance in this account no longer matches the one that was loaded, so the earlier decision does not apply. Check this balance again. No signature requested.');
      return data;
  }
  async function prepareExit(row:Row){
    if(cluster!=='mainnet-beta')return;
    if(needWallet('check this sale'))return;
    if(busy||saleLock.current||pending||otherNative||burnPending?.source===row.address)return;
    if(saleInFlight(exit,savedExit()?.wallet)){setReviewNote(finishFirstNote);return;}
    const t=generation.current;
    setBusy(true);setError('');setExit(null);setLargeAck(false);
    try{
      const data=await requestOrder(row);
      if(generation.current!==t||walletProvider.current!==activeProvider||activeProvider?.publicKey?.toString()!==wallet)return;
      // What the fresh order says compared with the read-only preview the user saw.
      const prior=target&&target.account===row.address&&target.amount===row.amount?target.preview:null;
      const changes=prior?compareSnapshots(prior,snapshot(data.evidence,data.simulation)):undefined;
      setStep('explain');setChangesSeen(false);
      setExit({row,order:data,orderAt:Date.now(),changes});
    }catch(e){if(generation.current===t)setError(fromErrors(e));}
    finally{if(generation.current===t)setBusy(false);}
  }
  async function readBurn(row:Row){
    const r=await fetch('/api/exit',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify({step:'burn',wallet,source:row.address})});
    const data=await r.json().catch(()=>null);
    if(!r.ok)throw Error(r.status===429?tooManyChecks:apiMessage(data,'No burn transaction could be prepared for this balance.'));
    return inspectBurn(row,data);
  }
  async function inspectBurn(row:Row,order:BurnOrder){
    const {inspectBurnTransaction,exitEvidenceHash}=await import('./wallet');
    const e=order?.evidence;
    if(!e||e.schema!=='last-bid-burn/1'||e.mode!=='mainnet-readonly'||!orderMatches(e,{owner:wallet,account:row.address,mint:row.mint,amount:order.amount})||
      order.mint!==row.mint||!isUInt(order.amount)||order.amount==='0'||order.decimals!==row.decimals||e.decimals!==row.decimals||e.tokenProgram!==order.tokenProgram||
      ![order.accountDepositLamports,order.burnFeeLamports].every(isUInt)||e.accountDepositLamports!==order.accountDepositLamports||e.burnFeeLamports!==order.burnFeeLamports||
      await exitEvidenceHash(e)!==order.evidenceHash)throw Error('The burn terms do not match this wallet and full balance. No signature requested.');
    const tx=inspectBurnTransaction(order.base64,wallet,row.address,row.mint,order.amount,order.tokenProgram,order.evidenceHash);
    if(tx.message.recentBlockhash!==order.blockhash)throw Error('The burn transaction does not match the reviewed blockhash.');
    if(order.amount!==row.amount){
      const before=burnBalance(row.amount,row.decimals),after=burnBalance(order.amount,row.decimals);
      if(!before||!after)throw Error('Check the full balance again. No signature requested.');
      throw Error('The full balance changed from '+before+' to '+after+'. Check holdings again before reviewing the new balance.');
    }
    return {order,tx};
  }
  async function prepareBurn(row:Row){
    if(cluster!=='mainnet-beta')return;
    if(needWallet('burn and close this token account'))return;
    if(busy||saleLock.current||pending||burnPending)return;
    if(saleInFlight(exit,savedExit()?.wallet)){setReviewNote(finishFirstNote);return;}
    const provider=walletProvider.current;
    if(!provider?.signVersionedTransaction){setError('This wallet cannot sign versioned transactions.');return;}
    const session=generation.current;
    saleLock.current=true;setBusy(true);setError('');setBurns(current=>({...current,[wallet]:undefined}));
    try{
      const {order}=await readBurn(row);
      if(generation.current===session&&walletProvider.current===provider&&provider.publicKey?.toString()===wallet)setBurnReview({row,wallet,order});
    }catch(e){if(generation.current===session)setError(fromErrors(e));}
    finally{saleLock.current=false;setBusy(false);}
  }
  async function burnHolding(){
    const provider=walletProvider.current,sign=provider?.signVersionedTransaction;
    if(!burnReview||!burnAmount||cluster!=='mainnet-beta'||busy||saleLock.current||pending||burnPending||!provider||!sign)return;
    const {row,order:previous}=burnReview,session=generation.current;
    const active=()=>generation.current===session&&walletProvider.current===provider&&wallet===burnReview.wallet&&provider.publicKey?.toString()===wallet;
    if(!active()){setBurnReview(null);setError('The wallet changed. Review the burn again.');return;}
    let signing=false,attempted=false;
    saleLock.current=true;setBusy(true);setCheckingBurn(true);setError('');
    try{
      const {connectChain,simulate,submitBurn,reviewCurrent}=await import('./wallet');
      const rpc=connectChain('mainnet-beta',(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(30000)}));
      const reviewed=await inspectBurn(row,previous);
      const {order,tx}=await reviewCurrent(rpc,reviewed.tx.message,previous.burnFeeLamports)?reviewed:await readBurn(row);
      if(!active())return;
      if(order.tokenProgram!==previous.tokenProgram)throw Error('The token program changed. Review holdings again.');
      await withDeadline(()=>simulate(rpc,tx),30000,'Burn simulation timed out. Review it again.');
      if(!active())throw Error('The wallet changed. Review the burn again.');
      if(previous.accountDepositLamports!==order.accountDepositLamports||previous.burnFeeLamports!==order.burnFeeLamports){
        setBurnReview({row,wallet,order,previous});return;
      }
      await submitBurn(tx,{wallet,burnFeeLamports:order.burnFeeLamports,accountDepositLamports:order.accountDepositLamports},
        reviewed=>{
          if(!active())throw Error('The wallet changed. No burn was sent.');
          signing=true;setCheckingBurn(false);
          return withWalletTimeout(()=>sign.call(provider,reviewed),WALLET_SIGN_MS);
        },rpc,(signature,expectedNet)=>{
          if(!active())throw Error('The wallet changed. No burn was sent.');
          const intent={signature,wallet,source:row.address,mint:row.mint,amount:row.amount,evidenceHash:order.evidenceHash,blockhash:order.blockhash,expectedNet};
          setExit(current=>current&&!current.swapSignature&&current.order.evidence.wallet===wallet&&current.row.address===intent.source?null:current);
          if(target?.owner===wallet&&target.account===intent.source){
            setTarget(null);setReviewFocus(null);setReviewOwner('');setReviewRow(null);setReviewNote('');
          }
          attempted=true;
          setBurns(current=>({...current,[intent.wallet]:{kind:'pending',intent,status:'Checking the burn on Solana.'}}));
        });
      if(active())setBurnReview(null);
    }catch(e){
      if(!active())return;
      if(attempted)setBurnReview({...burnReview,sendError:fromErrors(e)});
      else setBurnReview({...burnReview,retry:!signing?refreshError(e):isWalletTimeout(e)?timeoutMessage(brand):isWalletCancel(e)?'Burn approval cancelled. Nothing was sent.':fromErrors(e)});
    }finally{
      setCheckingBurn(false);saleLock.current=false;setBusy(false);
    }
  }
  useEffect(()=>{
    if(!burnPending||busy)return;
    const intent=burnPending;
    let stopped=false,timer:ReturnType<typeof setTimeout>|undefined;
    let checks=0;
    function update(state:BurnState){
      setBurns(current=>{
        const pending=current[intent.wallet];
        return pending?.kind==='pending'&&pending.intent===intent?{...current,[intent.wallet]:state}:current;
      });
    }
    async function check(){
      try{
        const {connectChain,readBurnReceipt}=await import('./wallet');
        const result=await withDeadline(()=>readBurnReceipt(intent,connectChain('mainnet-beta')),30000,'Solana did not respond. Check the burn status again.');
        if(stopped)return;
        if(result.kind==='pending'){
          if(++checks<20)timer=setTimeout(()=>void check(),6000);
          else update({kind:'pending',intent,status:'Still waiting for a finalized burn receipt. Check again before trying another burn.'});
          return;
        }
        if(result.kind==='verified'){
          update({kind:'verified',record:result.record});
          setScan(current=>current?.mode==='mainnet-readonly'&&current.wallet===intent.wallet?{...current,rows:current.rows.filter(row=>row.address!==intent.source)}:current);
          setRefreshDeposits(n=>n+1);
        }else update({kind:'failed',error:result.kind==='failed'?'The burn failed on Solana. A network fee may have been charged.':'The burn transaction expired without being found. Check holdings before trying again.'});
      }catch(e){if(!stopped)update({kind:'pending',intent,status:fromErrors(e)});}
    }
    update({kind:'pending',intent,status:'Checking the burn on Solana.'});
    void check();
    return ()=>{stopped=true;clearTimeout(timer);};
  },[burnPending,burnTick,busy]);
  // Wallet-free: the server quotes and simulates the holder's exact balance and returns no transaction.
  async function requestPreview(row:Row,w:string,controller:AbortController):Promise<Preview|null>{
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]);
    try{
      const r=await fetch('/api/exit',{signal,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({step:'preview',wallet:w,source:row.address})});
      const data=await r.json().catch(()=>null);
      signal.throwIfAborted();
      if(!r.ok)return {row,wallet:w,refused:r.status===409,noRoute:r.status===409&&data?.code==='NO_SALE_ROUTE',rateLimited:r.status===429,error:apiMessage(data,'No live comparison could be prepared for this balance.')};
      const e=data?.terms,s=data?.simulation;
      if(e?.wallet!==w||e.source!==row.address||e.mint!==row.mint||e.amount!==row.amount||'transaction' in data||typeof data.market?.available!=='boolean'||!Array.isArray(e.quote?.charges)||typeof e.quote.feesComplete!=='boolean'||
        ![e.quote.outLamports,e.quote.networkFeeLamports,e.closeFeeLamports,e.burnAlternative?.feeLamports,e.accountDepositLamports].every(isUInt)||(e.quote.minOutLamports!==null&&!isUInt(e.quote.minOutLamports))||
        !['passed','failed','unavailable'].includes(s?.status)||(s.solChangeLamports!=null&&!/^-?\d{1,20}$/.test(s.solChangeLamports)))
        throw Error('The live comparison could not be verified.');
      return {row,wallet:w,data};
    }catch(e){
      if(controller.signal.aborted)return null;
      if(signal.aborted)return {row,wallet:w,timedOut:true,error:'The comparison timed out. Check this balance again.'};
      return {row,wallet:w,error:fromErrors(e)};
    }
  }
  function rememberPreview(result:Preview){
    setHolderChecks(all=>({...all,[result.row.address]:result}));
  }
  async function previewExit(row:Row){
    if(mode!=='address'||!scan||previewBusy||batchBusy)return;
    const w=scan.wallet,t=generation.current,controller=new AbortController();
    activePreview.current=controller;
    setPreviewBusy(true);
    try{
      const result=await requestPreview(row,w,controller);
      if(result&&!controller.signal.aborted&&generation.current===t)rememberPreview(result);
    }
    finally{if(activePreview.current===controller)setPreviewBusy(false);}
  }
  async function checkScan(rows:Row[],w:string,scope:MarketScope){
    if(!rows.length||busy||batchBusy)return;
    const t=generation.current,controller=new AbortController();
    activePreview.current=controller;
    setBatchBusy(true);setScanBatch({sources:[],total:rows.length,stopped:false,scope});
    try{
      for(const row of rows){
        const result=await requestPreview(row,w,controller);
        if(!result||controller.signal.aborted||generation.current!==t)break;
        rememberPreview(result);
        const stopped=!!(result.rateLimited||result.timedOut);
        setScanBatch(previous=>previous&&{...previous,sources:[...previous.sources,row.address],stopped});
        if(result.timedOut)setError(result.error!);
        if(stopped)break;
      }
    }finally{
      if(generation.current===t&&activePreview.current===controller){setBatchBusy(false);setScanBatch(previous=>previous&&{...previous,completedAt:new Date().toISOString()});}
    }
  }
  // A separate read from the address-ordered pages: it never touches their cursor, and its rows are only added to the question list.
  async function findBought(){
    if(mode!=='address'||!scan||busy||previewBusy||batchBusy||discoveryBusy)return;
    const w=scan.wallet,t=generation.current,controller=new AbortController();
    discoveryRun.current=controller;
    setDiscoveryBusy(true);setDiscoveryError('');
    try{
      const r=await fetch('/api/scan?'+new URLSearchParams({wallet:w,discover:'purchased'}),{cache:'no-store',signal:controller.signal});
      const result=await r.json().catch(()=>null);
      if(!r.ok)throw Error(apiMessage(result,'Purchase history could not be read. Try again.'));
      const found=readDiscovery(result,w);
      if(!found)throw Error('The purchase search could not be verified.');
      checkedRows(result,'mainnet-readonly',w);
      if(generation.current===t){setDiscovery(found);setScope(found.mints.size?'bought':'all');setBatchOn({});setScanBatch(null);}
    }catch(e){if(generation.current===t)setDiscoveryError(fromErrors(e));}
    finally{if(!controller.signal.aborted)setDiscoveryBusy(false);}
  }
  async function readMarket(row:Row){
    if(!scan||scan.mode!=='mainnet-readonly'||marketBusy)return;
    const w=scan.wallet,t=generation.current;
    setMarketBusy(true);setMarketRead(null);
    try{
      const r=await fetch('/api/evidence',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({wallet:w,source:row.address})});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Error(apiMessage(data,'Evidence unavailable.'));
      if(generation.current===t)setMarketRead({source:row.address,data});
    }catch(e){if(generation.current===t)setMarketRead({source:row.address,error:fromErrors(e)});}
    finally{setMarketBusy(false);}
  }
  // Every stop in the sale and receipt path says so in words, here and inside the sale and finish panels.
  function fail(text:string){setError(text);setExitNote({kind:'error',text});}
  function say(text:string){setExitNote({kind:'progress',text});}
  function runExit(){return runExitFor(exit);}
  async function checkExitStatus(record:Exit,owner:string){
    if(saleLock.current||busy)return;
    if(!record.swapSignature)return;
    saleLock.current=true;setBusy(true);setError('');
    const receipt=record.receiptSignature,signature=receipt??record.swapSignature;
    say(receipt?'Checking the receipt on Solana.':'Checking the sale on Solana.');
    try{
      const {connectChain,inspectExitSwap}=await import('./wallet');
      const rpc=connectChain('mainnet-beta');
      const read=async()=>(await withDeadline(()=>rpc.getSignatureStatuses([signature],{searchTransactionHistory:true}),30000,'Solana did not respond. Check again shortly.')).value[0];
      let status=await read(),expired=false;
      if(!status){
        const blockhash=receipt?record.receiptBlockhash:inspectExitSwap(record.order.transaction,owner).message.recentBlockhash;
        if(blockhash&&!(await withDeadline(()=>rpc.isBlockhashValid(blockhash,{commitment:'confirmed'}),30000,'Solana did not respond. Check again shortly.')).value){
          status=await read();expired=!status;
        }
      }
      if(expired||status?.confirmationStatus==='finalized'&&status.err!==null){
        if(receipt){
          const retry={...record,receiptSignature:undefined,receiptBlockhash:undefined,saleConfirmed:false,receiptConfirmed:false,closeStatus:undefined};
          await updateSale({...record,wallet:owner},recoveryRecord(retry,owner));setExit(retry);
          fail(expired?'The receipt expired. Check the sale status before a new receipt approval.':'The receipt failed on Solana. Check the sale status before a new receipt approval.');
        }else{
          await updateSale({...record,wallet:owner},null);setExit(null);
          fail(expired?'The saved sale expired without being found. Check the last bid again.':'The sale failed on Solana. Check the last bid again.');
        }
        return;
      }
      if(!status||status.err!==null||!['confirmed','finalized'].includes(status.confirmationStatus??'')){
        say(receipt?'Receipt confirmation is still pending. Check again shortly.':'Sale confirmation is still pending. Check again shortly.');
        return;
      }
      if(receipt)await updateSale({...record,wallet:owner},null);
      setExit({...record,saleConfirmed:true,receiptConfirmed:Boolean(receipt)});setExitNote(null);
    }catch(e){fail(fromErrors(e));}
    finally{saleLock.current=false;setBusy(false);}
  }
  async function runExitFor(exit:Exit|null){
    if(saleLock.current){fail('Your wallet is still answering a signing request. It stops waiting after one minute. Nothing new was signed.');return;}
    if(!exit){fail('No saved sale was found in this browser. Nothing was signed or sent.');return;}
    if(cluster!=='mainnet-beta'){
      // A saved sale is always finished on mainnet. Switch there and ask for the wallet again.
      change('mainnet',true);
      const w=savedExit()?.wallet;
      fail('Switched to mainnet. '+(w?finishState(w,'',false).message:'Connect the wallet that made this sale. Nothing was signed or sent.'));
      return;
    }
    if(!wallet||!walletProvider.current){setConnectPrompt(connectWalletMessage('sign this sale'));fail(connectWalletMessage('sign this sale'));return;}
    if(walletProvider.current.publicKey?.toString()!==wallet){fail('The connected account changed. Connect the wallet again. Nothing was signed or sent.');return;}
    if(exit.order.evidence.wallet!==wallet){fail('Connect the wallet that made this sale before signing its receipt.');return;}
    if(!navigator.locks){fail('This browser cannot safely coordinate sale recovery across tabs. Nothing was signed or sent.');return;}
    if(!matchesSale(exit.swapSignature?{wallet,swapSignature:exit.swapSignature,receiptSignature:exit.receiptSignature}:null)){
      fail('The saved sale changed. Check its status before continuing.');return;
    }
    if(exit.swapSignature&&exitRecovery(exit).action!=='sign-receipt'){fail('Check the saved transaction status before signing.');return;}
    const provider=walletProvider.current,{row}=exit,t=generation.current;
    const current=()=>generation.current===t&&walletProvider.current===provider&&provider.publicKey?.toString()===wallet;
    let {order,orderAt}=exit,refreshing=!exit.swapSignature;
    saleLock.current=true;setBusy(true);setError('');say(exit.swapSignature?'Checking that your sale landed on Solana. Your wallet opens next if the receipt is ready.':'Checking the latest amounts…');
    const deadline=<T,>(call:()=>Promise<T>,what:string)=>withDeadline(call,30000,what+' did not answer in 30 seconds. Check the saved transaction status before continuing.');
    let swapSignature=exit.swapSignature,failedOnChain=false,asking:'sale'|'receipt'|null=null;
    try{
      const {inspectExitSwap,inspectExitReceipt,checkSignedReceipt,checkSignedV0,signatureId,simulate,connectChain,sendReviewed,reviewCurrent}=await import('./wallet');
      const rpc=connectChain('mainnet-beta');
      const landed=async(signature:string)=>{
        // Full history is needed: a sale older than a few minutes is no longer in the recent status cache.
        for(let i=0;i<60;i++){
          const s=(await deadline(()=>rpc.getSignatureStatuses([signature],{searchTransactionHistory:true}),'Solana')).value[0];
          if(s?.confirmationStatus==='finalized'&&s.err!==null){failedOnChain=true;throw Error('The transaction failed on chain.');}
          if(s?.err===null&&(s.confirmationStatus==='confirmed'||s.confirmationStatus==='finalized'))return;
          if(i===0)say('Waiting for Solana to confirm the transaction. This can take up to 90 seconds. Nothing is signed while you wait.');
          await new Promise(r=>setTimeout(r,1500));
        }
        throw Error('The transaction was not confirmed in time. Check it on Solana Explorer before retrying.');
      };
      if(!swapSignature){
        // Only this step ever asks the wallet to sign the sale, and it exists only while no sale signature is saved.
        if(nextExitStep({swapSignature})!=='sign-sale')throw Error('This sale was already sent. Nothing was signed again.');
        const stop=orderStop(order,Date.now(),true,orderAt);
        if(stop&&stop.code!=='stale')throw Error(stop.message);
        if(exit.changes?.material&&!changesSeen)throw Error('Accept the new figures first.');
        if(!provider.signVersionedTransaction)throw Error('This wallet cannot sign versioned transactions.');
        let tx=inspectExitSwap(order.transaction,wallet);
        const valid=(o:ExitOrder)=>{
          // Jupiter's total also includes rent, which getFeeForMessage excludes.
          const charges=o.evidence.quote.charges.filter(c=>c.kind==='signature'||c.kind==='priority');
          const fee=o.simulation?.feeLamports??(charges.length===2&&charges.every(c=>isUInt(c.lamports))?
            String(BigInt(charges[0].lamports!)+BigInt(charges[1].lamports!)):null);
          if(!isUInt(fee))throw Error('The reviewed sale fee is unavailable.');
          return deadline(()=>reviewCurrent(rpc,tx.message,fee),'Solana');
        };
        if(!(await valid(order))){
          const fresh=await requestOrder(row);
          orderAt=Date.now();
          tx=inspectExitSwap(fresh.transaction,wallet);
          if(orderStop(fresh,Date.now(),true,orderAt)||!(await valid(fresh)))throw Error('The new order is unavailable.');
          const changes=approvalChanges(snapshot(order.evidence,order.simulation),snapshot(fresh.evidence,fresh.simulation),order.simulation,fresh.simulation);
          const charges=(o:ExitOrder)=>o.evidence.quote.charges.map(c=>[c.kind,c.lamports===null?'unknown':sols(c.lamports),c.payer].join(' ')).join(', ');
          if(charges(order)!==charges(fresh)){
            changes.changes.push({label:'Charges',before:charges(order),after:charges(fresh),material:true});
            changes.material=true;
          }
          if(!current())return;
          order=fresh;
          if(changes.material){
            setExit({row,order,orderAt,changes});setStep('explain');setChangesSeen(false);setLargeAck(false);setExitNote(null);
            return;
          }
          setExit({row,order,orderAt});
        }else if(stop)throw Error(stop.message);
        await deadline(()=>simulate(rpc,tx),'Solana');
        if(orderStop(order,Date.now(),true,orderAt)||!current()||!matchesSale(null))
          throw Error('Check your wallet and order again.');
        refreshing=false;say('Your wallet should be opening now.');
        const message=tx.message.serialize();
        asking='sale';setApprovingSale(true);
        const signed=await withWalletTimeout(()=>provider.signVersionedTransaction!(tx),WALLET_SIGN_MS).finally(()=>setApprovingSale(false));
        asking=null;
        await checkSignedV0(message,signed,wallet);
        if(!current())throw Error('The connected account changed. No sale was sent.');
        const signature=signatureId(signed.signatures[0]);
        await updateSale(null,recoveryRecord({row,order,swapSignature:signature},wallet));
        swapSignature=signature;setExit({row,order,swapSignature});
        await sendReviewed(rpc,signed.serialize(),signature);
      }
      await landed(swapSignature).catch(async e=>{if(failedOnChain){await updateSale({wallet,swapSignature},null);swapSignature=undefined;setExit(null);}throw e;});
      setExit(x=>x&&{...x,swapSignature,saleConfirmed:true});
      say('Preparing the receipt.');
      const {r,data}=await deadline(async()=>{const r=await fetch('/api/exit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({step:'receipt',wallet,source:row.address,evidence:order.evidence,swapSignature})});return {r,data:await r.json().catch(()=>null)};},'The receipt service');
      if(!r.ok)throw Error(apiMessage(data,'The receipt could not be prepared.'));
      if(data.evidenceHash!==order.evidenceHash)throw Error('The receipt evidence changed. No signature requested.');
      if(!provider.signVersionedTransaction)throw Error('This wallet cannot sign versioned transactions.');
      const receiptTx=inspectExitReceipt(data.base64,wallet,row.address,order.evidenceHash,swapSignature);
      const closeStatus=receiptTx.message.compiledInstructions.length===1?'closed-by-swap' as const:undefined;
      const message=receiptTx.message.serialize();
      if(!current()||!matchesSale({wallet,swapSignature}))throw Error('Check the saved receipt status before signing.');
      say('Your wallet should be opening now. Open the '+(brand||'wallet')+' extension if no window appears. Nothing is sent until you approve.');
      asking='receipt';const signed=await withWalletTimeout(()=>provider.signVersionedTransaction!(receiptTx),WALLET_SIGN_MS);asking=null;
      // Phantom may add priority-fee or Lighthouse instructions. checkSignedReceipt allows only that.
      await checkSignedReceipt(message,signed,wallet);
      if(!current())throw Error('The connected account changed. No receipt was sent.');
      const receiptSignature=signatureId(signed.signatures[0]);
      const submitted={row,order,swapSignature,receiptSignature,receiptBlockhash:receiptTx.message.recentBlockhash,closeStatus};
      await updateSale({wallet,swapSignature},recoveryRecord(submitted,wallet));setExit({...submitted,saleConfirmed:true});
      say('Sending the receipt.');
      await sendReviewed(rpc,signed.serialize(),receiptSignature);
      await landed(receiptSignature);
      await updateSale({wallet,swapSignature,receiptSignature},null);
      setExit({...submitted,saleConfirmed:true,receiptConfirmed:true});setExitNote(null);
    }catch(e){
      if(refreshing){
        if(!current())return;
        setExit({...exit,retry:true});setExitNote({kind:'error',text:refreshError(e)});return;
      }
      fail(asking&&isWalletTimeout(e)?timeoutMessage(brand,asking==='receipt'):asking&&isWalletCancel(e)?cancelMessage(asking):(swapSignature?'A transaction signature is saved in this browser. Check its status before continuing. ':failedOnChain?'Nothing was sold. Check the last bid again for a fresh quote. ':'')+fromErrors(e));}
    finally{saleLock.current=false;setBusy(false);}
  }
  async function prepareResale(row:VaultRow){
    if(!cluster||!config?.enabled||!vault||vault.mode!==cluster||vault.paused||resaleClosed||!wallet||!walletProvider.current||busy||saleLock.current||pending)return;
    const current=vault.vault.find(x=>x.address===row.address&&x.mint===row.mint);
    const release=resaleAvailableTime(current?.resaleAvailableAt);
    if(!current||release===null||release>Date.now())return;
    const t=++generation.current;
    setBusy(true);setError('');setReview(null);
    try{
      const r=await fetch('/api/vault',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cluster,wallet,mint:row.mint})});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Error(apiMessage(data,'Unable to prepare the vault purchase.'));
      const {inspectResale}=await import('./wallet');
      await inspectResale(data,row,wallet,cluster);
      if(data.summary.priceLamports!==vault.resalePriceLamports)throw Error('The vault price changed. Refresh the vault and review again.');
      if(generation.current===t)setReview({kind:'resale',row,draft:data});
    }catch(e){if(generation.current===t)setError(fromErrors(e));}
    finally{if(generation.current===t)setBusy(false);}
  }
  async function verifiedReceipt(p:PendingSale){
    const query=new URLSearchParams({cluster:p.cluster,signature:p.signature});
    if(p.items.length===1)query.set('source',p.items[0].row.address);
    const r=await fetch('/api/receipt?'+query,{cache:'no-store'});
    const response=await r.json().catch(()=>null);
    if(r.status===202)throw Error('The sale events are not indexed as finalized yet. Recheck this signature before continuing.');
    if(!r.ok)throw Error(apiMessage(response,'The sale event could not be verified.'));
    const matches=p.items.length===1?[response]:(response?.signature===p.signature&&response.cluster===p.cluster?response.receipts:null);
    if(!Array.isArray(matches)||matches.length!==p.items.length||new Set(matches.map(data=>data?.source)).size!==matches.length)
      throw Error('The finalized receipt set does not match your review.');
    const checked=p.items.map(item=>{
      const data=matches.find(receipt=>receipt?.source===item.row.address);
      if(data?.cluster!==p.cluster||data.signature!==p.signature||data.wallet!==p.wallet||data.mint!==item.row.mint||
        data.source!==item.row.address||data.amount!==item.row.amount||data.evidenceHash!==item.evidenceHash||
        typeof data.soldAt!=='string'||!Number.isFinite(Date.parse(data.soldAt)))throw Error('The finalized sale event does not match your review.');
      const summary={priceLamports:data.priceLamports,feeLamports:data.feeLamports,rentRefundLamports:data.rentRefundLamports,networkFeeLamports:data.networkFeeLamports};
      if(net(summary).toString()!==data.netLamports||summary.priceLamports!==item.summary.priceLamports||
        BigInt(summary.feeLamports)>BigInt(item.summary.feeLamports)||summary.rentRefundLamports!==item.summary.rentRefundLamports||summary.networkFeeLamports!==item.summary.networkFeeLamports)throw Error('The finalized receipt does not match the reviewed terms.');
      return {cluster:p.cluster,signature:p.signature,wallet:p.wallet,mint:item.row.mint,source:item.row.address,amount:item.row.amount,decimals:item.row.decimals,finalizedAt:data.soldAt,summary,evidenceHash:item.evidenceHash};
    });
    await updateSale(p,null);
    setReceipt(all=>[...all,...checked.filter(r=>!all.some(x=>x.signature===r.signature&&x.source===r.source))]);
    setUnreviewed(p.remaining.length?{wallet:p.wallet,cluster:p.cluster,rows:p.remaining}:null);
    setPending(null);
  }

  async function recheck(){
    if(!pending||busy||saleLock.current)return;
    setBusy(true);setError('');
    try{
      const {connectChain}=await import('./wallet');
      const rpc=connectChain(pending.cluster);
      const read=async()=>(await rpc.getSignatureStatuses([pending.signature],{searchTransactionHistory:true})).value[0];
      let status=await read();
      if(!status&&await rpc.getBlockHeight('finalized')>pending.lastValidBlockHeight){
        status=await read();
        if(!status){
          if(pending.kind==='sale')await updateSale(pending,null);
          setPending(null);throw Error('The reviewed blockhash expired without this transaction being found. Refresh the holdings or vault before preparing any replacement.');
        }
      }
      if(status?.confirmationStatus!=='finalized')throw Error('Not finalized on the selected network yet.');
      if(status.err){if(pending.kind==='sale')await updateSale(pending,null);setPending(null);throw Error('The transaction finalized with a chain error. No sale or purchase receipt was issued.');}
      if(pending.kind==='sale')await verifiedReceipt(pending);
      else{setResaleDone({signature:pending.signature,cluster:pending.cluster});setPending(null);await loadVault(pending.cluster);}
    }catch(e){setError(fromErrors(e));}
    finally{setBusy(false);}
  }
  async function loadVault(network=cluster){
    if(vaultBusy||!network)return;
    setVaultBusy(true);setVaultError('');
    try{
      const r=await fetch('/api/vault?cluster='+network,{cache:'no-store'});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Error(apiMessage(data,'Vault is not configured.'));
      if(data?.mode!==network||typeof data.programId!=='string'||!Array.isArray(data.vault)||!isUInt(data.resalePriceLamports)||
        data.vault.some((row:VaultRow)=>typeof row?.mint!=='string'||typeof row?.address!=='string'||!isUInt(row?.amount)))throw Error('Vault response could not be verified.');
      setVaultClock(Date.now());
      setVault({...data,vault:data.vault.map((row:VaultRow)=>({...row,resaleAvailableAt:resaleAvailableTime(row.resaleAvailableAt)===null?null:row.resaleAvailableAt}))});
    }catch(e){setVault(null);setVaultError(fromErrors(e));}
    finally{setVaultBusy(false);}
  }
  const [checkingSale,setCheckingSale]=useState(false);
  async function submit(){
    if(!review||!wallet||!cluster||review.draft.cluster!==cluster||!walletProvider.current||saleLock.current||pending)return;
    if(review.kind==='sale'&&!navigator.locks){setError('This browser cannot safely coordinate sale recovery across tabs. Nothing was signed or sent.');setReview(null);return;}
    if(review.kind==='sale'&&!matchesSale(null)){setError(finishFirstNote);setReview(null);return;}
    saleLock.current=true;
    const provider=walletProvider.current,t=generation.current;
    const stillConnected=()=>{
      if(generation.current!==t||walletProvider.current!==provider||provider.publicKey?.toString()!==wallet)throw Error('The connected account changed. Remaining transactions were not sent.');
    };
    setBusy(true);setError('');
    let unresolved=false, completed=0,refreshing=review.kind==='sale';
    setCheckingSale(refreshing);
    try{
      const {saleDraftCurrent,refreshSaleDraft,nativeApprovalChanges,inspectSaleDraft,inspectResale,verifyNetwork,preflightSale,preflightResale,checkSigned,checkSignedV0,signatureId,connectChain,sendReviewed}=await import('./wallet');
      const rpc=connectChain(cluster,(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(30000)}));
      if(review.kind==='sale'){
        const {rows}=review;
        const supportsV0=Boolean(provider.supportsV0&&provider.signVersionedTransaction);
        let draft=review.draft;
        const current=await saleDraftCurrent(draft,rpc);
        if(review.expiresAt<=Date.now()+30000){
          if(current)throw Error('The sale evidence is expiring. Review the sale again.');
          draft=await requestDraft(cluster,rows,supportsV0);
        }else if(!current)draft=await refreshSaleDraft(draft,rpc);
        const packet=await inspectSaleDraft(draft,rows,wallet,cluster,rpc,supportsV0);
        const {tx,terms}=packet;
        const offered=packet.pairs.map(p=>p.offered);
        const changes=await nativeApprovalChanges(review.offered,offered);
        await verifyNetwork(rpc,tx,terms,cluster);
        await preflightSale(rpc,packet);
        stillConnected();
        if(changes.length){
          setReview({kind:'sale',rows,draft,offered,previous:{offers:review.offered,changes},included:packet.included,remaining:packet.remaining,expiresAt:packet.expiresAt});
          return;
        }
        refreshing=false;setCheckingSale(false);
        if(!matchesSale(null))throw Error(finishFirstNote);
        let encoded:Uint8Array,signature:string;
        if(packet.kind==='v0'){
          if(!provider.supportsV0||!provider.signVersionedTransaction)throw Error('The wallet no longer advertises v0 signing.');
          const message=packet.tx.message.serialize();
          const signed=await withWalletTimeout(()=>provider.signVersionedTransaction!(packet.tx),WALLET_SIGN_MS);
          await checkSignedV0(message,signed,wallet);
          encoded=signed.serialize();signature=signatureId(signed.signatures[0]);
        }else{
          const message=packet.tx.serializeMessage(),signed=await withWalletTimeout(()=>provider.signTransaction(packet.tx),WALLET_SIGN_MS);
          checkSigned(message,signed,wallet);
          encoded=signed.serialize();signature=signatureId(signed.signatures[0].signature!);
        }
        // Re-decode the approved bytes again; do not rely on a wallet not mutating input.
        const checked=await inspectSaleDraft(draft,rows,wallet,cluster,rpc,supportsV0);
        await verifyNetwork(rpc,checked.tx,terms,cluster);
        await preflightSale(rpc,checked);
        stillConnected();
        const next:PendingSale={kind:'sale',signature,wallet,cluster,lastValidBlockHeight:terms.lastValidBlockHeight,
          items:checked.pairs.map((item,i)=>({row:checked.included[i],evidenceHash:item.evidenceHash,summary:item.offered.summary})),remaining:checked.remaining};
        await updateSale(null,JSON.stringify(next));
        unresolved=true;setPending(next);
        await sendReviewed(rpc,encoded,signature);
        const outcome=await rpc.confirmTransaction({signature,blockhash:terms.blockhash,lastValidBlockHeight:terms.lastValidBlockHeight},'finalized');
        if(outcome.value.err){await updateSale(next,null);unresolved=false;setPending(null);throw Error('This sale packet finalized with a chain error. No sale was completed.');}
        await verifiedReceipt(next);
        unresolved=false;completed=next.items.length;
        setReview(null);await fetchScan(wallet,cluster==='devnet');
      }else{
        const tx=await inspectResale(review.draft,review.row,wallet,cluster);
        await verifyNetwork(rpc,tx,review.draft,cluster);
        await preflightResale(rpc,tx,review.draft);
        stillConnected();
        const message=tx.serializeMessage(),signed=await withWalletTimeout(()=>provider.signTransaction(tx),WALLET_SIGN_MS);
        checkSigned(message,signed,wallet);
        await verifyNetwork(rpc,tx,review.draft,cluster);
        await preflightResale(rpc,tx,review.draft);
        stillConnected();
        const encoded=signed.serialize(),signature=signatureId(signed.signatures[0].signature!);
        unresolved=true;setPending({kind:'resale',signature,cluster,lastValidBlockHeight:review.draft.lastValidBlockHeight});
        await sendReviewed(rpc,encoded,signature);
        const outcome=await rpc.confirmTransaction({signature,blockhash:review.draft.blockhash,lastValidBlockHeight:review.draft.lastValidBlockHeight},'finalized');
        if(outcome.value.err){unresolved=false;setPending(null);throw Error('This purchase finalized with a chain error.');}
        unresolved=false;setPending(null);setReview(null);setResaleDone({signature,cluster});await loadVault(cluster);
      }
    }catch(e){
      if(refreshing&&review.kind==='sale'){
        if(generation.current===t&&walletProvider.current===provider&&provider.publicKey?.toString()===wallet)setReview({...review,retry:refreshError(e)});
        return;
      }
      setReview(null);
      const prefix=completed?completed+' sale'+(completed===1?'':'s')+' finalized. ':'';
      setError(prefix+(unresolved?'A transaction may have reached '+clusterName(cluster)+'. Recheck its signature before continuing. The remaining holdings were not signed or sent.':(isWalletTimeout(e)?timeoutMessage(brand):fromErrors(e))+(completed?' Refresh the scan before reviewing the remaining holdings.':'')));
    }finally{saleLock.current=false;setBusy(false);setCheckingSale(false);}
  }
  function exportReceipts(){
    const a=document.createElement('a');const url=URL.createObjectURL(new Blob([receiptCsv(receipt)],{type:'text/csv;charset=utf-8'}));
    a.href=url;a.download='last-bid-raw-receipts.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }

  const rows=mode==='example'?examples:(scan?.rows||[]);
  // Rows from the purchase search join the loaded page rows for the question list only. A row already loaded wins.
  const boughtInfo:BoughtInfo=discovery?.mints??null;
  const pool=mode==='address'?[...rows,...(discovery?.rows??[]).filter(d=>!rows.some(r=>r.address===d.address))]:[];
  const chips=marketChips(pool,boughtInfo),activeScope=chips.some(c=>c.scope===scope)?scope:'all';
  const batchRows=mode==='address'?rankBatchCandidates(pool,activeScope,boughtInfo):[];
  const batchSelected=batchRows.filter((row,i)=>batchOn[row.address]??i<MAX_SCAN_CHECKS).slice(0,MAX_SCAN_CHECKS);
  const shown=rows.map((row,i)=>({row,i})).filter(({row})=>filter==='all'||row.status===filter).sort((a,b)=>groupFor(a.row.status)-groupFor(b.row.status));
  const showCost=shown.some(({row})=>isUInt(row.costMicros));
  const groupLabels=[mode==='devnet'?'Allowlisted test fixtures':'Matches the purchase and market checks','Still sellable','Not eligible or unverified'];
  const matches=rows.filter(x=>x.status==='eligible').length, sellable=rows.filter(x=>x.status==='sellable').length;
  const unresolved=rows.length-matches-sellable;
  const hasRows=mode==='example'?showSynthetic:scan!==null;
  const selected=rows.filter(row=>row.status==='eligible'&&picks.includes(row.address));
  function select(row:Row){
    setPicks(p=>p.includes(row.address)?p.filter(a=>a!==row.address):p.length<maxAssets?[...p,row.address]:p);
  }
  const reportHref=(r:Pick<Receipt,'cluster'|'signature'>&{source?:string},format:'csv'|'pdf'|'json')=>'/api/report?'+new URLSearchParams({cluster:r.cluster,signature:r.signature,format,...(r.source?{source:r.source}:{}),...(r.cluster==='mainnet-beta'?{currency:reportCurrency}:{})});
  const groups=new Map<string,Receipt[]>();
  for(const item of receipt){
    const key=item.cluster+'/'+item.wallet;
    groups.set(key,[...(groups.get(key)||[]),item]);
  }
  function batchReportHref(group:Receipt[],format:'csv'|'pdf'){
    const q=new URLSearchParams({cluster:group[0].cluster,format,...(group[0].cluster==='mainnet-beta'?{currency:reportCurrency}:{})});
    [...new Set(group.map(item=>item.signature))].slice(-4).forEach(signature=>q.append('signature',signature));
    return '/api/report?'+q;
  }
  const walletDisabled=busy||connecting||(cluster==='devnet'&&!config?.enabled);
  const connectButtons=<><button type="button" className="primary" disabled={walletDisabled} onClick={()=>void connect('Phantom')}><Icon name="wallet" size={16}/> Phantom</button><button type="button" className="secondary" disabled={walletDisabled} onClick={()=>void connect('Solflare')}><Icon name="wallet" size={16}/> Solflare</button><button type="button" className="secondary" disabled={walletDisabled} onClick={()=>void connect('Backpack')}><Icon name="wallet" size={16}/> Backpack</button>{busy&&!wallet&&<button type="button" className="text-button on-light" onClick={()=>void reconnect()}>Reconnect wallet</button>}</>;
  const walletStatus=wallet?<p className="wallet-status" role="status"><Icon name="wallet" size={15}/> Connected wallet: <strong>{brand} · {cut(wallet)}</strong> <button type="button" className="inline-btn" onClick={()=>void reconnect()}>Reconnect wallet</button></p>:null;
  const saved=finishState(unfinished?.wallet,wallet,Boolean(walletProvider.current));
  const recovery=exitRecovery(exit&&exit.swapSignature===unfinished?.swapSignature&&exit.receiptSignature===unfinished?.receiptSignature?exit:unfinished??{});
  function finishSale(){
    setExitNote(null);
    if(saleLock.current){fail('Your wallet is still answering a signing request. It stops waiting after one minute. Nothing new was signed.');return;}
    const record=savedExit();
    if(!record){setUnfinished(null);fail('The saved sale is no longer in this browser. Nothing was signed or sent.');return;}
    const active=exit&&exit.swapSignature===record.swapSignature&&exit.receiptSignature===record.receiptSignature?exit:{...record,saleConfirmed:false,receiptConfirmed:false};
    const next=exitRecovery(active);
    if(next.action==='check-sale'||next.action==='check-receipt'){void checkExitStatus(active,record.wallet);return;}
    if(next.action!=='sign-receipt')return;
    // A saved sale is always finished on mainnet, whichever page mode the wallet was connected in.
    if(mode!=='mainnet'){
      change('mainnet',true);
      setExit(active);
      fail('Switched to mainnet. '+finishState(record.wallet,'',false).message);
      return;
    }
    if(saved.state==='connect'||!wallet||!walletProvider.current){
      setConnectPrompt(connectWalletMessage('sign the receipt'));
      setExitNote({kind:'error',text:finishState(record.wallet,'',false).message});return;
    }
    if(saved.state==='wrong-wallet'){fail(saved.message);return;}
    void runExitFor(active);
  }
  const noteLine=(alert:boolean)=>exitNote&&<p className={'finish-note '+exitNote.kind} role={alert&&exitNote.kind==='error'?'alert':'status'}>{exitNote.text}</p>;
  const finishPanel=unfinished!==null&&<section id="finish-sale" className="shell finish-sale control-panel" aria-labelledby="finish-title">
    {recovery.action==='sign-receipt'?<h2 id="finish-title">Finish your sale: sign the receipt</h2>:<h2 id="finish-title">{recovery.title}</h2>}
    <p>{recovery.body}</p>
    {recovery.action==='sign-receipt'&&saved.state!=='ready'&&<p>{saved.message}</p>}
    {mode==='mainnet'&&walletStatus}
    {noteLine(true)}
    <div className="connect-controls">{recovery.action==='open-receipt'&&exit?.receiptSignature?
      <a className="primary" href={'/receipts?signature='+encodeURIComponent(exit.receiptSignature)}>{recovery.label}</a>:
      recovery.action==='sign-receipt'&&mode==='mainnet'&&saved.state==='connect'?connectButtons:
      recovery.action==='sign-receipt'&&mode==='mainnet'&&saved.state==='wrong-wallet'?<button type="button" className="secondary" disabled={busy} onClick={()=>void reconnect()}>Reconnect wallet</button>:
      <button type="button" className="primary" disabled={busy} onClick={finishSale}>{recovery.action==='sign-receipt'&&mode!=='mainnet'?'Open Mainnet wallet panel':recovery.label} <Icon name="arrow" size={17}/></button>}</div>
  </section>;
  const reviewCluster=review&&clusterName(review.draft.cluster);
  const exitPanel=exit&&<div className="review-packet" role="region" aria-label="Mainnet sale review">{(()=>{const e=exit.order.evidence,a=exitAnswer(e,exit.order.simulation,exit.order.market),next=exitRecovery(exit),
    presale=!exit.swapSignature,complete=next.action==='open-receipt';
    const stop=presale?orderStop(exit.order,Date.now(),true,exit.orderAt):null,blocked=presale&&a.verdict==='failed',override=presale&&['unknown','depends','burn'].includes(a.verdict);
    const gate=presale&&!!exit.changes?.material&&!changesSeen,shown=sold&&sold.signature===exit.receiptSignature?sold:null,name=target?.account===exit.row.address&&target.name?target.name:tokenName(exit.row,exit.order.market)||cut(exit.row.mint);
    const large=presale&&largeSale(e.quote.outLamports);
    const breakdown=shown?.record?finalizedReceiptBreakdown(shown.record.record):null;
    return <>
                    <SaleSteps recovery={presale?null:next} approving={approvingSale}/>
                    {walletStatus}
                    {noteLine(false)}
                    {connectPrompt&&!wallet&&<ConnectPrompt message={connectPrompt}>{connectButtons}</ConnectPrompt>}
                    {(presale||exit.order.simulation)&&<VerdictLines {...a} tone={a.verdict} certainty={presale?a.certainty:'This was the estimate before wallet approval.'}/>}
                    {presale&&<ChangesNotice changes={exit.changes} seen={changesSeen} onSeen={()=>setChangesSeen(true)}/>}
                    {presale&&<ExplainScreen e={e} source={exit.row.address} sim={exit.order.simulation} market={exit.order.market}/>}
                    <details className="verdict-details"><summary>Show exact figures and comparison details</summary>
                    <p><strong>Live Jupiter bid for the full balance</strong>, quoted {utc(e.quote.at)}. The sale is simulated again before your wallet opens. {exit.order.archived&&<a href={'/api/evidence/'+exit.order.evidenceHash} target="_blank" rel="noreferrer">Read the stored evidence</a>} <a download={'last-bid-exit-'+exit.order.evidenceHash+'.json'} href={'data:application/json,'+encodeURIComponent(JSON.stringify(e,null,2))}>Download the evidence JSON</a></p>
                    <Comparison e={e} source={exit.row.address} holder={wallet} sim={exit.order.simulation} rate={exit.order.market}/>
                    {exit.order.market&&<MarketView market={exit.order.market} verdict={a.verdict} outLamports={e.quote.outLamports}/>}</details>
                    {blocked&&stop&&<p role="status">{stop.message}</p>}
                    {large&&step==='explain'&&!blocked&&<div className="large-warning" role="alert"><p><strong>This sells your whole balance.</strong> {largeSaleWarning}</p>
                      <label className="select-row"><input type="checkbox" checked={largeAck} onChange={ev=>setLargeAck(ev.target.checked)}/> I understand this sells my whole balance, worth about {sols(e.quote.outLamports)}.</label></div>}
                    {presale&&step==='explain'&&<div className="row-actions">{blocked?<button type="button" className="secondary" disabled>Sale unavailable</button>:

                      <button type="button" className={override?'secondary':'primary'} disabled={busy||gate||(large&&!largeAck)} onClick={()=>setStep('review')}>Review sale <Icon name="arrow" size={17}/></button>}
                      <button type="button" className="text-button on-light" disabled={busy} onClick={()=>target?leaveAlone():setExit(null)}>Leave it alone</button></div>}
                    {presale&&step==='review'&&!blocked&&<ReviewSale e={e} sim={exit.order.simulation} row={exit.row} name={name} override={override} gate={gate} busy={busy} retry={!!exit.retry} onBack={()=>setStep('explain')} onGo={()=>void runExit()}/>}
                    {!presale&&!complete&&<div className="sale-state" role="status"><p><strong>{next.title}</strong></p><p>{next.body}</p>
                      <p>{exit.swapSignature&&<a href={explorer('tx',exit.swapSignature,'mainnet-beta')} target="_blank" rel="noreferrer">Sale transaction</a>}{exit.receiptSignature&&<> · <a href={explorer('tx',exit.receiptSignature,'mainnet-beta')} target="_blank" rel="noreferrer">Saved receipt</a></>} Saved in this browser until the receipt is confirmed, so a reload can finish it.</p>
                      <div className="row-actions">{next.action==='sign-receipt'?wallet===e.wallet&&activeProvider?<button type="button" className="primary" disabled={busy} onClick={()=>void runExit()}>{next.label} <Icon name="arrow" size={17}/></button>:wallet?<button type="button" className="secondary" disabled={busy} onClick={()=>void reconnect()}>Reconnect wallet</button>:connectButtons:
                        <button type="button" className="primary" disabled={busy} onClick={()=>void checkExitStatus(exit,e.wallet)}>{next.label} <Icon name="arrow" size={17}/></button>}</div></div>}
                    {complete&&<>
                      <p role="status"><Icon name="check" size={15}/> {breakdown&&breakdown.received!==null?(breakdown.closedBySwap?'Sale confirmed. Token account closed by the swap.':'Sold and closed, confirmed on Mainnet.'):'Receipt confirmed'} <a href={explorer('tx',exit.swapSignature!,'mainnet-beta')} target="_blank" rel="noreferrer">Sale</a> · <a href={explorer('tx',exit.receiptSignature!,'mainnet-beta')} target="_blank" rel="noreferrer">Receipt</a> · <a href={'/receipts?signature='+encodeURIComponent(exit.receiptSignature!)}>Open it in the receipt lookup</a>. The lookup reads finalized transactions, usually about a minute later.</p>
                      {shown?.record?<ReceiptView r={shown.record.record} evidenceOk={shown.record.evidenceOk} name={name} href={format=>reportHref({cluster:'mainnet-beta',signature:exit.receiptSignature!},format)}/>:
                        <div className="sale-state" role="status"><p>{sold?.error||'Reading what actually happened from the finalized transactions. This usually takes about a minute.'}</p><div className="row-actions"><button type="button" className="secondary" disabled={sold?.waiting} onClick={()=>setSoldTick(t=>t+1)}>Check again</button></div></div>}
                    </>}
                  </>;})()}</div>;
  const previewPanel=(preview:Preview)=><div className="review-packet preview-panel" role="region" aria-label="Live comparison, no wallet">{preview.error?<>
                    <VerdictLines headline={preview.refused?'This balance could not be checked.':'The check is unavailable.'} amount="The difference is unknown." certainty="No sale has been made." tone="none"/>
                    <p className="micro">{preview.refused?'Refusal':'Not available'}</p><p role="alert">{preview.error} {preview.refused?'Nothing was quoted for signing.':'Try again shortly. Nothing was signed or sent.'}</p></>:preview.data&&(()=>{const {terms:e,market,simulation:s}=preview.data,a=exitAnswer(e,s,market);return <>
                    <VerdictLines {...a} tone={a.verdict}/>
                    <details className="verdict-details"><summary>Show comparison details</summary>
                    <p className="micro">Quote</p>
                    <p><strong>Live Jupiter quote for the full balance</strong>, {utc(e.quote.at)}, with wallet {cut(preview.wallet)} as the taker. This check is read-only and nothing here can be signed.</p>
                    <Comparison e={e} source={preview.row.address} holder={preview.wallet} sim={s} rate={market}/>
                    <p className="micro">Simulation</p>
                    <p>{s.status==='passed'?<>Passed, unsigned, {utc(s.at)}. The token account {s.sourceClosed?'closes in the swap':'empties'}{s.solChangeLamports!=null?<> and the wallet&apos;s SOL changes by {signedSols(s.solChangeLamports)}, swap fees included</>:null}{s.feeLamports!=null?' (network fee '+sols(s.feeLamports)+')':''}. A simulation is not a fill: the price can move before a real sale.</>:
                      s.status==='failed'?<>Failed, unsigned, {utc(s.at)}: <code>{s.reason}</code>{s.logs?.length?<> · <code>{s.logs.join(' · ')}</code></>:null}. This quote would not sell as it stands.</>:<>Not run: {s.reason}</>}</p>
                    {s.status==='passed'&&<SimulationExtras s={s}/>}
                    <p className="micro">Missing evidence</p>
                    <ul className="gaps">{previewGaps(e,market,s).map(g=><li key={g}>{g}</li>)}</ul>
                    <MarketView market={market} verdict={a.verdict} outLamports={e.quote.outLamports}/>
                    <p className="fine">To sell, connect the wallet that holds this balance and review a fresh offer.</p></details>
                  </>;})()}</div>;
  return <>
    <main id="main">
      <section className="hero"><div className="shell hero-inner">
        <div className="hero-copy">
          <h1>Check a wallet before you burn anything<span>.</span></h1>
          <p className="hero-sub">Paste a public address or connect your wallet.</p>
          <form className="hero-form" onSubmit={e=>{e.preventDefault();void startCheck();}}>
            <label htmlFor="address">Public wallet address</label>
            <div className="address-row"><input ref={addressBox} id="address" value={address} onChange={e=>setAddress(e.target.value)} placeholder="Paste a Solana wallet address" spellCheck={false} autoComplete="off" maxLength={70} required aria-describedby="address-note"/><button type="submit" className="primary" disabled={busy||!!review||batchBusy}><Icon name="search" size={17}/>{busy&&mode==='address'&&!scan?'Checking…':'Check'}</button></div>
            <p className="hero-note" id="address-note">No connection or signature needed.</p>
          </form>
          <details className="hero-help"><summary>Where do I find my wallet address?</summary><p>Open your wallet app and copy the address from its Receive screen. A public address is safe to share. Never paste a seed phrase or a private key.</p></details>
          <div className="hero-actions"><button type="button" className="secondary" disabled={busy||!!review||batchBusy} onClick={()=>change('mainnet',true)}><Icon name="wallet" size={16}/> {session?.cluster==='mainnet-beta'?'Check my wallet':'Connect wallet'}</button><button ref={exampleButton} type="button" className="text-button" onClick={openExample}>Try a real example <Icon name="arrow" size={15}/></button></div>
          <p className="hero-attrib">Powered by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a></p>
        </div>
      </div></section>

      {finishPanel}
      {unfinished===null&&mode!=='mainnet'&&exit?.receiptConfirmed&&exit.receiptSignature&&<section className="shell finish-sale control-panel" aria-label="Confirmed receipt">
        <h2>Receipt confirmed</h2><a className="primary" href={'/receipts?signature='+encodeURIComponent(exit.receiptSignature)}>Open receipt lookup</a>
      </section>}
      {showRecorded&&<section id="example" className="shell example" aria-label="Recorded example">
        <div className="desk-head"><div><p className="micro section-index">RECORDED EXAMPLE · NO WALLET NEEDED</p><h2>What the check found</h2></div><button type="button" className="secondary" onClick={()=>{closeExample();exampleButton.current?.focus();}}>Close example</button></div>
        <DepositContext.Provider value={measuredPositions}><CheckResult card={{recorded:true,at:recordedCheck.scannedAt}} chips={<MarketChips chips={recordedChipList} scope={recordedScope} onSelect={setRecordedScope}/>} items={recordedItems(recordedCheck,recordedScope)} rate={recordedCheck.solUsd.micros} rateAt={recordedCheck.solUsd.at} asOf={Date.parse(recordedCheck.solUsd.at)} scope={recordedScope} tag={'Recorded check · '+teaser.date+' · '+recordedCheck.accountsLoaded+' of '+(recordedCheck.accountsTotal??recordedCheck.accountsLoaded).toLocaleString('en-US')+' accounts loaded · Unsigned'}
          rateNote={'Dollar figures use the SOL/USD rate saved with this recording ('+ratePhrase(recordedCheck.solUsd.micros)+' from '+recordedCheck.solUsd.provider+' at '+utc(recordedCheck.solUsd.at)+'), not today\'s rate.'}
          actions={<><p className="result-note">This is a recording from {teaser.date}, not a live check. It was read-only: no wallet was connected, and nothing was signed or sold. Only {recordedCheck.accountsLoaded} of {(recordedCheck.accountsTotal??recordedCheck.accountsLoaded).toLocaleString('en-US')} token accounts in the public wallet {cut(recordedCheck.wallet)} were loaded, so the rest of that wallet was not checked.</p>
            <div className="row-actions result-actions"><button type="button" className="primary" onClick={ownAddress}>Check your own wallet <Icon name="arrow" size={17}/></button></div></>}/></DepositContext.Provider>
      </section>}

      <DepositContext.Provider value={positions}>{(mode!=='example'||showSynthetic||unfinished!==null||pending||otherNative||error!=='')&&<section id="desk" className="shell desk" ref={desk} aria-labelledby="desk-title">
        <div className="desk-head"><div><p className="micro section-index">{mode==='example'?'SYNTHETIC EXAMPLE':'YOUR CHECK'}</p><h2 id="desk-title">{mode==='example'?'Synthetic portfolio':'Your wallet'}</h2></div>
          {mode!=='example'&&<button type="button" className="secondary" disabled={busy||!!review} onClick={()=>{change('example');ownAddress();}}>Start over</button>}
        </div>
                {mode==='example'&&showSynthetic&&<div className="notice"><Icon name="info" size={17}/><span><strong>Synthetic portfolio below.</strong> These holdings show every status the scanner can return. No wallet, market requests or transactions are involved.</span></div>}
        {mode==='address'&&busy&&!scan&&<Progress stage="scan" done={0} total={0}/>}
        {cluster&&<div className="control-panel wallet-panel">
          <div><span className={'chain-chip '+(cluster==='mainnet-beta'?'live':'test')}>{cluster==='mainnet-beta'?'REAL FUNDS / MAINNET':'TEST FIXTURES / DEVNET'}</span><h3>{clusterName(cluster)} wallet</h3></div>
          <p>{cluster==='mainnet-beta'?'Mainnet uses real tokens and SOL. Review exactly which accounts will close, the payout, and fees before authorizing anything in your wallet.':'Allowlisted test tokens only. Market and purchase checks are deliberately skipped. No mainnet funds move here.'}</p>
          {configurationBusy?<p role="status">Checking transaction availability…</p>:!config?.enabled&&<p className="wallet-warning" role="status">{cluster==='mainnet-beta'?'Last Bid program sales are not live on mainnet. You can still sell a balance with a buyer through Jupiter and get an on-chain receipt.':'This network is not configured for Last Bid transactions. You can still use the read-only vault or scan an address.'}</p>}
          {target&&!exit?.swapSignature&&<section className="journey-banner" aria-label="Your earlier check"><p className="micro">YOUR EARLIER CHECK · NOTHING HAS MOVED</p>
            <p><strong>{target.name??cut(target.mint)}</strong> · account {cut(target.account)} · {units(target.amount,target.decimals)}</p>
            <p>{target.headline}{target.detail?' '+target.detail:''}</p>
            {!exit&&<button type="button" className="text-button on-light" disabled={busy} onClick={()=>leaveAlone()}>Leave it alone</button>}</section>}
          {reviewFocus&&!wallet&&<ConnectPrompt message={'Connect the wallet that holds '+(target?.name??(target?cut(target.mint):'this balance'))+' to review this sale. You can stop here: nothing has moved and nothing is signed.'}/>}
          {connectPrompt&&!wallet&&!exit&&<ConnectPrompt message={connectPrompt}/>}
          {reclaimOwner&&reclaimOwner!==wallet&&<ConnectPrompt message={(wallet?'Disconnect '+cut(wallet)+' first. ':'')+'Connect '+cut(reclaimOwner)+' to review how much SOL you can get back while keeping your tokens.'}/>}
          {reviewFocus&&wallet&&(!scan||scan.wallet!==wallet)&&<p role="status">{busy?'Loading this wallet\u2019s balances. The one you chose opens when they are ready.':'This wallet\u2019s balances are not loaded yet. Choose Check holdings, and the balance you chose opens when they load.'}</p>}
          {reviewNote&&<p role="status">{reviewNote}</p>}
          <div className="connect-controls">{wallet?<><span className="wallet-label"><Icon name="wallet"/> {brand} · {cut(wallet)}</span><button type="button" className="secondary" disabled={busy||!!review} onClick={()=>void fetchScan(wallet,cluster==='devnet')}><Icon name="refresh" size={15}/> {cluster==='devnet'?'Check test tokens':'Check holdings'}</button><button type="button" className="text-button on-light" disabled={busy||!!review} onClick={()=>void endWallet()}>Disconnect</button></>:connectButtons}</div>
        </div>}
        {cluster&&<p className="transaction-note">Last Bid program sales and burn-and-close transactions create on-chain disposal receipts. Jupiter sales require a second approval to create the receipt. <a href="/receipts">Look up a receipt or export a year-end packet.</a> Records are not tax advice.</p>}
        {mode==='mainnet'&&burnDone&&<div className="notice" role="status"><Icon name="check" size={17}/><div><strong>Burn receipt verified</strong>
          <p>{cut(burnDone.mint)} · {sols(burnDone.depositReturnedLamports)} deposit returned · {sols(burnDone.burn.feeLamports)} network fee</p>
          <p>Finalized wallet change after fees {signedSols(burnDone.netSolChangeLamports)}. <a href={'/receipts?signature='+encodeURIComponent(burnDone.signature)}>View disposal receipt &amp; exports</a></p></div></div>}
        {burn?.kind==='pending'&&<div className="notice" role="status"><Icon name="external" size={17}/><span>{burn.status} Expected after fees {signedSols(burn.intent.expectedNet)}. <a href={explorer('tx',burn.intent.signature,'mainnet-beta')} target="_blank" rel="noreferrer">View burn signature</a>. <button type="button" className="inline-btn" disabled={busy} onClick={()=>setBurnTick(t=>t+1)}>Check burn status</button></span></div>}
        {burn?.kind==='failed'&&<div className="notice warning" role="alert"><Icon name="info" size={17}/><span>{burn.error}</span></div>}
        {error&&<div className="notice warning" role="alert"><Icon name="info" size={17}/><span>{error}</span></div>}
        {mode==='address'&&reviewNote&&<div className="notice" role="status"><Icon name="check" size={17}/><span>{reviewNote}</span></div>}
        {otherNative&&<div className="notice" role="status">A sale is pending on another wallet or network. Disconnect to check its status without signing.</div>}
        {pending&&<div className="notice" role="status"><Icon name="external" size={17}/><span>{pending.kind==='sale'&&<>Sale for {cut(pending.wallet)} · </>}<a href={explorer('tx',pending.signature,pending.cluster)} target="_blank" rel="noreferrer">Check {clusterName(pending.cluster)} transaction</a>. The remaining holdings were not signed or sent. <button className="inline-btn" type="button" disabled={busy} onClick={()=>void recheck()}>Recheck finalization</button></span></div>}
        {unreviewed&&unreviewed.wallet===wallet&&unreviewed.cluster===cluster&&<div className="notice" role="status"><Icon name="info" size={17}/><span>{unreviewed.rows.length} {unreviewed.rows.length===1?'holding was':'holdings were'} not signed or sent. <button className="inline-btn" type="button" disabled={busy||!!pending||!!review} onClick={()=>void prepare(unreviewed.rows)}>Review remaining holdings with fresh evidence</button></span></div>}
        {resaleDone&&<div className="notice" role="status"><Icon name="check" size={17}/><span>Vault purchase finalized on {clusterName(resaleDone.cluster)}. <a href={explorer('tx',resaleDone.signature,resaleDone.cluster)} target="_blank" rel="noreferrer">View transaction</a>.</span></div>}
        {mode==='mainnet'&&exit&&!rows.some(r=>r.address===exit.row.address)&&<div className="table-card"><div className="table-head"><div><h3>{exit.receiptConfirmed?'Receipt confirmed':'Unfinished transaction'}</h3><p>Account {cut(exit.row.address)} · {cut(exit.row.mint)}</p></div></div>{exitPanel}</div>}
        {busy&&!review&&!pending&&mode!=='address'&&<p role="status" className="loading">Checking evidence…</p>}
        {depositOwner&&<section aria-label="Token-account deposits" className="control-panel">
          {deposits?<><p><strong>{depositLine(deposits,depositRate)}</strong></p>
            <p className="fine">{deposits.accountsWithSurplus.toLocaleString('en-US')} accounts above minimum, before fees. Eligibility is checked in simulation. {deposits.nativeAccounts>0&&plural(deposits.nativeAccounts,'wrapped SOL account omitted.','wrapped SOL accounts omitted.')}</p>
            {mode==='address'&&BigInt(deposits.surplusLamports)>0n&&<div className="connect-controls">
              <button type="button" className="secondary" disabled={busy||!!pending||!!review} onClick={()=>{change('mainnet',true);setReclaimOwner(depositOwner);}}>Get SOL back and keep my tokens</button>
            </div>}</>:
            <p role="status">{depositRead?'Wallet-wide deposits unavailable. This does not change the sale comparison.':'Checking token-account deposits.'}</p>}
          <ReclaimPanel key={depositOwner} owner={depositOwner} summary={deposits} canAct={canReclaim(depositOwner,wallet,cluster,scan?.mode)}
            openReview={reclaimOwner===depositOwner&&reclaimOwner===wallet} onOpened={()=>setReclaimOwner('')}
            provider={activeProvider} registered={connected?.registered} isCurrent={()=>!!activeProvider&&walletProvider.current===activeProvider&&activeProvider.publicKey?.toString()===depositOwner}
            disabled={busy||!!pending||!!review||!!exit||!!reviewFocus||unfinished?.wallet===wallet||!!reclaimOwner&&reclaimOwner!==wallet} lock={saleLock} setBusy={setBusy} brand={brand} refresh={()=>setRefreshDeposits(n=>n+1)}/>
        </section>}
        {mode==='address'&&scan&&<ScanBatchPanel candidates={batchRows} loaded={pool.length} pool={pool} scope={activeScope} chips={chips} bought={boughtInfo} onScope={next=>{if(batchBusy)return;setScope(next);setBatchOn({});setScanBatch(null);}} discovery={discovery} discoveryBusy={discoveryBusy} discoveryError={discoveryError} onDiscover={()=>void findBought()} scanned={scan} selected={batchSelected.map(row=>row.address)} toggle={(address,on)=>setBatchOn(all=>({...all,[address]:on}))} batch={scanBatch} checks={holderChecks} running={batchBusy} disabled={busy||previewBusy} start={()=>void checkScan(batchSelected,scan.wallet,activeScope)} stop={()=>{activePreview.current?.abort();setBatchBusy(false);setScanBatch(previous=>previous&&{...previous,stopped:true});}} onReview={reviewBalance}/>}
        {hasRows&&<>
          <div className="stats">
            <div className="stat"><span><i className="dot green"/> {mode==='devnet'?'Test fixtures':'Worth a look first'}</span><strong>{matches}</strong><small>{mode==='devnet'?'Allowlisted devnet holdings':'Within the reviewed sources'}</small></div>
            <div className="stat"><span><i className="dot blue"/> Has a buyer</span><strong>{sellable}</strong><small>A buyer was found for the whole balance</small></div>
            <div className="stat"><span><i className="dot amber"/> Other outcomes</span><strong>{unresolved}</strong><small>Unverified, ineligible or blocked</small></div>
          </div>
          <div className="table-card" data-no-cost={!showCost||undefined}><div className="table-head"><div><h3>Wallet holdings <span>{rows.length}</span></h3><p>{mode==='example'?'Example portfolio':scan?.wallet&&cut(scan.wallet)}</p></div><label className="filter-label">Filter <select value={filter} onChange={e=>setFilter(e.target.value as 'all'|Status)}><option value="all">All statuses</option>{statusOrder.map(s=><option key={s} value={s}>{statusLabel[s]}</option>)}</select></label></div>
            {!showCost&&<style>{`
              @media not all and (max-width:470px){[data-no-cost] :is(.table-columns,.holding-row){grid-template-columns:minmax(0,1.3fr) minmax(0,.75fr) minmax(145px,.8fr) 17px}}
              [data-no-cost] .table-columns span:nth-child(3){display:block}
            `}</style>}
            <div className="table-columns micro" aria-hidden="true"><span>Token</span><span>Holding</span>{showCost&&<span>What you paid</span>}<span>Market status</span><span/></div>
            {shown.length===0&&<div className="empty"><Icon name="box"/><p>{rows.length?'No holdings match this filter.':'No positive-balance holdings were returned.'}</p></div>}
            {shown.map(({row,i},index)=>{
              const key=row.address||row.mint,expanded=open===key;
              const group=groupFor(row.status), previous=shown[index-1], first=!previous||groupFor(previous.row.status)!==group;
              const checked=holderChecks[row.address],order=exit?.row.address===row.address?exit.order:null;
              const name=tokenName(row,checked?.data?.market??order?.market);
              return <div className="holding" key={key}>
                {first&&<h4 className="holding-group">{groupLabels[group]}</h4>}
                <button className="holding-row" aria-expanded={expanded} type="button" onClick={()=>setOpen(expanded?null:key)}>
                  <span className="token-name"><i className={'token-icon '+colors[i%colors.length]}>{name?.slice(0,1)||row.mint.slice(0,2)}</i><span><strong>{name??cut(row.mint)}</strong><small>{name?cut(row.mint):cut(row.address)}</small></span></span>
                  <span className="quantity">{units(row.amount,row.decimals)}</span>{showCost&&<span className="quantity cost">{money(row.costMicros)}</span>}
                  <span className={'pill '+row.status}><i/> {mode==='devnet'&&row.status==='eligible'?'Test fixture':statusLabel[row.status]}</span><span className={expanded?'rotate toggle':'toggle'}><Icon name="chevron" size={15}/></span>
                </button>
                {expanded&&<div>{(mode==='example'||mode==='devnet')&&<Evidence row={row} mode={mode} history={scan?.history?.sources}/>}
                  {mode==='address'&&checked&&previewPanel(checked)}
                  {depositOwner&&!order&&!checked?.data&&<div className="row-actions"><KeepLine source={row.address}/></div>}
                  {mode==='address'&&isUInt(row.quote.outLamports)&&<div className="row-actions"><button type="button" className="primary" disabled={busy||previewBusy||batchBusy} onClick={()=>void previewExit(row)}>{previewBusy?'Checking…':'Check the last bid (no wallet)'} <Icon name="arrow" size={17}/></button></div>}
                  {order&&exitPanel}
                  {(mode==='address'||mode==='mainnet')&&scan?.mode==='mainnet-readonly'&&<div className="row-actions"><button type="button" className="secondary" disabled={busy||marketBusy} onClick={()=>void readMarket(row)}>{marketBusy&&!marketRead?'Reading…':'Compare the market price and what you paid'}</button></div>}
                  {marketRead?.source===row.address&&<MarketEvidence read={marketRead} row={row} check={checked?.data?{quote:checked.data.terms.quote,market:checked.data.market}:order?.market?{quote:order.evidence.quote,market:order.market}:undefined}/>} {mode!=='example'&&mode!=='devnet'&&row.status==='sellable'&&<div className="row-actions"><a className="secondary" href={'https://jup.ag/swap/'+encodeURIComponent(row.mint)+'-SOL'} target="_blank" rel="noreferrer">Review on Jupiter <Icon name="external" size={14}/></a></div>}
                  {mode==='mainnet'&&wallet&&isUInt(row.quote.outLamports)&&exit?.row.address!==row.address&&<div className="row-actions"><button type="button" className="primary" disabled={busy||!!review||!!pending||burnPending?.source===row.address||(!!exit?.swapSignature&&!exit.receiptConfirmed)} onClick={()=>void prepareExit(row)}>Check the last bid <Icon name="arrow" size={17}/></button></div>}
                  {mode==='mainnet'&&wallet&&<div className="row-actions"><button type="button" className="secondary" disabled={busy||!!review||!!pending||!!burnPending||(!!exit?.swapSignature&&!exit.receiptConfirmed)} onClick={()=>void prepareBurn(row)}>Review burn and close</button></div>}
                  {(mode==='address'||mode==='mainnet')&&<details className="technical-evidence"><summary>Technical scan evidence</summary><Evidence row={row} mode={mode} history={scan?.history?.sources}/></details>}
                  {cluster&&config?.enabled&&row.status==='eligible'&&<div className="row-actions">
                  <button type="button" disabled={busy||!wallet||!!review||!!pending} className="primary" onClick={()=>void prepare([row])}>Review this sale <Icon name="arrow" size={17}/></button>
                  <label className="select-row"><input aria-label={'Select holding '+cut(row.mint)} type="checkbox" checked={picks.includes(row.address)} disabled={busy||!wallet||!!review||!!pending||(!picks.includes(row.address)&&picks.length>=maxAssets)} onChange={()=>select(row)}/> Select for batch</label>
                  <button type="button" className="text-button on-light" onClick={()=>void copyAction(row,cluster)}>Copy Action link</button>
                  <a className="text-button on-light" href={actionPath(row,cluster)} target="_blank" rel="noreferrer">Action metadata <Icon name="external" size={12}/></a>
                </div>}</div>}
              </div>;
            })}
            {copiedAction&&<p role="status" className="transaction-note">{copiedAction}</p>}
            {cluster&&config?.enabled&&selected.length>0&&<div className="transaction-note"><strong>Burning destroys the token. Selling it creates a sale record.</strong> <a href="#tax-note">Not tax advice</a></div>}
            {cluster&&config?.enabled&&selected.length>0&&<div className="batch-strip"><span><strong>{selected.length} selected</strong> of {maxAssets} allowed per review</span><div><button className="secondary" type="button" disabled={busy||!!review} onClick={()=>setPicks([])}>Clear</button><button type="button" className="primary" disabled={busy||!!review||!!pending} onClick={()=>void prepare(selected)}>Review {selected.length} {selected.length===1?'sale':'sales'} <Icon name="arrow" size={17}/></button></div></div>}
            {scan?.nextCursor&&<div className="pagination-strip"><span>{rows.length}{Number.isSafeInteger(scan.tokenAccounts)?' of '+scan.tokenAccounts:''} accounts loaded</span><button type="button" className="secondary" disabled={busy||batchBusy||!!review} onClick={()=>void fetchScan(scan.wallet,scan.mode==='devnet',scan.nextCursor!)}>{busy?'Loading…':'Load more holdings'}</button></div>}
            {scan?.notes?.length?<div className="scan-notes">{scan.notes.map((n,i)=><p key={i}>{n}</p>)}</div>:null}
            <div className="table-foot"><span>Data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a> {mode==='example'?'in live mode':''}</span><span><Icon name="shield" size={14}/> {cluster==='devnet'?'DEVNET TEST ONLY':cluster==='mainnet-beta'?'EXPLICIT MAINNET REVIEW':'READ-ONLY'}</span></div>
          </div>
        </>}
        {cluster==='devnet'&&<section id="vault" className="vault table-card" aria-labelledby="vault-title"><div className="table-head"><div><h3 id="vault-title">{clusterName(cluster)} custody vault</h3><p>Read the inventory without a wallet. Each holding has its own 30-day resale hold. Last Bid excludes prior sellers from purchase review.</p></div><button type="button" className="secondary" disabled={vaultBusy} onClick={()=>void loadVault()}>{vaultBusy?'Reading…':'Read vault'}</button></div>
          {vaultError&&<p className="vault-note" role="status">{vaultError}</p>}
          {vault&&vault.mode===cluster&&<div className="vault-note"><p role="status"><a href={explorer('address',vault.programId,cluster)} target="_blank" rel="noreferrer">Verify the {clusterName(cluster)} program <Icon name="external" size={13}/></a> · {resaleClosed?'Resale closed':'Posted price '+sols(vault.resalePriceLamports)}{isUInt(vault.totalSales)?' · '+BigInt(vault.totalSales).toLocaleString('en-US')+' completed sales':''}{vault.paused?' · Sales paused':''}</p>
            {vault.vault.some(x=>x.amount!=='0')?<ul className="vault-items">{vault.vault.filter(x=>x.amount!=='0').map(x=>{
              const opensAt=resaleAvailableTime(x.resaleAvailableAt);
              const holdComplete=opensAt!==null&&opensAt<=vaultClock;
              return <li key={x.address}>
                <span><a href={explorer('address',x.address,cluster)} target="_blank" rel="noreferrer">{cut(x.mint)}</a> · {x.amount} raw units<br/>
                  {opensAt===null?<span>Resale hold could not be verified.</span>:!holdComplete?<span><strong>Resale is on hold.</strong> Hold ends <time dateTime={x.resaleAvailableAt!}>{new Date(opensAt).toISOString().slice(0,19).replace('T',' ')} UTC</time>.</span>:<span>{resaleClosed?'The hold has ended.':vault.paused?'The hold elapsed. Resale is paused.':'Purchase reviews are open.'}</span>}
                </span>
                <button type="button" className="secondary" disabled={!wallet||!config?.enabled||vault.paused||resaleClosed||!holdComplete||busy||!!review||!!pending} onClick={()=>void prepareResale(x)}>Review purchase</button>
              </li>;
            })}</ul>:<p>No positive vault balances found.</p>}
          </div>}
        </section>}
        {receipt.length>0&&<section className="receipt table-card" aria-labelledby="receipt-title"><div className="table-head"><div><h3 id="receipt-title">Finalized receipts</h3><p>Only matching on-chain sale events appear here. Devnet receipts are tests.</p></div><div className="receipt-actions"><button className="secondary" type="button" onClick={exportReceipts}><Icon name="file" size={17}/> Raw CSV</button><button className="secondary" type="button" onClick={()=>window.print()}>Print view</button></div></div>
          {[...groups.values()].filter(group=>group.length>1).map(group=><article key={group[0].cluster+'/'+group[0].wallet}><strong>Latest {Math.min(4,new Set(group.map(item=>item.signature)).size)} finalized transaction(s) · {clusterName(group[0].cluster)} · {cut(group[0].wallet)}</strong><div className="report-actions"><a className="secondary" download href={batchReportHref(group,'csv')}>Combined disposal CSV</a><a className="secondary" download href={batchReportHref(group,'pdf')}>Combined PDF</a></div></article>)}
          {receipt.map(r=><article key={r.signature+':'+r.source}><p><span className="pill eligible"><i/> Sold</span> <strong>{cut(r.mint)}</strong> · {clusterName(r.cluster)} · {units(r.amount,r.decimals)} units · {r.finalizedAt}</p><p>Sale price {sols(r.summary.priceLamports)} · rent returned {sols(r.summary.rentRefundLamports)} · program charge {sols(r.summary.feeLamports)} · {receipt.some(x=>x.signature===r.signature&&x.source!==r.source)?'allocated network fee':'network fee'} {sols(r.summary.networkFeeLamports)}</p><p className="hash">Evidence hash: <a href={'/api/evidence/'+r.evidenceHash} target="_blank" rel="noreferrer">{r.evidenceHash}</a></p><a href={explorer('tx',r.signature,r.cluster)} target="_blank" rel="noreferrer">View on Solana Explorer <Icon name="external" size={14}/></a>
            <div className="report-actions"><a className="secondary" href={reportHref(r,'csv')} download>Disposal record CSV</a><a className="secondary" href={reportHref(r,'pdf')} download>Disposal PDF</a><a className="secondary" href={reportHref(r,'json')} target="_blank" rel="noreferrer">Evidence package</a></div><ReportPreview signature={r.signature} source={r.source} cluster={r.cluster} currency={reportCurrency}/>
          </article>)}
        </section>}
      </section>}</DepositContext.Provider>

      {devnetEnabled&&<section className="shell developer-wrap"><details className="developer-tools" open={mode==='devnet'||undefined}><summary>Developer</summary><div className="connect-controls"><button type="button" className="secondary" aria-pressed={mode==='devnet'} disabled={busy||!!review} onClick={()=>change('devnet',true)}>Devnet</button>
        <button type="button" className="secondary" aria-expanded={mode==='example'&&showSynthetic} onClick={()=>{if(mode!=='example')change('example');setShowSynthetic(value=>mode!=='example'||!value);toDesk();}}>Synthetic portfolio</button></div></details></section>}
    </main>
    <dialog ref={burnDialog} aria-labelledby="burn-review-title" onCancel={e=>{e.preventDefault();if(!saleLock.current)setBurnReview(null);}}>
      {burnReview&&<div className="dialog-content">
        <h2 id="burn-review-title">Review burn and close</h2>
        {burnReview.previous&&<p role="alert">The amounts changed. Previously, the deposit was {sols(burnReview.previous.accountDepositLamports)} and the fee was {sols(burnReview.previous.burnFeeLamports)}, leaving {signedSols(BigInt(burnReview.previous.accountDepositLamports)-BigInt(burnReview.previous.burnFeeLamports))}. Review the new amounts below.</p>}
        <p className="mainnet-warning"><strong>This is irreversible.</strong> You will permanently destroy the full balance and close its token account on Mainnet.</p>
        <dl>
          <div><dt>Token</dt><dd><TokenLabel row={burnReview.row} market={burnReview.order.market}/></dd></div>
          <div><dt>Full balance</dt><dd>{burnAmount??'Could not verify the full balance'}</dd></div>
          <div><dt>Expected account deposit returned</dt><dd>{sols(burnReview.order.accountDepositLamports)}</dd></div>
          <div><dt>Estimated network fee</dt><dd>{sols(burnReview.order.burnFeeLamports)}</dd></div>
          <div className="net"><dt>Expected wallet change after fees</dt><dd>{signedSols(BigInt(burnReview.order.accountDepositLamports)-BigInt(burnReview.order.burnFeeLamports))}</dd></div>
        </dl>
        <p className="fine">A network fee can apply even if the burn fails. One wallet approval covers the burn, account closure and receipt.</p>
        {burnReview.sendError?<><p role="alert">The relay did not confirm submission. {burnReview.sendError}</p>
          {burn&&<p role="status">{burn.kind==='pending'?burn.status:burn.kind==='failed'?burn.error:'Burn receipt verified'}</p>}
          <div className="row-actions"><button type="button" className="secondary" onClick={()=>setBurnReview(null)}>Close</button>
            {burnPending&&<button type="button" className="primary" onClick={()=>setBurnTick(t=>t+1)}>Check burn status</button>}</div>
        </>:<>
          {burnReview.retry&&!busy&&<p role="alert">{burnReview.retry}</p>}
          <div className="row-actions"><button type="button" className="secondary" autoFocus disabled={busy} onClick={()=>setBurnReview(null)}>Cancel</button>
            <button type="button" className="primary" disabled={busy||!burnAmount} onClick={()=>void burnHolding()}>{checkingBurn?'Checking the latest amounts…':busy?'Checking burn…':burnReview.retry?'Try again':'Approve burn in wallet'}</button></div>
        </>}
      </div>}
    </dialog>
    <dialog ref={dialog} onCancel={e=>{e.preventDefault();if(!saleLock.current)setReview(null);}}>
      {review&&<div className="dialog-content"><div className="dialog-top"><p className="micro">{reviewCluster} / TRANSACTION REVIEW</p><button className="icon-btn" type="button" aria-label="Close review" disabled={busy} onClick={()=>setReview(null)}><Icon name="close"/></button></div>
        {review.draft.cluster==='mainnet-beta'&&<p className="mainnet-warning"><strong>Real funds.</strong> A finalized transaction cannot be undone. The network can charge its fee even if the transfer fails.</p>}
        {review.kind==='sale'?<><h2>{review.included.length===1?'Review this sale':'Review '+review.included.length+' sales'}</h2><p>Each sale transfers the full balance of the selected token account to Last Bid and closes the emptied account. It does not burn your tokens.</p>
          {review.previous&&<div role="alert"><strong>The sale changed. Review the new evidence and figures below before approving.</strong>
            {review.previous.changes.map(change=><p key={change}>{change}</p>)}
            {review.previous.offers.map(o=><p key={o.source}>Previously for {cut(o.mint)} · Price {sols(o.summary.priceLamports)}, rent {sols(o.summary.rentRefundLamports)}, maximum charge {sols(o.summary.feeLamports)}, network fee {sols(o.summary.networkFeeLamports)}, minimum net {sols(net(o.summary))}. <a href={'/api/evidence/'+o.evidenceHash} target="_blank" rel="noreferrer">Previous evidence</a></p>)}</div>}
          {review.retry&&!busy&&<p role="alert">{review.retry}</p>}
          {review.offered.map((offer,i)=><div className="review-packet" key={offer.source}><p><strong>{i+1}. {units(offer.amount,review.included[i].decimals)} units · {cut(offer.mint)}</strong><br/><code>Account {cut(offer.source)}</code> · <a href={'/api/evidence/'+offer.evidenceHash} target="_blank" rel="noreferrer">Review evidence</a></p>
          <dl><div><dt>Sale price</dt><dd>{sols(offer.summary.priceLamports)}</dd></div><div><dt>Rent returned to you</dt><dd>{sols(offer.summary.rentRefundLamports)}</dd></div><div><dt>Maximum program charge</dt><dd>{sols(offer.summary.feeLamports)}</dd></div><div><dt>{review.draft.packet?'Allocated network fee':'Network fee'}</dt><dd>{sols(offer.summary.networkFeeLamports)}</dd></div><div className="net"><dt>Estimated minimum net</dt><dd>{sols(net(offer.summary))}</dd></div></dl></div>)}
          {review.included.length>1&&<p><strong>Estimated minimum total: {sols(review.offered.reduce((sum,o)=>sum+net(o.summary),0n))}.</strong> One wallet approval, one atomic transaction. Either every included sale completes or none does.</p>}
          {review.remaining.length>0&&<p><strong>{review.remaining.length} not included.</strong> Those holdings will not be signed or sent. After this sale finalizes, review them separately with fresh evidence.</p>}
        </>:<><h2>Review vault purchase</h2><p>You will receive {review.draft.amount} raw units of {cut(review.draft.mint)} from the public vault. The program rejects changes in listed balance or price.</p>
          <dl><div><dt>Purchase price</dt><dd>{sols(review.draft.summary.priceLamports)}</dd></div><div><dt>New token-account rent, if needed</dt><dd>{sols(review.draft.summary.buyerAtaRentLamports)}</dd></div><div><dt>Network fee</dt><dd>{sols(review.draft.summary.networkFeeLamports)}</dd></div><div className="net"><dt>Estimated maximum cost</dt><dd>{sols(BigInt(review.draft.summary.priceLamports)+BigInt(review.draft.summary.buyerAtaRentLamports)+BigInt(review.draft.summary.networkFeeLamports))}</dd></div></dl>
        </>}
        <button type="button" className="primary" disabled={busy} onClick={()=>void submit()}>{checkingSale?'Checking the latest amounts…':busy?'Verifying '+reviewCluster+'…':review.kind==='sale'&&review.retry?'Try again':'Approve in wallet on '+reviewCluster} <Icon name="arrow" size={16}/></button>
        <p className="fine">{review.draft.cluster==='devnet'?'Devnet only. No mainnet funds move.':'Nothing is sent until you approve this exact review in your wallet.'}</p>
      </div>}
    </dialog>
  </>;
}
