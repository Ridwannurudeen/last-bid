// The consumer journey from a read-only result to a sale and a receipt. Pure functions only: nothing here
// fetches, signs or stores anything, so each rule can be tested without a browser or a wallet.
import {cut,units,exitAnswer,exitComparison,exitMarketReasons,isUInt,marketReasonText,providerLabel,shownVerdict,simulatedAdvantage,sols} from './model.ts';
import type {ExitMarket,ExitTerms,SimulationView} from './model.ts';

const SIGNATURE=/^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const HASH=/^[a-f0-9]{64}$/;
const SIGNED_INT=/^-?\d{1,20}$/;

// ---------------------------------------------------------------------------------------------
// 1. The balance the user chose, carried into the sale flow.
// ---------------------------------------------------------------------------------------------

export type Snapshot={out:string;min:string|null;fee:string;closeFee:string;deposit:string|null;feesComplete:boolean;
  sim:SimulationView['status'];sourceClosed:boolean;advantage:bigint|null;verdict:string};
export type ReviewTarget={account:string;mint:string;amount:string;decimals:number;owner:string;name:string|null;checkedAt:string|null;
  headline:string;detail:string;preview:Snapshot|null};

export function snapshot(terms:ExitTerms,sim:SimulationView|undefined):Snapshot{
  const verdict=shownVerdict(terms,sim),c=exitComparison(terms);
  const observed=sim?simulatedAdvantage(terms,sim):null;
  return {out:terms.quote.outLamports,min:terms.quote.minOutLamports,fee:terms.quote.networkFeeLamports,closeFee:terms.closeFeeLamports,
    deposit:isUInt(terms.accountDepositLamports)?terms.accountDepositLamports:null,feesComplete:terms.quote.feesComplete,
    sim:sim?.status??'unavailable',sourceClosed:sim?.sourceClosed===true,advantage:observed??(c.verdict==='unknown'?null:c.advantage),verdict};
}

export function reviewTarget(x:{account:string;mint:string;amount:string;decimals:number;owner:string;name?:string|null;
  check?:{terms:ExitTerms&{quote:{at?:string}};simulation:SimulationView&{at?:string};market?:ExitMarket|null}|null}):ReviewTarget{
  const a=x.check?exitAnswer(x.check.terms,x.check.simulation,x.check.market):null;
  return {account:x.account,mint:x.mint,amount:x.amount,decimals:x.decimals,owner:x.owner,name:x.name??null,
    checkedAt:x.check?.simulation.at??x.check?.terms.quote.at??null,headline:a?.headline??'This balance was checked without a wallet.',
    detail:a?.amount??'',preview:x.check?snapshot(x.check.terms,x.check.simulation):null};
}

export type SourceStop={code:'wallet'|'missing'|'account'|'mint'|'amount';message:string};
// The connected wallet must be the owner of the balance that was checked, and the account must still hold exactly that balance.
export function verifySource(target:Pick<ReviewTarget,'account'|'mint'|'amount'|'owner'>&{decimals?:number},connected:string,row:{address:string;mint:string;amount:string}|null|undefined):{ok:true}|({ok:false}&SourceStop){
  if(connected!==target.owner)return {ok:false,code:'wallet',message:'This balance belongs to wallet '+cut(target.owner)+', but wallet '+cut(connected)+' is connected. Disconnect and connect the wallet that holds it. Nothing was prepared or signed.'};
  if(!row)return {ok:false,code:'missing',message:'That account is not among the accounts loaded for this wallet. Choose Load more holdings, or check that this is the wallet that holds it. Nothing was prepared or signed.'};
  if(row.address!==target.account)return {ok:false,code:'account',message:'The account that was checked is not the one that was found. Nothing was prepared or signed.'};
  if(row.mint!==target.mint)return {ok:false,code:'mint',message:'The token in this account is no longer the one that was checked. Nothing was prepared or signed.'};
  if(row.amount!==target.amount)return {ok:false,code:'amount',message:'The balance in this account changed since it was checked ('+units(target.amount,target.decimals??0)+' became '+units(row.amount,target.decimals??0)+'). The earlier decision does not apply to the new amount. Check this balance again. Nothing was prepared or signed.'};
  return {ok:true};
}
// The fresh order must be for exactly the wallet, account, mint and amount that were chosen.
export function orderMatches(evidence:{wallet?:unknown;source?:unknown;mint?:unknown;amount?:unknown}|null|undefined,want:{owner:string;account:string;mint:string;amount:string}){
  return !!evidence&&evidence.wallet===want.owner&&evidence.source===want.account&&evidence.mint===want.mint&&evidence.amount===want.amount;
}

