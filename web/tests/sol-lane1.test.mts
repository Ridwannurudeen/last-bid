import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {ComputeBudgetProgram,SystemProgram,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import * as model from '../ui/model.ts';
import * as wallet from '../ui/wallet.ts';
import type {RecordedCheck,Row} from '../ui/model.ts';

const workbench=readFileSync(new URL('../ui/workbench.tsx',import.meta.url),'utf8');
const recording=JSON.parse(readFileSync(new URL('../ui/recorded-check.json',import.meta.url),'utf8')) as RecordedCheck;
const owner=SystemProgram.programId;
const tx=()=>new VersionedTransaction(new TransactionMessage({payerKey:owner,recentBlockhash:owner.toBase58(),instructions:[]}).compileToV0Message());
const signatureBytes=new Uint8Array(64).fill(7);
const signature=wallet.signatureId(signatureBytes);
const burn={wallet:owner.toBase58(),source:'source',mint:'mint',amount:'10',evidenceHash:'ab'.repeat(32),blockhash:owner.toBase58(),burnFeeLamports:'5000',accountDepositLamports:'1513840'};

test('burn binds the transaction ID to the signature slot and sends the complete signed transaction',async t=>{
  assert.doesNotMatch(workbench,/signatureId\(serialized\)/,'the burn handler passed a transaction to a 64-byte signature decoder');
  t.mock.method(crypto.subtle,'verify',async()=>true);
  const unsigned=tx(),signed=tx();signed.signatures[0]=signatureBytes;
  const submitted:string[]=[];
  const rpc={getFeeForMessage:async()=>({value:5000,context:{slot:1}}),sendRawTransaction:async(bytes:Uint8Array)=>{
    assert.deepEqual(bytes,signed.serialize());
    assert.deepEqual(submitted,[signature]);
    return signature;
  }};
  await wallet.submitBurn(unsigned,burn,async()=>signed,rpc,x=>submitted.push(x));
  assert.deepEqual(submitted,[signature]);
});

test('burn accounts for the signed priority fee and refuses zero net',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  const message=TransactionMessage.decompile(tx().message);
  message.instructions.push(ComputeBudgetProgram.setComputeUnitLimit({units:60000}),ComputeBudgetProgram.setComputeUnitPrice({microLamports:5000}));
  const signed=new VersionedTransaction(message.compileToV0Message());
  signed.signatures[0]=signatureBytes;
  const sent:Uint8Array[]=[],expected:string[]=[];
  const submit=(accountDepositLamports:string)=>wallet.submitBurn(tx(),{...burn,accountDepositLamports},async()=>signed,{
    getFeeForMessage:async m=>({value:m.compiledInstructions.length?5300:5000,context:{slot:1}}),
    sendRawTransaction:async bytes=>{sent.push(Uint8Array.from(bytes));return signature;},
  },(_,net)=>expected.push(net));
  await assert.rejects(submit('5300'),/positive/);
  await submit('6000');
  assert.deepEqual(expected,['700']);
  assert.deepEqual(sent,[signed.serialize()]);
});
test('a stale or repriced burn never opens the wallet',async()=>{
  for(const value of [null,4999,5001]){
    await assert.rejects(wallet.submitBurn(tx(),burn,async()=>assert.fail('must refresh before signing'),{
      getFeeForMessage:async()=>({value,context:{slot:1}}),
      sendRawTransaction:async()=>assert.fail('nothing to send'),
    },()=>assert.fail('no pending burn')),/network fee/);
  }
});
test('wallet cancellation never submits a burn or leaves a success state',async()=>{
  await assert.rejects(wallet.submitBurn(tx(),burn,async()=>{throw Error('Approval cancelled');},{
    getFeeForMessage:async()=>({value:5000,context:{slot:1}}),
    sendRawTransaction:async()=>{assert.fail('a cancelled approval must not send');},
  },()=>assert.fail('a cancelled approval has no submitted signature')), /Approval cancelled/);
});

const confirmed=(err:object|null,confirmationStatus:'confirmed'|'finalized'='finalized')=>({
  getSignatureStatuses:async(ids:string[],args:unknown)=>{
    assert.deepEqual(ids,[signature]);assert.deepEqual(args,{searchTransactionHistory:true});
    return {context:{slot:1},value:[{slot:1,confirmations:null,err,confirmationStatus}]};
  },isBlockhashValid:async()=>({value:true,context:{slot:1}}),
});
const receipt={...burn,kind:'last-bid-burn',cluster:'mainnet-beta',signature,depositReturnedLamports:'1513840',
  burn:{feeLamports:'5000',solChangeLamports:'1508840',at:null},netSolChangeLamports:'1508840'};

test('a failed or unfinalized burn cannot issue a success receipt',async()=>{
  const noLookup=async()=>{assert.fail('a non-finalized or failed execution must never read a receipt');};
  assert.equal((await wallet.readBurnReceipt({...burn,signature},confirmed({InstructionError:[0,'InvalidArgument']}),noLookup)).kind,'failed');
  assert.equal((await wallet.readBurnReceipt({...burn,signature},confirmed(null,'confirmed'),noLookup)).kind,'pending');
});

test('burn success reads finalized receipt identity, deposit, and fee from the receipt response',async()=>{
  const read=(record:unknown,status=200)=>async(url:RequestInfo|URL)=>{
    assert.equal(url,'/api/receipt?cluster=mainnet-beta&signature='+signature);
    return Response.json(record,{status});
  };
  const result=await wallet.readBurnReceipt({...burn,signature},confirmed(null),read(receipt));
  assert.equal(result.kind,'verified');
  if(result.kind==='verified'){
    assert.equal(result.record.depositReturnedLamports,'1513840');
    assert.equal(result.record.netSolChangeLamports,'1508840');
  }
  assert.equal((await wallet.readBurnReceipt({...burn,signature},confirmed(null),read({status:'pending'},202))).kind,'pending');
  await assert.rejects(wallet.readBurnReceipt({...burn,signature},confirmed(null),read({...receipt,source:'wrong'})),/does not match/);
  assert.match(workbench,/burnDone\.depositReturnedLamports/);
});

