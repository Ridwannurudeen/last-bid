import test from 'node:test';
import assert from 'node:assert/strict';
import {PublicKey,Transaction,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {refreshSaleDraft} from '../ui/wallet.ts';
import {approvalChanges} from '../ui/journey.ts';

test('a one-lamport change during approval requires a new decision',()=>{
  const before={out:'1000000',min:'990000',fee:'5000',closeFee:'5000',deposit:'10000',feesComplete:true,sim:'passed' as const,sourceClosed:false,advantage:995000n,verdict:'sell'};
  assert.equal(approvalChanges(before,before).material,false);
  assert.equal(approvalChanges(before,before,{status:'passed'},{status:'passed',otherAccountsRefundLamports:'1'}).material,true);
  for(const field of ['out','min','fee','closeFee','deposit']){
    const result=approvalChanges(before,{...before,[field]:String(BigInt(before[field])+1n)});
    assert.equal(result.material,true);
    assert.notEqual(result.changes[0].before,result.changes[0].after);
  }
});

test('legacy refresh replaces the blockhash and never reuses signed bytes',async()=>{
  const payerKey=PublicKey.default,blockhash=payerKey.toBase58();
  const tx=new VersionedTransaction(new TransactionMessage({payerKey,recentBlockhash:blockhash,instructions:[]}).compileToLegacyMessage());
  const draft=()=>({transactions:[{base64:Buffer.from(tx.serialize()).toString('base64'),blockhash,lastValidBlockHeight:3,summary:{networkFeeLamports:'5000'}}]});
  const next=new PublicKey(new Uint8Array(32).fill(7)).toBase58();
  const rpc={getLatestBlockhash:async()=>({blockhash:next,lastValidBlockHeight:100}),getFeeForMessage:async()=>({value:5001})};
  const {transactions:[offer]}=await refreshSaleDraft(draft(),rpc);
  assert.equal(Transaction.from(Buffer.from(offer.base64,'base64')).recentBlockhash,next);
  assert.equal(offer.summary.networkFeeLamports,'5001');
  assert.equal(offer.lastValidBlockHeight,100);
  tx.signatures[0][0]=1;
  await assert.rejects(refreshSaleDraft(draft(),rpc),/could not be verified/);
});

test('an unsigned native packet gets a new confirmation height and fee split without mutating its review',async()=>{
  const payerKey=PublicKey.default,blockhash=payerKey.toBase58();
  const tx=new VersionedTransaction(new TransactionMessage({payerKey,recentBlockhash:blockhash,instructions:[]}).compileToV0Message());
  const base64=Buffer.from(tx.serialize()).toString('base64');
  const draft={transactions:[],packet:{base64,blockhash,lastValidBlockHeight:3,networkFeeLamports:'5000',items:[0,1].map(()=>({summary:{networkFeeLamports:'2500'}}))}};
  const next=new PublicKey(new Uint8Array(32).fill(5)).toBase58();
  const fresh=await refreshSaleDraft(draft,{getLatestBlockhash:async()=>({blockhash:next,lastValidBlockHeight:100}),getFeeForMessage:async message=>{
    assert.equal(message.recentBlockhash,next);
    return {value:5001};
  }});
  assert.equal(fresh.packet.lastValidBlockHeight,100);
  assert.equal(VersionedTransaction.deserialize(Buffer.from(fresh.packet.base64,'base64')).message.recentBlockhash,next);
  assert.deepEqual(fresh.packet.items.map(item=>item.summary.networkFeeLamports),['2501','2500']);
  assert.equal(draft.packet.base64,base64);
  assert.equal(draft.packet.lastValidBlockHeight,3);
});
