import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PublicKey,SystemProgram,Transaction,TransactionInstruction,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {inspectExitSwap,inspectExitReceipt,exitEvidenceHash} from '../ui/wallet.ts';
import {hash} from '../../src/core.ts';

// Structural fixtures only; no keys, signatures or network.
const pk=(s:string)=>new PublicKey(createHash('sha256').update('exit-client '+s).digest());
const wallet=pk('wallet'),other=pk('other'),source=pk('source'),blockhash=pk('bh').toBase58();
const TOKEN=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const MEMO=new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const evidenceHash='cd'.repeat(32),swapSignature='4'.repeat(88);
const v0=(payer:PublicKey,extraSigner?:PublicKey)=>{
  const ix=SystemProgram.transfer({fromPubkey:payer,toPubkey:extraSigner??other,lamports:1});
  if(extraSigner)ix.keys[1].isSigner=true;
  return Buffer.from(new VersionedTransaction(new TransactionMessage({payerKey:payer,recentBlockhash:blockhash,instructions:[ix]}).compileToV0Message()).serialize()).toString('base64');
};
const receipt=(mutate:(close:TransactionInstruction,memo:TransactionInstruction,tx:Transaction)=>void=()=>{})=>{
  const close=new TransactionInstruction({programId:TOKEN,data:Buffer.from([9]),keys:[{pubkey:source,isSigner:false,isWritable:true},{pubkey:wallet,isSigner:false,isWritable:true},{pubkey:wallet,isSigner:true,isWritable:false}]});
  const memo=new TransactionInstruction({programId:MEMO,data:Buffer.from('last-bid:exit:v1:'+evidenceHash+':'+swapSignature),keys:[{pubkey:wallet,isSigner:true,isWritable:false}]});
  const tx=new Transaction({feePayer:wallet,blockhash,lastValidBlockHeight:10});
  mutate(close,memo,tx);
  return tx.add(close,memo).serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
};

test('the swap must be paid and signed only by the connected wallet',()=>{
  assert.equal(inspectExitSwap(v0(wallet),wallet.toBase58()).message.staticAccountKeys[0].toBase58(),wallet.toBase58());
  assert.throws(()=>inspectExitSwap(v0(other),wallet.toBase58()));
  assert.throws(()=>inspectExitSwap(v0(wallet,other),wallet.toBase58()));
});

test('the receipt may only close the sold account back to the wallet and write the reviewed memo',()=>{
  const ok=inspectExitReceipt(receipt(),wallet.toBase58(),source.toBase58(),evidenceHash,swapSignature);
  assert.equal(ok.instructions.length,2);
  const args=[wallet.toBase58(),source.toBase58(),evidenceHash,swapSignature] as const;
  assert.throws(()=>inspectExitReceipt(receipt(c=>{c.keys[1].pubkey=other;}),...args));
  assert.throws(()=>inspectExitReceipt(receipt(c=>{c.data=Buffer.from([3]);}),...args));
  assert.throws(()=>inspectExitReceipt(receipt((c,m)=>{m.data=Buffer.from('last-bid:exit:v1:'+'00'.repeat(32)+':'+swapSignature);}),...args));
  assert.throws(()=>inspectExitReceipt(receipt((c,m,t)=>{t.feePayer=other;}),...args));
  assert.throws(()=>inspectExitReceipt(receipt(),wallet.toBase58(),other.toBase58(),evidenceHash,swapSignature));
});

test('the browser recomputes the evidence hash it will anchor',async()=>{
  const evidence={schema:'last-bid-exit/1',mode:'mainnet-readonly',wallet:wallet.toBase58(),source:source.toBase58(),quote:{outLamports:'40',at:'2026-12-11T00:00:00Z'}};
  assert.equal(await exitEvidenceHash(evidence),hash(evidence));
});

test('the sell-or-burn comparison counts the close and burn fees, calls a tie a tie and refuses to judge incomplete fees',async()=>{
  const {exitComparison,recorded}=await import('../ui/model.ts');
  const terms=(out:string,fees=true,min:string|null='30000')=>({quote:{outLamports:out,minOutLamports:min,networkFeeLamports:'6000',feesComplete:fees},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}});
  assert.deepEqual(exitComparison(terms('40000')),{advantage:34000n,atMinimum:24000n,verdict:'sell'});
  assert.equal(exitComparison(terms('6000')).verdict,'tie');
  assert.equal(exitComparison(terms('2045')).verdict,'burn');
  assert.deepEqual(exitComparison(terms('40000',false,null)),{advantage:34000n,atMinimum:null,verdict:'unknown'});
  for(const r of recorded)if(r.feeLamports)assert.equal(BigInt(r.outLamports)-BigInt(r.feeLamports),r.name==='Solana Inu'?41544n:-6663n);
});

test('a sale that wins at the quote but not at the slippage floor is not called a win, and a one-lamport margin decides',async()=>{
  const {exitComparison}=await import('../ui/model.ts');
  const terms=(out:string,min:string|null)=>({quote:{outLamports:out,minOutLamports:min,networkFeeLamports:'6000',feesComplete:true},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}});
  assert.equal(exitComparison(terms('6001','6001')).verdict,'sell');
  assert.equal(exitComparison(terms('6001','6000')).verdict,'depends');
  assert.equal(exitComparison(terms('6001',null)).verdict,'sell');
  assert.equal(exitComparison(terms('5999','5000')).verdict,'burn');
});
