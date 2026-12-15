import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PublicKey} from '@solana/web3.js';
import {exitRecord,MEMO_PROGRAM} from '../lib/server/exit.ts';
import {TOKEN} from '../../src/core.ts';
import {PUMP} from '../../src/pump-acquisition.ts';
import {recoveryRecord,exitAnswer,simulatedAdvantage} from '../ui/model.ts';
import type {RecordedCheck} from '../ui/model.ts';
import {ORDER_MAX_AGE_MS,cancelMessage,compareSnapshots,evidenceDeposit,exitStage,explainSides,finishFirstNote,isExitRecord,isWalletCancel,nextExitStep,orderMatches,orderStop,receiptBreakdown,receiptFile,receiptLines,reviewTarget,saleInFlight,snapshot,stageText,surpriseNote,verifySource,finishState,isWalletTimeout,timeoutMessage,withWalletTimeout,withDeadline,WALLET_CONNECT_MS,WALLET_SIGN_MS} from '../ui/journey.ts';
import {pickAdapter,rankRegistered} from '../ui/wallet-standard.ts';
import {CARD,cardStrings,checkCardModel,drawCard,receiptCardModel} from '../ui/share-card.ts';

// Synthetic addresses only. Nothing here signs, sends or reads the network.
const pk=(s:string)=>new PublicKey(createHash('sha256').update('journey '+s).digest()).toBase58();
const wallet=pk('wallet'),source=pk('source'),mint=pk('mint'),other=pk('other');
const swapSignature='5'.repeat(88),receiptSignature='4'.repeat(88),evidenceHash='ab'.repeat(32);
const recordedCheck=JSON.parse(readFileSync(new URL('../ui/recorded-check.json',import.meta.url),'utf8')) as RecordedCheck;