// ---------------------------------------------------------------------------------------------
// 2. What changed between the preview and the fresh order.
// ---------------------------------------------------------------------------------------------

export type Change={label:string;before:string;after:string;material:boolean};
const lam=(x:string|null)=>x===null?'not stated':sols(x);
const adv=(x:bigint|null)=>x===null?'unknown':(x>0n?'+':'')+sols(x);
const word:Record<string,string>={sell:'Selling ahead',burn:'Burning ahead',tie:'A tie',depends:'The final price could change the answer',failed:'The sale failed simulation',unknown:'No clear answer'};
const simWord={passed:'Passed',failed:'Failed',unavailable:'Not available'} as const;
const abs=(x:bigint)=>x<0n?-x:x;
// A change is material when it can change the decision: the answer, the simulation, the deposit, whether fees are complete,
// the account closing in the swap, a minimum appearing or vanishing, a quote that moved 2% or more, or a margin that moved 10% or more.
export function compareSnapshots(before:Snapshot,after:Snapshot):{changes:Change[];material:boolean}{
  const changes:Change[]=[];
  const add=(label:string,b:string,a:string,material:boolean)=>changes.push({label,before:b,after:a,material});
  if(before.verdict!==after.verdict)add('Answer',word[before.verdict]??before.verdict,word[after.verdict]??after.verdict,true);
  if(before.sim!==after.sim)add('Simulation',simWord[before.sim],simWord[after.sim],true);
  if(before.out!==after.out){
    const d=abs(BigInt(after.out)-BigInt(before.out)),base=BigInt(before.out);
    add('Quoted proceeds',lam(before.out),lam(after.out),base===0n||d*50n>=base);
  }
  if(before.min!==after.min)add('Lowest you\'d receive',lam(before.min),lam(after.min),before.min===null||after.min===null||abs(BigInt(after.min)-BigInt(before.min))*50n>=BigInt(before.min||'1'));
  if(before.fee!==after.fee)add('Swap fees',lam(before.fee),lam(after.fee),false);
  if(before.closeFee!==after.closeFee)add('Receipt fee',lam(before.closeFee),lam(after.closeFee),false);
  if(before.deposit!==after.deposit)add('Account deposit',lam(before.deposit),lam(after.deposit),true);
  if(before.feesComplete!==after.feesComplete)add('Fees stated',before.feesComplete?'Complete':'Incomplete',after.feesComplete?'Complete':'Incomplete',true);
  if(before.sourceClosed!==after.sourceClosed)add('Account closes in the swap',before.sourceClosed?'Yes':'No',after.sourceClosed?'Yes':'No',true);
  if(before.advantage!==after.advantage){
    const b=before.advantage,a=after.advantage;
    add('Selling vs burning',adv(b),adv(a),b===null||a===null||b===0n||abs(a-b)*10n>=abs(b));
  }
  return {changes,material:changes.some(c=>c.material)};
}

export function approvalChanges(before:Snapshot,after:Snapshot,prior?:SimulationView,next?:SimulationView){
  const {changes}=compareSnapshots(before,after);
  for(const [key,label] of [['otherAccountsRefundLamports','Separate account refund'],['otherAccountsDepositLamports','New account deposit'],['solChangeLamports','Simulated wallet change'],['feeLamports','Simulated network fee']] as const){
    const a=prior?.[key]??null,b=next?.[key]??null;
    if(a!==b)changes.push({label,before:lam(a),after:lam(b),material:true});
  }
  const compare=(label:string,show:(s?:SimulationView)=>string)=>{
    const a=show(prior),b=show(next);
    if(a!==b)changes.push({label,before:a,after:b,material:true});
  };
  compare('Deposit destination',s=>s?.closeDestination??(s?.sourceClosed||s?.status!=='passed'?'Unverified':'Closed by receipt'));
  compare('Account attribution',s=>s?.accountsUnresolved?'Unresolved':s?.status==='passed'?'Resolved':'Unavailable');
  compare('Refund from pump.fun volume account',s=>s?.otherAccountsRefundPump?'Yes':'No');
  compare('Account operations',s=>s?.accountOperations?.map(o=>o.kind+' '+sols(o.lamports)+' · '+o.account).sort().join(', ')||'None reported');
  return {changes,material:changes.length>0};
}