test('the recording leads with both small-market outcomes and keeps both reserves visible without prices',()=>{
  const all=model.recordedItems(recording),pair=model.recordedItems(recording,'small');
  assert.equal(all.length,7);
  assert.deepEqual(pair.map(x=>[x.name,x.lamports,model.usdText(x.reserveUsd)]),[['Stockcat',807865n,'$442.04'],['people out of resources',-5068n,'$494.64']]);
  for(const x of pair){
    assert.match(model.marketBadge(x,recording.solUsd.micros),/no reported price.*indexed pools.*Gross Jupiter offer/i);
    assert.match(x.extras.join(' '),/0\.000682375 SOL.*separate account/i);
  }
  assert.equal(model.summarizeChecks(all,model.minDifferenceLamports('0.10',{solUsdMicros:recording.solUsd.micros,solUsdAt:recording.solUsd.at},Date.parse(recording.solUsd.at))).clear.length,1);
  assert.match(workbench,/function openExample\(\)\{\s*setRecordedScope\('small'\)/);
  assert.match(workbench,/searchParams\.delete\('example'\)/);
  const example=workbench.slice(workbench.indexOf('{showRecorded&&'),workbench.indexOf('<DepositContext.Provider value={positions}>'));
  assert.doesNotMatch(example,/onReview=|signVersionedTransaction|sendReviewed/);
});

test('a marked balance with a definitive no-route result stays prominent and recommends checking again',()=>{
  const row={...recording.rows[0].row,quote:{kind:'no_route'}} as Row;
  row.marketComparison={...row.marketComparison!,amountRaw:row.amount,markUsd:'2',market:{...row.marketComparison!.market,available:true,priceUsd:'1'}};
  const item=model.liveCheckItem(row,undefined,true);
  assert.equal(item.verdict,'no_route');
  assert.match(model.checkReason(item),/CoinGecko estimates this balance at \$2\.00.*check again later/i);
  assert.match(model.checkReason(item),/Earlier scan, .* UTC · CoinGecko/);
  assert.deepEqual(model.summarizeChecks([item]).checkAgain,[item]);
});

test('a failed provider read, an unchecked balance, failed simulation and absent price stay distinct',()=>{
  const row=recording.rows[0].row as Row;
  const timeout=model.liveCheckItem(row,undefined,false,true);
  const unchecked=model.liveCheckItem(row);
  const failed=model.liveCheckItem(row,{...recording.rows[0].preview,simulation:{status:'failed'}});
  assert.deepEqual([timeout.verdict,unchecked.verdict,failed.verdict],['unavailable','unchecked','failed']);
  assert.match(model.marketBadge(timeout,null),/check unavailable/i);
  assert.match(model.marketBadge(unchecked,null),/not checked/i);
  assert.doesNotMatch([timeout,unchecked,failed].map(model.checkReason).join(' '),/worthless|burning came out ahead/i);
  const unpriced=model.checkItem({key:'x',mint:'m',priceUsd:null,reserveUsd:'442.04'});
  const unavailable=model.checkItem({key:'y',mint:'m'});
  assert.match(model.marketBadge(unpriced,null),/no reported price.*\$442\.04/i);
  assert.match(model.marketBadge(unavailable,null),/market data unavailable/i);
});

test('Stockcat’s unavailable preview market does not reuse the scan’s absent price or reserves',()=>{
  const {row,preview}=recording.rows[0];
  const item=model.liveCheckItem(row as Row,{...preview,market:{...preview.market,available:false}});
  assert.equal(item.priced,null);
  assert.equal(item.reserveUsd,null);
  assert.match(model.marketBadge(item,null),/CoinGecko: market data unavailable/);
  assert.doesNotMatch(model.marketBadge(item,null),/no reported price|\$442\.04/);
  assert.match(model.checkReason(item),/market comparison is unknown/);
  assert.equal(model.summarizeChecks([item]).unpriced,0);
});

test('burn balance formatting retains exact u64 units and rejects unverified amounts or decimals',()=>{
  assert.equal(model.burnBalance('100',2),'1');
  assert.equal(model.burnBalance('100',25),'100 raw units (25 decimals)');
  assert.equal(model.burnBalance('18446744073709551615',255),'18446744073709551615 raw units (255 decimals)');
  for(const decimals of [null,-1,1.5,256])assert.equal(model.burnBalance('100',decimals),null);
  for(const amount of ['0','1.5','18446744073709551616'])assert.equal(model.burnBalance(amount,25),null);
});

test('recovery exposes distinct read and signing controls backed by saved signatures',()=>{
  const swapSignature=signature,receiptSignature='3'.repeat(88);
  const states=[{swapSignature},{swapSignature,saleConfirmed:true},{swapSignature,receiptSignature},{swapSignature,receiptSignature,receiptConfirmed:true}];
  assert.deepEqual(states.map(x=>model.exitRecovery(x).action),['check-sale','sign-receipt','check-receipt','open-receipt']);
  assert.doesNotMatch(model.exitRecovery(states[0]).title,/confirmed|sent/i);
  assert.doesNotMatch(model.exitRecovery(states[2]).title,/confirmed|sent/i);
  assert.equal(new Set(states.map(x=>model.exitRecovery(x).label)).size,4);
  assert.match(workbench,/swapSignature=signature;setExit\(.*\);\s*await sendReviewed/s);
  assert.doesNotMatch(workbench,/choose Sell with a wallet/);
});