const terms=(out='40000',extra:Record<string,unknown>={})=>({wallet,source,mint,amount:'1000',quote:{at:'2026-12-13T10:00:00.000Z',outLamports:out,minOutLamports:'30000',networkFeeLamports:'6000',feesComplete:true,charges:[]},
  accountDepositLamports:'2039280',closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'},...extra});
const passed=(change='34000',extra:Record<string,unknown>={})=>({status:'passed' as const,solChangeLamports:change,at:'2026-12-13T10:00:01.000Z',...extra});

// ---- the exact selected account, wallet ownership and amount ----
test('the connected wallet must own the selected source, and the account must still hold exactly what was checked',()=>{
  const target={account:source,mint,amount:'1000',owner:wallet};
  const row={address:source,mint,amount:'1000'};
  assert.deepEqual(verifySource(target,wallet,row),{ok:true});
  const wrongWallet=verifySource(target,other,row);
  assert.equal(wrongWallet.ok,false);assert.equal((wrongWallet as {code:string}).code,'wallet');
  assert.match((wrongWallet as {message:string}).message,/Nothing was prepared or signed/);
  assert.equal((verifySource(target,wallet,undefined) as {code:string}).code,'missing');
  assert.equal((verifySource(target,wallet,{...row,address:other}) as {code:string}).code,'account');
  assert.equal((verifySource(target,wallet,{...row,mint:other}) as {code:string}).code,'mint');
});

test('a changed amount cannot reuse an earlier decision',()=>{
  const target={account:source,mint,amount:'1000',owner:wallet};
  const changed=verifySource(target,wallet,{address:source,mint,amount:'1001'}) as {ok:false;code:string;message:string};
  assert.equal(changed.code,'amount');
  assert.match(changed.message,/changed since it was checked/);
  assert.match(changed.message,/does not apply to the new amount/);
  // The fresh order must be for the same wallet, account, mint and amount too.
  const want={owner:wallet,account:source,mint,amount:'1000'};
  assert.equal(orderMatches(terms(),want),true);
  for(const bad of [{wallet:other},{source:other},{mint:other},{amount:'999'}])assert.equal(orderMatches({...terms(),...bad},want),false);
  assert.equal(orderMatches(null,want),false);
});

test('the chosen result carries its account, mint, amount and owner, and the result stays readable',()=>{
  const first=recordedCheck.rows[0];
  const t=reviewTarget({account:first.row.address,mint:first.row.mint,amount:first.row.amount,decimals:9,owner:recordedCheck.wallet,name:'Fixture',
    check:{terms:first.preview.terms as never,simulation:first.preview.simulation as never,market:first.preview.market}});
  assert.equal(t.account,first.row.address);assert.equal(t.mint,first.row.mint);assert.equal(t.amount,first.row.amount);assert.equal(t.owner,recordedCheck.wallet);
  assert.ok(t.headline.length>0);assert.ok(t.preview);
  assert.equal(reviewTarget({account:source,mint,amount:'1',decimals:0,owner:wallet}).preview,null);
});

// ---- fresh order against the preview ----
test('an unchanged order matches the preview, a small move is shown but not material, and a real change requires a fresh review',()=>{
  const preview=snapshot(terms() as never,passed() as never);
  assert.deepEqual(compareSnapshots(preview,snapshot(terms() as never,passed() as never)),{changes:[],material:false});
  // Under 2% on the quote and under 10% on the margin: shown, not material.
  const small=compareSnapshots(preview,snapshot(terms('40300') as never,passed('34300') as never));
  assert.ok(small.changes.length>0);assert.equal(small.material,false);
  // The quote fell by a quarter: material, with the labels the screen shows.
  const big=compareSnapshots(preview,snapshot(terms('30000',{quote:{at:'x',outLamports:'30000',minOutLamports:'25000',networkFeeLamports:'6000',feesComplete:true,charges:[]}}) as never,passed('24000') as never));
  assert.equal(big.material,true);
  assert.ok(big.changes.some(c=>c.label==='Quoted proceeds'&&c.material));
  assert.ok(big.changes.every(c=>typeof c.before==='string'&&typeof c.after==='string'));
  // A different answer, a failed simulation, a different deposit or a missing minimum is always material.
  const failed=compareSnapshots(preview,snapshot(terms() as never,{status:'failed',reason:'x',at:'t'} as never));
  assert.equal(failed.material,true);assert.ok(failed.changes.some(c=>c.label==='Simulation'));
  assert.equal(compareSnapshots(preview,snapshot(terms('40000',{accountDepositLamports:'2039281'}) as never,passed() as never)).material,true);
  assert.equal(compareSnapshots(preview,snapshot(terms('40000',{quote:{at:'x',outLamports:'40000',minOutLamports:null,networkFeeLamports:'6000',feesComplete:true,charges:[]}}) as never,passed() as never)).material,true);
});

test('a failed simulation, a stale order or unverified evidence cannot proceed as a normal sale',()=>{
  const order=(simulation:{status:string}|undefined,at='2026-12-13T10:00:00.000Z')=>({evidence:{quote:{at}},simulation});
  const now=Date.parse('2026-12-13T10:00:30.000Z');
  assert.equal(orderStop(order({status:'passed'}),now,true,now-1000),null);
  assert.equal(orderStop(order({status:'failed'}),now,true,now-1000)?.code,'failed');
  assert.match(orderStop(order({status:'failed'}),now,true,now-1000)!.message,/cannot be approved as a normal sale/);
  assert.equal(orderStop(order({status:'passed'}),now,true,now-ORDER_MAX_AGE_MS-1)?.code,'stale');
  assert.equal(orderStop(order({status:'passed'}),now,false,now-1000)?.code,'unverified');
  // Without a receipt time in this browser, the quote time is used.
  assert.equal(orderStop(order({status:'passed'},'2026-12-13T09:00:00.000Z'),now,true)?.code,'stale');
  // An unavailable simulation is not a stop here: the screen labels it as a non-standard sale and requires the override.
  assert.equal(orderStop(order({status:'unavailable'}),now,true,now-1000),null);
  assert.equal(exitAnswer(terms() as never,{status:'failed',reason:'x',at:'t'} as never).verdict,'failed');
});

// ---- the explanation: both sides, the deposit once ----
test('burning and selling are shown before the deposit, the deposit once, and a swap-closed deposit is not double counted',()=>{
  const open=explainSides(terms() as never,passed('34000') as never);
  assert.equal(open.burn.beforeDeposit,-5000n);
  assert.equal(open.sell.proceeds,40000n);
  assert.equal(open.sell.beforeDeposit,40000n-6000n-5000n);
  assert.equal(open.deposit,2039280n);
  assert.match(open.depositNote,/whether you burn or sell/);
  // The same sale, but the swap closes the account: its wallet change already contains the deposit.
  const closed=explainSides(terms() as never,passed('2073280',{sourceClosed:true}) as never);
  assert.equal(closed.deposit,2039280n);
  assert.match(closed.depositNote,/counted once/);
  assert.equal(closed.difference,34000n,'the deposit inside the swap change is removed once');
  assert.equal(open.difference,34000n,'both routes give the same difference');
  assert.equal(simulatedAdvantage(terms() as never,passed('2073280',{sourceClosed:true}) as never),34000n);
  // Selling minus burning, both before the deposit, is the quote difference.
  assert.equal(open.sell.beforeDeposit-open.burn.beforeDeposit,34000n);
});

test('the surprise note is built from the real market reason and names the provider that was read',()=>{
  const market=(extra:Record<string,unknown>)=>({available:true,source:'coingecko',at:'t',priceUsd:null,reserveUsd:'3000',...extra});
  const noPrice=surpriseNote(market({}) as never,terms() as never,passed() as never).join(' ');
  assert.match(noPrice,/CoinGecko had no reported price for this token\. Jupiter still found a buyer for the full balance\./);
  assert.match(noPrice,/simulation passed/);
  assert.match(noPrice,/advantage remained at the quoted minimum/);
  assert.match(surpriseNote(market({source:'geckoterminal'}) as never,terms() as never,passed() as never).join(' '),/GeckoTerminal had no reported price/);
  assert.match(surpriseNote(market({priceUsd:'1',reserveUsd:'200'}) as never,terms() as never,passed() as never).join(' '),/under \$500/);
  assert.match(surpriseNote({available:false,source:'coingecko',at:'t',reason:'timeout'} as never,terms() as never,passed() as never).join(' '),/could not be read/);
  assert.match(surpriseNote(market({priceUsd:'1',reserveUsd:'9000'}) as never,terms() as never,{status:'failed',at:'t'} as never).join(' '),/simulation failed/);
});

// ---- cancelling, reloading and the receipt lifecycle ----
test('cancelling in the wallet leaves the app recoverable, with the sale still undone',()=>{
  for(const e of [{code:4001,message:'User rejected the request.'},{name:'WalletSignTransactionError',message:'User declined'},{error:{code:4001}},new Error('The request was cancelled')])
    assert.equal(isWalletCancel(e),true);
  assert.equal(isWalletCancel(new Error('Blockhash not found')),false);
  assert.equal(isWalletCancel(null),false);
  assert.match(cancelMessage('sale'),/Nothing was signed or sent, and nothing was sold/);
  assert.match(cancelMessage('receipt'),/already confirmed and will not be repeated/);
  // No sale signature was saved, so the exit is still at the review step and can be reviewed again.
  assert.equal(exitStage({}),'review');
  assert.equal(nextExitStep({}),'sign-sale');
});

test('reloading a pending receipt never repeats the sale',()=>{
  const row={mint,address:source,amount:'1000',decimals:0};
  for(const progress of [{swapSignature},{swapSignature,receiptSignature},{swapSignature,receiptSignature,receiptConfirmed:true}]){
    // Exactly what the browser stores, read back as a reload does.
    const saved=JSON.parse(recoveryRecord({row,order:{evidenceHash},...progress},wallet));
    assert.notEqual(nextExitStep(saved),'sign-sale',JSON.stringify(Object.keys(progress)));
  }
  assert.equal(nextExitStep({swapSignature}),'finish-receipt');
  assert.equal(nextExitStep({swapSignature,receiptSignature}),'check-receipt');
  assert.equal(nextExitStep({swapSignature,receiptSignature,receiptConfirmed:true}),'done');
  // The only step that signs the sale exists when there is no sale signature.
  for(const swap of [undefined,swapSignature])assert.equal(nextExitStep({swapSignature:swap})==='sign-sale',swap===undefined);
});

test('a confirmed sale with an unfinished receipt is its own state, and recovering from it only finishes the receipt',()=>{
  assert.equal(exitStage({swapSignature}),'sale-sent');
  assert.equal(exitStage({swapSignature,saleConfirmed:true}),'sale-confirmed');
  assert.equal(exitStage({swapSignature,saleConfirmed:true,receiptSignature}),'receipt-sent');
  assert.equal(exitStage({swapSignature,receiptSignature,receiptConfirmed:true}),'complete');
  assert.equal(stageText['sale-confirmed'].title,'Sale confirmed, receipt still needs your approval.');
  assert.match(stageText['sale-confirmed'].body,/does not repeat the sale/);
  assert.notEqual(stageText['sale-sent'].title,stageText['sale-confirmed'].title);
  assert.equal(nextExitStep({swapSignature,saleConfirmed:true}),'finish-receipt');
});

// ---- the receipt, reopened from a signature with no wallet ----
const key=(pubkey:string,signer=false)=>({pubkey,signer,writable:true,source:'transaction'});
function chain(closed:boolean,destination:string){
  const shut={program:'spl-token',programId:TOKEN,parsed:{type:'closeAccount',info:{account:source,destination,owner:wallet}}};
  const tb={accountIndex:1,mint,owner:wallet,programId:TOKEN,uiTokenAmount:{amount:'1000'}};
  const vault=pk('router vault');
  const route={programId:'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',accounts:[wallet,source,vault],data:'1'};
  const input={programId:TOKEN,parsed:{type:'transfer',info:{source,destination:vault,authority:wallet,amount:'1000'}}};
  const payout={programId:'11111111111111111111111111111111',parsed:{type:'transfer',info:{source:vault,destination:wallet,lamports:40000}}};
  const swap={slot:8,blockTime:1765454390,meta:{err:null,fee:5029,preBalances:[1000000,2039280,100000],postBalances:[closed&&destination===wallet?3074251:1034971,closed?0:2039280,60000],
    preTokenBalances:[tb],postTokenBalances:closed?[]:[{...tb,uiTokenAmount:{amount:'0'}}],innerInstructions:[{index:0,instructions:[input,payout]}]},
    transaction:{message:{accountKeys:[key(wallet,true),key(source),key(vault)],instructions:[route,...(closed?[shut]:[])]}}};
  const memo='last-bid:exit:'+(closed?'v2:':'v1:')+evidenceHash+':'+swapSignature+(closed?':'+source:'');
  const receipt={slot:9,blockTime:1765454400,meta:{err:null,fee:5000,preBalances:[destination===wallet?3074251:1034971,2039280],postBalances:[closed?(destination===wallet?3069251:1029971):5108531,closed?2039280:0]},
    transaction:{message:{accountKeys:[key(wallet,true),key(source)],instructions:[...(closed?[]:[{...shut,parsed:{...shut.parsed,info:{...shut.parsed.info,destination:wallet}}}]),{programId:MEMO_PROGRAM,parsed:memo}]}}};
  return {rpc:async(method:string,params:unknown[])=>{assert.equal(method,'getTransaction');return params[0]===receiptSignature?receipt:swap;},fetchJson:async()=>{throw Error('no network');},now:()=>'2026-12-13T10:00:00.000Z'};
}

test('reopening a confirmed receipt from its signature alone reads the observed amounts, with no wallet',async()=>{
  const r=await exitRecord(receiptSignature,chain(false,wallet) as never);
  assert.equal(isExitRecord(r,receiptSignature),true);
  const b=receiptBreakdown(r as never);
  assert.equal(b.otherRefund,0n);assert.equal(b.received,40000n);assert.equal(b.depositReturned,2039280n);assert.equal(b.fees,10029n);assert.equal(b.total,2069251n);
  assert.equal(b.received!+b.depositReturned!-b.fees,b.total,'received plus deposit minus fees is the total wallet change');
  assert.deepEqual(receiptLines(b).map(l=>l.label),['Received from the sale','Transaction fees','Account deposit returned','Total wallet change']);
  assert.equal(receiptLines(b).at(-1)!.value,'+0.002069251 SOL');
  assert.equal(receiptLines(b)[1].value,'\u22120.000010029 SOL');
  assert.equal(isExitRecord(r,'3'.repeat(88)),false,'a record belongs to the signature that was asked for');
  assert.equal(isExitRecord({...r,netSolChangeLamports:'1.5'},receiptSignature),false);
  assert.equal(isExitRecord({...r,swap:{...r.swap,feeLamports:'-1'}},receiptSignature),false);
  assert.equal(isExitRecord({...r,evidenceHash:'xyz'},receiptSignature),false);
  assert.equal(isExitRecord(null,receiptSignature),false);
});

// Read two finalized, synthetic transactions. jsonParsed includes any lookup keys in balance order.
const volume=PublicKey.findProgramAddressSync([Buffer.from('user_volume_accumulator'),new PublicKey(wallet).toBuffer()],new PublicKey(PUMP))[0].toBase58();
const pumpClose={programId:PUMP,accounts:[wallet,volume],data:'ihFZiQrP7CM'};
const extraClose={programId:TOKEN,parsed:{type:'closeAccount',info:{account:other,destination:wallet,owner:wallet}}};
function withRefund(closed=false,destination=wallet,account=volume,change=1197085,edit?:(tx:any)=>void){
  const deps=chain(closed,destination);
  return exitRecord(receiptSignature,{...deps,rpc:async(method,params)=>{
    assert.equal((params[1] as {commitment:string}).commitment,'finalized');
    const tx:any=await deps.rpc(method,params);
    if(params[0]===swapSignature){
      const {message}=tx.transaction;
      message.accountKeys.push({...key(account),source:'lookupTable'});
      tx.meta.preBalances.push(1346200);
      tx.meta.postBalances.push(0);
      tx.meta.fee=5000;
      tx.meta.postBalances[0]=tx.meta.preBalances[0]+change+(closed&&destination===wallet?2039280:0);
      if(account===volume){
        message.instructions.unshift(pumpClose);
        for(const group of tx.meta.innerInstructions)group.index++;
      }else message.instructions.push(extraClose);
      edit?.(tx);
    }
    return tx;
  }});
}

test('a pump.fun refund and other wallet debits do not change the independently traced payout',async()=>{
  const r=await withRefund();
  assert.equal(isExitRecord(r,receiptSignature),true);
  assert.equal(r.swap.solChangeLamports,'1197085');
  assert.equal(r.swap.otherRefundLamports,'1346200');assert.equal(r.swap.otherRefundPump,true);
  const b=receiptBreakdown(r),lines=receiptLines(b);
  assert.equal(b.received,40000n);assert.equal(b.otherRefund,1346200n);
  assert.equal(b.unattributed,-184115n);
  assert.equal(b.received+b.depositReturned!+b.otherRefund-b.fees+b.unattributed,b.total);assert.equal(b.total,3231365n);
  assert.deepEqual(lines[0],{label:'Received from the sale',value:'0.00004 SOL'});
  assert.ok(lines.some(l=>l.label==='Also refunded from your pump.fun volume account'&&l.value==='0.0013462 SOL'));
  assert.equal(lines.at(-1)!.value,'+0.003231365 SOL');
  const saved=receiptFile(r,b);
  assert.equal(saved.lamports.otherRefund,'1346200');assert.equal(saved.lamports.receivedFromSale,'40000');
  assert.match(cardStrings(receiptCardModel(b,{at:r.swap.at})).join(' '),/refund.*0\.0013462 SOL/i);
  for(const invalid of [{otherRefundLamports:'-1'},{otherRefundLamports:1346200},{otherRefundPump:'true'},{otherRefundPump:undefined},{otherRefundLamports:'0'},{otherRefundLamports:null}])
    assert.equal(isExitRecord({...r,swap:{...r.swap,...invalid}},receiptSignature),false);
});

test('a swap-closed source and a separate SPL close are split exactly once, including when evidence is missing',async()=>{
  const r=await withRefund(true,wallet,other,1381200);
  assert.equal(r.swap.otherRefundPump,false);
  const b=receiptBreakdown(r,'2039280');
  assert.equal(b.received,40000n);assert.equal(b.otherRefund,1346200n);assert.equal(b.depositReturned,2039280n);
  assert.equal(b.received+b.depositReturned+b.otherRefund-b.fees,b.total);
  assert.ok(receiptLines(b).some(l=>l.label==='Also received from another account'));
  const together=receiptBreakdown(r,null);
  assert.equal(together.saleAndDeposit,null);assert.equal(together.received,40000n);
  const away=receiptBreakdown(await withRefund(true,other),'2039280');
  assert.equal(away.received,40000n);assert.equal(away.depositReturned,0n);
  assert.equal(away.unattributed,-184115n);
  const negative=receiptBreakdown(await withRefund(true),'2039280');
  assert.equal(negative.received,40000n);assert.equal(negative.depositReturned,2039280n);
  assert.equal(negative.unattributed,-184115n);
});

test('a close paid elsewhere is not a refund, and mixed refunds do not all get labelled pump.fun',async()=>{
  const paidElsewhere=await withRefund(false,wallet,other,35000,tx=>{
    tx.transaction.message.instructions[1]={programId:TOKEN,parsed:{type:'closeAccount',info:{account:other,destination:mint,owner:wallet}}};
  });
  assert.equal(paidElsewhere.swap.otherRefundLamports,'0');assert.equal(receiptBreakdown(paidElsewhere).received,40000n);
  const mixed=await withRefund(false,wallet,other,2131200,tx=>{
    tx.transaction.message.accountKeys.push(key(volume));
    tx.meta.preBalances.push(750000);tx.meta.postBalances.push(0);
    tx.meta.innerInstructions[0].instructions.push(pumpClose);
  });
  assert.equal(mixed.swap.otherRefundLamports,'2096200');assert.equal(mixed.swap.otherRefundPump,false);
  assert.equal(receiptBreakdown(mixed).received,40000n);
});

test('unresolved account attribution is not a zero refund and never reappears as sale proceeds',async()=>{
  for(const edit of [(tx:any)=>tx.meta.innerInstructions=null,(tx:any)=>tx.meta.preBalances.pop(),
    (tx:any)=>tx.transaction.message.instructions=[],(tx:any)=>tx.transaction.message.instructions[0]={...pumpClose,data:'not valid'},
    (tx:any)=>tx.transaction.message.instructions[0]={...pumpClose,programId:other},
    (tx:any)=>tx.transaction.message.instructions[0]={programId:TOKEN,parsed:{type:'closeAccount',info:{account:volume}}},
    (tx:any)=>tx.transaction.message.instructions.push({programId:'11111111111111111111111111111111',parsed:{type:'transfer',info:{lamports:'invalid'}}})]){
    const r=await withRefund(false,wallet,volume,1197085,edit);
    assert.equal(isExitRecord(r,receiptSignature),true);assert.equal(r.swap.otherRefundLamports,null);
    const b=receiptBreakdown(r);
    assert.equal(b.otherRefund,null);assert.equal(b.total,3231365n);
    assert.equal(receiptFile(r,b).lamports.otherRefund,null);
    assert.doesNotMatch(JSON.stringify(receiptLines(b)),/0\.001202085 SOL/);
    if(b.received===null)assert.match(cardStrings(receiptCardModel(b,{at:r.swap.at})).join(' '),/unknown|could not/i);
  }
  const r=await withRefund();
  const legacy={...r,swap:{feeLamports:'5000',solChangeLamports:'1197085',at:null}};
  assert.equal(isExitRecord(legacy,receiptSignature),true);assert.equal(receiptBreakdown(legacy).received,null);
});

test('exit JSON, CSV and PDF report the separate refund without changing the observed wallet change',async()=>{
  const {reportHandler}=await import('../lib/server/report-handler.ts');
  const r=await withRefund();
  const get=reportHandler({getEvidence:async()=>null,exits:{read:async()=>r,durable:()=>false}});
  const exportAs=(format:string)=>get(new Request('http://localhost/api/report?cluster=mainnet-beta&signature='+receiptSignature+'&format='+format));
  const sale=(await (await exportAs('json')).json()).records[0].sale;
  assert.equal(sale.solChangeLamports,'1197085');assert.equal(sale.otherRefundLamports,'1346200');assert.equal(sale.otherRefundPump,true);
  const csv=await (await exportAs('csv')).text(),pdf=await (await exportAs('pdf')).text();
  for(const text of [csv,pdf]){
    assert.match(text,/Other account refund/);assert.match(text,/1346200/);assert.match(text,/pump\.fun/);
    assert.match(text,/1197085/);assert.match(text,/3231365/);
  }
});

test('a swap that closes the account counts its deposit once, and a different deposit destination is reported accurately',async()=>{
  const toWallet=await exitRecord(receiptSignature,chain(true,wallet) as never);
  assert.equal(toWallet.closeStatus,'closed-by-swap');
  const both=receiptBreakdown(toWallet as never,'2039280');
  assert.equal(both.received,40000n,'the deposit is taken out of the swap change once');
  assert.equal(both.depositReturned,2039280n);
  assert.equal(both.received!+both.depositReturned!-both.fees,both.total);
  assert.equal(both.total,2069251n);
  assert.match(both.note,/counted once/);
  // The finalized close independently establishes the amount, even when the archive is missing.
  const unknown=receiptBreakdown(toWallet as never,null);
  assert.equal(unknown.received,40000n);assert.equal(unknown.saleAndDeposit,null);assert.equal(unknown.total,2069251n);
  assert.match(unknown.note,/counted once/);
  assert.equal(receiptLines(unknown)[0].label,'Received from the sale');
  assert.equal(receiptBreakdown(toWallet as never,'999999999999').depositReturned,2039280n,'archived quotes cannot change a finalized deposit amount');
  // A deposit that went to another address never reaches the wallet, even when the evidence says what it was.
  const elsewhere=await exitRecord(receiptSignature,chain(true,other) as never);
  const away=receiptBreakdown(elsewhere as never,'2039280');
  assert.equal(away.depositTo,'other');assert.equal(away.depositAddress,other);assert.equal(away.depositReturned,0n);
  assert.equal(away.received,40000n);assert.equal(away.total,29971n);
  assert.equal(away.received!-away.fees,away.total);
  assert.match(away.note,/sent the account deposit to/);
  assert.equal(receiptLines(away).find(l=>l.label.startsWith('Account deposit'))!.value,'0 SOL');
  assert.equal(evidenceDeposit({evidence:{accountDepositLamports:'2039280'}},true),'2039280');
  assert.equal(evidenceDeposit({evidence:{accountDepositLamports:'2039280'}},null),'2039280');
  assert.equal(evidenceDeposit({evidence:{accountDepositLamports:'2039280'}},false),null,'evidence that does not match the receipt hash is not used');
  assert.equal(evidenceDeposit({evidence:null},null),null);
});

test('the saved receipt file says it contains the wallet and signatures',async()=>{
  const r=await exitRecord(receiptSignature,chain(false,wallet) as never);
  const file=receiptFile(r as never,receiptBreakdown(r as never));
  assert.equal(file.lamports.totalWalletChange,'2069251');assert.equal(file.lamports.depositReturned,'2039280');
  assert.match(file.note,/contains the wallet address and signatures/);
  assert.equal(file.receiptSignature,receiptSignature);
});

// ---- read-only results and previews never sign ----
test('read-only results never contain signable transaction bytes',()=>{
  const walk=(value:unknown,path:string,found:string[])=>{
    if(Array.isArray(value))value.forEach((v,i)=>walk(v,path+'['+i+']',found));
    else if(value&&typeof value==='object')for(const [k,v] of Object.entries(value)){
      if(/^(transaction|base64|serializedTransaction|signedTransaction)$/i.test(k))found.push(path+'.'+k);
      walk(v,path+'.'+k,found);
    }
  };
  const found:string[]=[];walk(recordedCheck,'recorded',found);
  assert.deepEqual(found,[]);
  const text=JSON.stringify(recordedCheck);
  assert.equal(/"AQ[A-Za-z0-9+/=]{200,}/.test(text),false,'no long base64 transaction string');
  assert.equal(recordedCheck.readOnly,true);
});

test('previews and the recorded example never request a wallet signature, and only a connected order can reach the signing step',()=>{
  const page=readFileSync(new URL('../ui/workbench.tsx',import.meta.url),'utf8');
  const between=(from:string,to:string)=>{const a=page.indexOf(from),b=page.indexOf(to,a);assert.ok(a>=0&&b>a,from);return page.slice(a,b).replace(/^\s*\/\/.*$/gm,'');};
  const preview=between('async function requestPreview','async function checkScan');
  assert.match(preview,/step:'preview'/);
  assert.doesNotMatch(preview,/signTransaction|signVersioned|signMessage|simulate\(|sendReviewed|step:'order'|step:'receipt'/);
  assert.doesNotMatch(between('async function checkScan','async function findBought'),/signTransaction|signVersioned|sendReviewed|step:'order'/);
  // "Review this balance" only records a target and switches mode. It requests nothing and signs nothing.
  const review=between('function reviewBalance','function leaveAlone');
  assert.doesNotMatch(review,/fetch\(|signTransaction|signVersioned|sendReviewed|prepareExit/);
  // The order is fetched only once a wallet is connected and the account has been verified.
  assert.match(between('// Open the balance once its wallet','// The observed receipt'),/verifySource\(target,wallet,row\)[\s\S]*prepareExit\(row\)/);
  // The recorded example offers no review button.
  assert.doesNotMatch(between('{showRecorded&&<section id="example"','<section id="desk"'),/onReview=/);
});

// ---- the share card ----
test('the share card has no address or signature by default, and it carries the CoinGecko attribution',async()=>{
  const live=checkCardModel({unpriced:7,clear:4,uncertain:3,totalText:'$0.93',recorded:false,at:'2026-12-12T10:21:00.000Z'});
  const text=cardStrings(live).join('\n');
  assert.match(text,/7 tokens had no reported price/);
  assert.match(text,/4 showed a clear benefit from selling/);
  assert.match(text,/\$0\.93/);assert.match(text,/No sale made/);
  assert.match(text,/Powered by CoinGecko API/);
  assert.match(text,/12 Dec 2026|12 December 2026/);
  assert.doesNotMatch(text,/[1-9A-HJ-NP-Za-km-z]{32,}/,'no address, token account or signature');
  assert.match(cardStrings(checkCardModel({unpriced:1,clear:0,uncertain:0,totalText:'$0',recorded:true,at:'2026-12-12T10:21:00.000Z'})).join('\n'),/RECORDED EXAMPLE[\s\S]*None showed a clear benefit/);

  const r=await exitRecord(receiptSignature,chain(false,wallet) as never);
  const b=receiptBreakdown(r as never);
  const receiptText=cardStrings(receiptCardModel(b,{at:r.swap.at})).join('\n');
  for(const secret of [wallet,source,mint,swapSignature,receiptSignature,evidenceHash])assert.equal(receiptText.includes(secret),false);
  assert.doesNotMatch(receiptText,/[1-9A-HJ-NP-Za-km-z]{32,}/);
  assert.match(receiptText,/Total wallet change/);assert.match(receiptText,/\+0\.002069251 SOL/);
  assert.equal(cardStrings(receiptCardModel(b,{at:r.swap.at,signature:swapSignature})).join('\n').includes(swapSignature),true,'the signature appears only when the user opts in');

  // Everything that is actually drawn: nothing but the model's strings.
  const drawn:string[]=[];
  const ctx={fillStyle:'',font:'',textBaseline:'',fillRect:()=>{},fillText:(t:string)=>{drawn.push(t);},measureText:(t:string)=>({width:t.length*12})};
  drawCard(ctx,live);
  assert.ok(drawn.length>=6);
  assert.equal(drawn.some(t=>/[1-9A-HJ-NP-Za-km-z]{32,}/.test(t)),false);
  assert.ok(drawn.some(t=>t.includes('Powered by CoinGecko API')));
  assert.deepEqual(CARD,{width:1200,height:630});
});

// ---- review round K3 fixes ----
test('a sale in flight blocks preparing another balance, so its receipt state is never wiped',()=>{
  assert.equal(saleInFlight({swapSignature},null,wallet),true,'sent but no receipt yet');
  assert.equal(saleInFlight({swapSignature,receiptSignature},null,wallet),true);
  assert.equal(saleInFlight({swapSignature,receiptConfirmed:true},null,wallet),false);
  assert.equal(saleInFlight(null,wallet,wallet),true,'a saved unfinished sale for this wallet, before it is restored on screen');
  assert.equal(saleInFlight(null,other,wallet),false);
  assert.equal(saleInFlight(null,null,wallet),false);
  assert.match(finishFirstNote,/Finish that receipt first/);
  const page=readFileSync(new URL('../ui/workbench.tsx',import.meta.url),'utf8');
  assert.match(page,/async function prepareExit\(row:Row\)\{[^]*?saleInFlight\(exit,savedExit\(\)\?\.wallet,wallet\)[^]*?setBusy\(true\);setError\(''\);setExit\(null\)/,'the guard runs before the state is cleared');
  assert.match(page,/saleInFlight\(exit,savedExit\(\)\?\.wallet,wallet\)\)\{setReviewNote\(finishFirstNote\)[^]*?void prepareExit\(row\)/,'the auto-open path says why it did not open');
});
test('a restored sale checks Solana read-only and never leaves a wrong "not confirmed" claim',()=>{
  const page=readFileSync(new URL('../ui/workbench.tsx',import.meta.url),'utf8');
  const restore=page.slice(page.indexOf('const saved=savedExit();'),page.indexOf('function actionPath'));
  assert.match(restore,/getSignatureStatuses\(\[swapSignature\]/);
  assert.match(restore,/saleConfirmed:true/);
  assert.doesNotMatch(restore,/signAndSend|signTransaction|sendRawTransaction|runExit/,'the restore check cannot sign or send');
  assert.doesNotMatch(stageText['sale-sent'].body,/Solana has not confirmed/);
  assert.equal(exitStage({swapSignature,saleConfirmed:true}),'sale-confirmed');
  assert.equal(nextExitStep({swapSignature,saleConfirmed:true}),'finish-receipt','a confirmed sale is never signed again');
});
test('the share card detail block ends above the date line even with a signature',()=>{
  const r=receiptBreakdown({kind:'jupiter-exit',signature:receiptSignature,swapSignature,wallet,source,mint,amount:'1000',evidenceHash,swap:{feeLamports:'5000',solChangeLamports:'40000',at:null},close:{feeLamports:'5000',solChangeLamports:'2034280',at:null},netSolChangeLamports:'2069251'} as never);
  const model=receiptCardModel(r,{at:'2026-12-13T10:00:00.000Z',signature:swapSignature});
  for(const width of [10,12,14]){
    const rows:{t:string;y:number}[]=[];
    drawCard({fillStyle:'',font:'',textBaseline:'',fillRect:()=>{},fillText:(t:string,_x:number,y:number)=>{rows.push({t,y});},measureText:(t:string)=>({width:t.length*width})},model);
    const date=rows.find(x=>x.t.startsWith('Confirmed'))!;
    const detail=rows.filter(x=>x!==date&&x.y>300&&x.y<CARD.height-64-30);
    assert.ok(detail.length>0);
    assert.ok(Math.max(...detail.map(x=>x.y))<=date.y-30,'width '+width+': the last detail line sits clear of the date line');
    assert.ok(rows.some(x=>model.detail.some(d=>d.includes(x.t))&&x.t.length>0));
  }
});
test('the closed-by-swap split says it uses the deposit recorded before the sale',()=>{
  const base={kind:'jupiter-exit',signature:receiptSignature,swapSignature,wallet,source,mint,amount:'1000',evidenceHash,closeStatus:'closed-by-swap',swap:{feeLamports:'5000',solChangeLamports:'2074000',at:null,otherRefundLamports:'0',otherRefundPump:false},close:{feeLamports:'5000',solChangeLamports:'-5000',at:null},netSolChangeLamports:'2064000'} as never;
  assert.match(receiptBreakdown(base,'2039280').note,/recorded before the sale/);
  assert.equal(receiptBreakdown(base,'2039280').received,39720n);
});
test('raw amounts are shown as token units and the minimum is labelled for the reader',()=>{
  const m=verifySource({account:source,mint,amount:'1250000',owner:wallet,decimals:6},wallet,{address:source,mint,amount:'1251000'}) as {message:string};
  assert.match(m.message,/\(1\.25 became 1\.251\)/);
  assert.doesNotMatch(m.message,/raw units/);
  const a=snapshot(terms('40000') as never,undefined),b=snapshot({...terms('40000'),quote:{...terms().quote,minOutLamports:'20000'}} as never,undefined);
  assert.ok(compareSnapshots(a,b).changes.some(c=>c.label==="Lowest you'd receive"));
});
test('the result share card counts everything checked, not only what a minimum leaves visible',()=>{
  const page=readFileSync(new URL('../ui/workbench.tsx',import.meta.url),'utf8');
  assert.match(page,/all=summarizeChecks\(items,null\)/);
  assert.match(page,/checkCardModel\(\{unpriced:all\.unpriced,clear:all\.clear\.length,uncertain:all\.uncertain\.length/);
});

// ---- a wallet that never answers must release the page ----
test('a wallet call that never settles times out, and the busy flag is released in finally',async()=>{
  assert.equal(WALLET_CONNECT_MS,30_000);assert.equal(WALLET_SIGN_MS,60_000);
  let busy=false,lock=false,shown='';
  const run=async(call:()=>Promise<unknown>,receipt:boolean)=>{
    lock=true;busy=true;
    try{await withWalletTimeout(call,20);}
    catch(e){shown=isWalletTimeout(e)?timeoutMessage('Phantom',receipt):String(e);}
    finally{lock=false;busy=false;}
  };
  await run(()=>new Promise(()=>{}),false);
  assert.equal(busy,false);assert.equal(lock,false);
  assert.equal(shown,'Phantom did not respond. Open the Phantom extension, unlock it, and try again. Nothing was signed.');
  await run(()=>new Promise(()=>{}),true);
  assert.equal(busy,false);
  assert.match(shown,/the sale is safe and saved/);
});
test('a prompt answer passes through, a rejection stays a rejection, and a late answer is ignored',async()=>{
  assert.equal(await withWalletTimeout(async()=>'ok',1000),'ok');
  await assert.rejects(withWalletTimeout(()=>Promise.reject(Object.assign(Error('User rejected'),{code:4001})),1000),e=>!isWalletTimeout(e)&&isWalletCancel(e));
  await assert.rejects(withWalletTimeout(()=>{throw Error('sync');},1000),/sync/);
  await assert.rejects(withWalletTimeout(()=>new Promise(r=>setTimeout(()=>r('late'),60)),10),isWalletTimeout);
  await new Promise(r=>setTimeout(r,90));
});
test('every wallet call in the page is raced against a deadline',()=>{
  const page=['workbench','wallet-provider'].map(file=>readFileSync(new URL('../ui/'+file+'.tsx',import.meta.url),'utf8')).join('\n');
  assert.equal(page.match(/await provider\.sign\w+\(/g)?.length??0,0,'no direct wallet signing call is left');
  assert.equal(page.match(/withWalletTimeout\(/g)!.length>=7,true);
  assert.match(page,/withWalletTimeout\(\(\)=>Promise\.resolve\(p\.connect\(\)\),WALLET_CONNECT_MS\)/);
  assert.match(page,/finally\{saleLock\.current=false;setBusy\(false\);\}/);
});

// ---- picking the right wallet-standard entry ----
const entry=(name:string,features:string[],tag:string)=>({name,tag,features:Object.fromEntries(features.map(f=>[f,{}])),chains:[] as string[],accounts:[]});
test('the wallet-standard entry that signs and is not a proxy wins when names collide',()=>{
  const proxy=entry('Phantom',['standard:connect','solana:signTransaction','okx:extra'],'proxy');
  const noSign=entry('Phantom',['standard:connect'],'nosign');
  const real=entry('Phantom',['standard:connect','solana:signTransaction','phantom:x'],'real');
  const other=entry('Backpack',['solana:signTransaction'],'other');
  assert.deepEqual(rankRegistered([noSign,proxy,real,other],'Phantom').map(w=>w.tag),['real','proxy']);
  assert.deepEqual(rankRegistered([proxy,noSign],'Phantom').map(w=>w.tag),['proxy']);
  assert.deepEqual(rankRegistered([noSign],'Phantom').map(w=>w.tag),['nosign']);
  assert.deepEqual(rankRegistered([other],'Phantom'),[]);
  const none=pickAdapter([noSign,proxy] as never,'Phantom','mainnet-beta');
  assert.equal(none.adapter,undefined);assert.equal(none.named,1);
});

// ---- the saved unfinished sale ----
test('the finish-your-sale panel follows the saved wallet and the connected wallet',()=>{
  assert.equal(finishState(null,wallet,true).state,'hidden');
  assert.equal(finishState(wallet,'',false).state,'connect');
  assert.equal(finishState(wallet,wallet,false).state,'connect');
  const wrong=finishState(wallet,other,true);
  assert.equal(wrong.state,'wrong-wallet');assert.match(wrong.message,/Nothing was signed or sent/);
  assert.equal(finishState(wallet,wallet,true).state,'ready');
});

test('a network call that never answers ends with the given words',async()=>{
  await assert.rejects(withDeadline(()=>new Promise<never>(()=>{}),20,'Solana did not answer. Nothing was signed.'),/Solana did not answer\. Nothing was signed\./);
  assert.equal(await withDeadline(async()=>'ok',1000,'late'),'ok');
  await assert.rejects(withDeadline(async()=>{throw Error('boom');},1000,'late'),/boom/);
});