// ---------------------------------------------------------------------------------------------
// 3. Whether a fresh order may be shown as a signable step at all.
// ---------------------------------------------------------------------------------------------

export const ORDER_MAX_AGE_MS=90_000;
export type OrderStop={code:'stale'|'failed'|'unverified';message:string};
// Stale, failed or unverifiable orders stop here. An unavailable simulation does not: it is a labelled override, not a normal sale.
export function orderStop(order:{evidence:{quote:{at:string}};simulation?:{status:string}},now:number,matches:boolean,receivedAt?:number):OrderStop|null{
  if(!matches)return {code:'unverified',message:'The sale evidence could not be verified for the account you chose. No signature was requested.'};
  if(order.simulation?.status==='failed')return {code:'failed',message:'The simulation failed, so this sale would not go through as quoted. It cannot be approved as a normal sale. Nothing was signed.'};
  // The age is counted from when this browser received the order, which does not depend on the server's clock.
  const at=receivedAt??Date.parse(order.evidence.quote.at);
  if(!Number.isFinite(at)||now-at>ORDER_MAX_AGE_MS||now<at-ORDER_MAX_AGE_MS)return {code:'stale',message:'This order is more than '+ORDER_MAX_AGE_MS/1000+' seconds old and Jupiter prices move. Get a fresh order and review it again. Nothing was signed.'};
  return null;
}

// ---------------------------------------------------------------------------------------------
// 4. The explanation screen: burn and sell side by side, the deposit apart, and why the result was surprising.
// ---------------------------------------------------------------------------------------------

// The deposit is separate from sale proceeds. A swap can close the source to another address.
export function explainSides(e:ExitTerms&{wallet?:string},sim?:SimulationView){
  const deposit=isUInt(e.accountDepositLamports)?BigInt(e.accountDepositLamports):null;
  const burnFee=BigInt(e.burnAlternative.feeLamports),saleFees=BigInt(e.quote.networkFeeLamports)+BigInt(e.closeFeeLamports);
  const sale=BigInt(e.quote.outLamports),observed=sim?simulatedAdvantage(e,sim):null;
  const quote=exitComparison(e),estimate=observed??(quote.verdict==='unknown'?null:quote.advantage);
  return {
    // Both columns show quoted values before the deposit.
    burn:{fees:burnFee,beforeDeposit:-burnFee},
    sell:{proceeds:sale,fees:saleFees,beforeDeposit:sale-saleFees,minimum:e.quote.minOutLamports===null?null:BigInt(e.quote.minOutLamports)},
    deposit,
    depositNote:sim?.status==='passed'&&!sim.sourceClosed?'The deposit comes back whether you burn or sell once you approve the account close. It is separate from sale proceeds.':
      sim?.status!=='passed'||!sim.closeDestination||!e.wallet?'The refund destination is unverified. The deposit is counted once on the burn side.':
      sim.closeDestination===e.wallet?'The simulated swap returns the deposit to your wallet. It is counted once.':
      'The simulated swap sends the deposit to another wallet ('+cut(sim.closeDestination)+').',
    difference:estimate,fromSimulation:observed!==null,
  };
}
// The real market reason behind the result, in the words of the provider that was read.
export function surpriseNote(market:ExitMarket|null|undefined,e:ExitTerms,sim?:SimulationView){
  const verdict=shownVerdict(e,sim);
  const provider=market?providerLabel(market.source):'CoinGecko';
  const reasons=market?exitMarketReasons(market):['market_unknown' as const];
  const buyer=isUInt(e.quote.outLamports)&&BigInt(e.quote.outLamports)>0n?'Jupiter still found a buyer for the full balance.':'Jupiter did not find a buyer for the full balance.';
  const lines:string[]=[];
  if(reasons.includes('no_price'))lines.push(provider+' had no reported price for this token. '+buyer);
  if(reasons.includes('small'))lines.push(provider+' showed under $500 in this token\'s pools. '+(reasons.includes('no_price')?'':buyer));
  if(reasons.includes('differs'))lines.push(marketReasonText.differs+' The two were read at slightly different moments.');
  if(reasons.includes('market_unknown'))lines.push(marketReasonText.market_unknown+' '+buyer);
  if(!lines.length)lines.push(provider+' reported a price and pools for this token, so nothing about the market looked unusual. '+buyer);
  if(sim?.status==='passed')lines.push('The sale simulation passed'+(verdict==='sell'?'.':', but that does not make it a clear win.'));
  else if(sim?.status==='failed')lines.push('The sale simulation failed.');
  else lines.push('The sale simulation could not be run.');
  if(verdict==='sell'||verdict==='depends'){
    const m=exitComparison(e).atMinimum;
    if(m!==null)lines.push(m>0n?'The advantage remained at the quoted minimum amount.':'The advantage did not remain at the quoted minimum amount.');
  }
  return lines.map(l=>l.replace(/\s+/g,' ').trim());
}

// ---------------------------------------------------------------------------------------------
// 5. The lifecycle of a sale in flight. A saved sale is never signed twice.
// ---------------------------------------------------------------------------------------------

export type ExitProgress={swapSignature?:string;receiptSignature?:string;receiptConfirmed?:boolean;saleConfirmed?:boolean};
export type ExitStep='sign-sale'|'finish-receipt'|'check-receipt'|'done';
// The only step that asks the wallet to sign the sale is 'sign-sale', and it exists only while no sale signature is saved.
export function nextExitStep(x:ExitProgress):ExitStep{
  if(x.receiptConfirmed)return 'done';
  if(x.receiptSignature)return 'check-receipt';
  if(x.swapSignature)return 'finish-receipt';
  return 'sign-sale';
}
export type ExitStage='review'|'sale-sent'|'sale-confirmed'|'receipt-sent'|'complete';
export function exitStage(x:ExitProgress):ExitStage{
  if(x.receiptConfirmed)return 'complete';
  if(x.receiptSignature)return 'receipt-sent';
  if(x.swapSignature)return x.saleConfirmed?'sale-confirmed':'sale-sent';
  return 'review';
}
export const stageText:Record<Exclude<ExitStage,'review'|'complete'>,{title:string;body:string}>={
  'sale-sent':{title:'Your sale was sent.',body:'This browser has not seen Solana confirm it yet, and is checking. It is saved here. Checking again never sells again.'},
  'sale-confirmed':{title:'Sale confirmed, receipt still needs your approval.',body:'Your tokens are sold. The receipt records the sale and its evidence on Solana. Approving it does not repeat the sale.'},
  'receipt-sent':{title:'Sale confirmed. The receipt is waiting for confirmation.',body:'The receipt was sent. Checking again never sells again.'},
};

// A sale already sent, or saved from an earlier visit, must be finished before another balance is prepared,
// because preparing clears the sale state on screen.
export function saleInFlight(exit:ExitProgress|null|undefined,savedWallet:string|null|undefined){
  return (!!exit?.swapSignature&&!exit.receiptConfirmed)||!!savedWallet;
}
export const finishFirstNote='An earlier sale is still waiting for its receipt. Finish that receipt first. Nothing new was prepared or signed.';

// A wallet that refuses to sign reports it in several ways; none of them is a failure of the app.
export function isWalletCancel(e:unknown){
  const x=e as {code?:unknown;name?:unknown;message?:unknown;error?:{code?:unknown}}|null;
  if(!x||typeof x!=='object')return false;
  if(x.code===4001||x.error?.code===4001)return true;
  const text=String(x.message??'')+' '+String(x.name??'');
  return /reject|declin|denied|cancel|dismiss|closed the|user abort/i.test(text);
}
// A wallet that never answers must not freeze the page. Every wallet call is raced against a deadline.
// A late answer is discarded: the caller has already stopped, so nothing is sent.
export const WALLET_CONNECT_MS=30_000;
export const WALLET_SIGN_MS=60_000;
export class WalletTimeout extends Error{
  ms:number;
  constructor(ms:number){super('The wallet did not respond in '+Math.round(ms/1000)+' seconds.');this.name='WalletTimeout';this.ms=ms;}
}
export const isWalletTimeout=(e:unknown)=>e instanceof WalletTimeout;
export function withWalletTimeout<T>(call:()=>Promise<T>,ms:number):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new WalletTimeout(ms)),ms);
    let pending:Promise<T>;
    try{pending=call();}catch(e){clearTimeout(timer);reject(e);return;}
    pending.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
  });
}
// A network call that never answers must end in words, not a spinner. This is for RPC and API calls, never for the wallet.
export function withDeadline<T>(call:()=>Promise<T>,ms:number,message:string):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error(message)),ms);
    let pending:Promise<T>;
    try{pending=call();}catch(e){clearTimeout(timer);reject(e);return;}
    pending.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
  });
}
// What the "Finish your sale" panel offers, from the saved sale's wallet and the wallet connected now.
export type FinishState={state:'hidden'|'connect'|'wrong-wallet'|'ready';message:string};
export function finishState(savedWallet:string|null|undefined,connected:string,hasProvider:boolean):FinishState{
  if(!savedWallet)return {state:'hidden',message:''};
  const short=(a:string)=>a.length>10?a.slice(0,4)+'…'+a.slice(-4):a;
  if(!connected||!hasProvider)return {state:'connect',message:'Connect wallet '+short(savedWallet)+' to sign the receipt. Nothing was signed or sent.'};
  if(connected!==savedWallet)return {state:'wrong-wallet',message:'The connected wallet is '+short(connected)+', but this sale was made with '+short(savedWallet)+'. Reconnect that wallet. Nothing was signed or sent.'};
  return {state:'ready',message:'Wallet '+short(savedWallet)+' is connected. Your sale is saved, and the receipt is the last step.'};
}
export function timeoutMessage(brand:string,receipt=false){
  const open=brand?'Open the '+brand+' extension':'Open your wallet extension';
  return (brand||'Your wallet')+' did not respond. '+open+', unlock it, and try again. '+
    (receipt?'Nothing was sent, and the sale is safe and saved in this browser.':'Nothing was signed.');
}
export function cancelMessage(phase:'sale'|'receipt'){
  return phase==='receipt'?'You cancelled the receipt in your wallet. Your sale is already confirmed and will not be repeated. Choose Sign the receipt when you are ready.':
    'You cancelled in your wallet. Nothing was signed or sent, and nothing was sold. You can review the sale again or leave it alone.';
}

// ---------------------------------------------------------------------------------------------
// 6. The receipt, from what the transaction actually did.
// ---------------------------------------------------------------------------------------------

export type BurnRecordData={kind:'last-bid-burn';signature:string;wallet:string;source:string;mint:string;amount:string;evidenceHash:string;
  depositReturnedLamports:string;burn:{feeLamports:string;solChangeLamports:string;at:string|null};netSolChangeLamports:string;
  evidence?:Record<string,unknown>|null};
export function isBurnRecord(data:unknown,signature:string):data is BurnRecordData{
  const d=data as BurnRecordData|null;
  return !!d&&typeof d==='object'&&d.kind==='last-bid-burn'&&d.signature===signature&&HASH.test(d.evidenceHash)&&
    isUInt(d.depositReturnedLamports)&&isUInt(d.burn?.feeLamports)&&
    [d.netSolChangeLamports,d.burn?.solChangeLamports].every(x=>typeof x==='string'&&SIGNED_INT.test(x));
}
export type ExitRecordData={kind:'jupiter-exit';signature:string;swapSignature:string;wallet:string;source:string;mint:string;amount:string;evidenceHash:string;
  closeStatus?:'closed-by-swap';closeDestination?:string;
  swap:{feeLamports:string;solChangeLamports:string;at:string|null;otherRefundLamports?:string|null;otherRefundPump?:boolean;sourceDepositLamports?:string;
    proceedsLamports?:string|null;routerProgram?:string|null;otherDepositLamports?:string|null};
  close:{feeLamports:string;solChangeLamports:string;at:string|null;sourceDepositLamports?:string|null};netSolChangeLamports:string;
  evidence?:Record<string,unknown>|null;orderMessageState?:'matched'|'different'|'unavailable'|'unbound'};
// A reply from the receipt lookup is trusted only if it has this exact shape and belongs to the signature asked about.
export function isExitRecord(data:unknown,signature:string):data is ExitRecordData{
  const d=data as ExitRecordData|null;
  return !!d&&typeof d==='object'&&d.kind==='jupiter-exit'&&d.signature===signature&&SIGNATURE.test(d.swapSignature)&&HASH.test(d.evidenceHash)&&
    [d.netSolChangeLamports,d.swap?.solChangeLamports,d.close?.solChangeLamports].every(x=>typeof x==='string'&&SIGNED_INT.test(x))&&
    [d.swap?.feeLamports,d.close?.feeLamports].every(isUInt)&&
    BigInt(d.swap.solChangeLamports)+BigInt(d.close.solChangeLamports)===BigInt(d.netSolChangeLamports)&&
    (d.swap.sourceDepositLamports===undefined||isUInt(d.swap.sourceDepositLamports))&&
    [d.swap.proceedsLamports,d.swap.otherDepositLamports,d.close.sourceDepositLamports].every(x=>x==null||isUInt(x))&&
    ((d.swap.otherRefundLamports===undefined&&d.swap.otherRefundPump===undefined)||
      (d.swap.otherRefundLamports===null&&d.swap.otherRefundPump===false)||
      (isUInt(d.swap.otherRefundLamports)&&typeof d.swap.otherRefundPump==='boolean'&&(!d.swap.otherRefundPump||d.swap.otherRefundLamports!=='0')));
}
export type Breakdown={
  // Missing attribution is not proof of a zero refund. Never label an unverified balance change as proceeds.
  received:bigint|null;fees:bigint;otherRefund:bigint|null;otherRefundPump:boolean;
  otherDeposit:bigint|null;unattributed:bigint|null;
  // What reached the holder's wallet as the account deposit. 0 when the deposit went to another address.
  depositReturned:bigint|null;depositTo:'wallet'|'other';depositAddress:string|null;
  // Sale proceeds and the deposit together, only when they cannot be told apart.
  saleAndDeposit:bigint|null;total:bigint;closedBySwap:boolean;note:string};
export function receiptBreakdown(r:ExitRecordData,evidenceDeposit?:string|null):Breakdown{
  const swapChange=BigInt(r.swap.solChangeLamports),swapFee=BigInt(r.swap.feeLamports),closeChange=BigInt(r.close.solChangeLamports),closeFee=BigInt(r.close.feeLamports);
  const fees=swapFee+closeFee,total=BigInt(r.netSolChangeLamports),closedBySwap=r.closeStatus==='closed-by-swap';
  const otherRefund=isUInt(r.swap.otherRefundLamports)?BigInt(r.swap.otherRefundLamports):null;
  const otherDeposit=isUInt(r.swap.otherDepositLamports)?BigInt(r.swap.otherDepositLamports):null;
  const common={fees,total,closedBySwap,otherRefund,otherRefundPump:r.swap.otherRefundPump===true,otherDeposit};
  const destination=closedBySwap?r.closeDestination??r.wallet:r.wallet;
  if(r.swap.proceedsLamports!==undefined){
    const received=isUInt(r.swap.proceedsLamports)?BigInt(r.swap.proceedsLamports):null;
    const deposit=closedBySwap?r.swap.sourceDepositLamports:r.close.sourceDepositLamports;
    const depositReturned=destination!==r.wallet?0n:isUInt(deposit)?BigInt(deposit):null;
    const unattributed=received===null||depositReturned===null||otherRefund===null||otherDeposit===null?null:
      total-(received+depositReturned+otherRefund-otherDeposit-fees);
    const notes:string[]=[];
    if(received===null)notes.push('Sale proceeds could not be verified from the finalized swap.');
    if(depositReturned===null)notes.push('The returned deposit could not be verified.');
    else if(closedBySwap&&destination!==r.wallet)notes.push('The swap sent the account deposit to '+cut(destination)+'.');
    else if(closedBySwap)notes.push('The swap returned the account deposit to your wallet. It is counted once.');
    else notes.push('The receipt returned the account deposit to your wallet.');
    if(otherRefund===null||otherDeposit===null)notes.push('The finalized swap did not establish all other refunds and deposits.');
    if(unattributed!==null&&unattributed!==0n)notes.push('The remaining wallet change could not be attributed to these amounts.');
    if(r.orderMessageState==='matched')notes.push('The archived order matches the finalized swap message.');
    if(r.orderMessageState==='different')notes.push('The finalized swap message differs from the archived order.');
    if(r.orderMessageState==='unavailable')notes.push('The archived order could not be compared with the finalized swap message.');
    if(r.orderMessageState==='unbound'&&r.evidence)notes.push('The archived quote has no transaction-message binding.');
    return {...common,received,depositReturned,depositAddress:destination,depositTo:destination===r.wallet?'wallet':'other',
      saleAndDeposit:null,unattributed,note:notes.join(' ')};
  }
  const legacy={...common,unattributed:null};
  if(otherRefund===null)
    return {...legacy,received:null,saleAndDeposit:null,depositAddress:destination,depositTo:destination===r.wallet?'wallet':'other',
      depositReturned:!closedBySwap?closeChange+closeFee:destination!==r.wallet?0n:null,
      note:'The finalized records could not separate sale proceeds from other account refunds. The total wallet change is still known.'};
  const together=swapChange+swapFee-otherRefund;
  if(!closedBySwap){
    const deposit=closeChange+closeFee;
    return {...legacy,received:together,depositReturned:deposit,depositTo:'wallet',depositAddress:r.wallet,saleAndDeposit:null,
      note:'The receipt closed the emptied account and returned its deposit to your wallet.'};
  }
  if(destination!==r.wallet)
    return {...legacy,received:together,depositReturned:0n,depositTo:'other',depositAddress:destination,saleAndDeposit:null,
      note:'The swap closed the account and sent its deposit to '+cut(destination)+', not to your wallet.'};
  const deposit=isUInt(evidenceDeposit)?BigInt(evidenceDeposit):null;
  // A negative sale can return less than the deposit. Split it only when the finalized source balance corroborates the evidence.
  if(deposit===null||(r.swap.sourceDepositLamports!==undefined?r.swap.sourceDepositLamports!==evidenceDeposit:deposit>together))
    return {...legacy,received:null,depositReturned:null,depositTo:'wallet',depositAddress:r.wallet,saleAndDeposit:together,
      note:'The swap closed the account and returned its deposit to your wallet inside the swap. Without matching deposit evidence, the sale and the deposit cannot be told apart.'};
  return {...legacy,received:together-deposit,depositReturned:deposit,depositTo:'wallet',depositAddress:r.wallet,saleAndDeposit:null,
    note:'The swap closed the account and returned its deposit to your wallet inside the swap. The deposit is counted once. The split uses the deposit recorded before the sale, so it is not a separate observation.'};
}
// The deposit amount recorded before the sale, usable only when it came from evidence that matches the receipt's hash.
export function evidenceDeposit(r:{evidence?:Record<string,unknown>|null},evidenceOk:boolean|null){
  const d=r.evidence?.accountDepositLamports;
  return evidenceOk===false?null:isUInt(d)?d:null;
}
const signedSol=(x:bigint)=>(x>0n?'+':'')+sols(x);
export function receiptLines(b:Breakdown){
  const lines:{label:string;value:string;kind?:'total'}[]=[];
  if(b.received!==null)lines.push({label:'Received from the sale',value:sols(b.received)});
  else if(b.saleAndDeposit!==null)lines.push({label:'Received from the sale and the account deposit together',value:sols(b.saleAndDeposit)});
  else lines.push({label:'Sale proceeds',value:'Unknown'});
  if(b.otherRefund!==null&&b.otherRefund>0n)lines.push({
    label:b.otherRefundPump?'Also refunded from your pump.fun volume account':'Also received from another account',value:sols(b.otherRefund)});
  if(b.otherDeposit!==null&&b.otherDeposit>0n)lines.push({label:'Deposit paid into another account',value:'\u2212'+sols(b.otherDeposit)});
  lines.push({label:'Transaction fees',value:'\u2212'+sols(b.fees)});
  if(b.depositReturned!==null)lines.push({label:b.depositTo==='other'?'Account deposit returned to your wallet':'Account deposit returned',value:b.depositTo==='other'?'0 SOL':sols(b.depositReturned)});
  else if(b.saleAndDeposit===null)lines.push({label:'Account deposit returned',value:'Unknown'});
  if(b.unattributed!==null&&b.unattributed!==0n)lines.push({label:'Unattributed wallet change',value:signedSol(b.unattributed)});
  lines.push({label:'Total wallet change',value:signedSol(b.total),kind:'total'});
  return lines;
}
// The file saved by "Save receipt". It is the holder's own record and includes the wallet and signatures on purpose.
export function receiptFile(r:ExitRecordData,b:Breakdown){
  const str=(x:bigint|null)=>x===null?null:x.toString();
  return {schema:'last-bid-receipt-view/1',note:'Observed from the finalized transactions. This file contains the wallet address and signatures. Share it only on purpose.',
    cluster:'mainnet-beta',wallet:r.wallet,source:r.source,mint:r.mint,amountRaw:r.amount,saleSignature:r.swapSignature,receiptSignature:r.signature,evidenceHash:r.evidenceHash,
    saleAt:r.swap.at,receiptAt:r.close.at,closedBySwap:b.closedBySwap,depositTo:b.depositAddress,
    routerProgram:r.swap.routerProgram??null,orderMessageState:r.orderMessageState??null,
    otherRefundPump:b.otherRefundPump,
    lamports:{saleWalletChange:r.swap.solChangeLamports,receiptWalletChange:r.close.solChangeLamports,
      receivedFromSale:str(b.received),saleAndDepositTogether:str(b.saleAndDeposit),otherRefund:str(b.otherRefund),otherDeposit:str(b.otherDeposit),
      fees:str(b.fees),depositReturned:str(b.depositReturned),unattributedWalletChange:str(b.unattributed),totalWalletChange:str(b.total)}};
}

// ---------------------------------------------------------------------------------------------
// 6. Page-level guards: a sale step that needs a wallet says so, and a large sale says what it sells.
// ---------------------------------------------------------------------------------------------

// Where an unfinished sale is saved in this browser. The header reads only whether it exists.
export const EXIT_KEY='last-bid:unfinished-exit';
// The bid above which the whole-balance warning is shown before review (1 SOL, in lamports).
export const LARGE_SALE_LAMPORTS=1_000_000_000n;
export function largeSale(outLamports:string|bigint|null|undefined){
  if(typeof outLamports==='bigint')return outLamports>LARGE_SALE_LAMPORTS;
  return isUInt(outLamports)&&BigInt(outLamports)>LARGE_SALE_LAMPORTS;
}
export const largeSaleWarning='The bid is above 1 SOL, and a sale always sells the entire balance of this token account, not part of it. Check the amount before you go on.';
export function connectWalletMessage(action:string){
  return 'Connect the wallet that holds this balance to '+action+'. Nothing was signed or sent.';
}

export type SaleStepState='done'|'active'|'waiting';
// Four visible steps. A step counts as done only after the chain or the user has actually finished it.
export function saleSteps(recovery:ReturnType<typeof import('./model.ts').exitRecovery>|null,approving=false):{id:'review'|'sale'|'receipt'|'done';label:string;state:SaleStepState}[]{
  const at=recovery===null?(approving?1:0):recovery.action==='open-receipt'?4:recovery.action==='check-sale'?1:2;
  const labels=[['review','Review'],['sale',at===1?(recovery?.label??'Approve sale'):'Sale'],['receipt',at===2&&recovery?recovery.label:'Receipt'],['done','Done']] as const;
  return labels.map(([id,label],i)=>({id,label,state:i<at?'done':i===at?'active':'waiting'}));
}
