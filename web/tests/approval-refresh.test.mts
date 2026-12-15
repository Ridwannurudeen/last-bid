import test from 'node:test';
import assert from 'node:assert/strict';
import {PublicKey,Transaction,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {reviewCurrent,refreshSaleDraft,nativeApprovalChanges,exitEvidenceHash} from '../ui/wallet.ts';
import {approvalChanges} from '../ui/journey.ts';

test('approval checks confirmed blockhash and exact message fee before refreshing',async()=>{
  const payerKey=PublicKey.default,recentBlockhash=payerKey.toBase58();
  const message=new TransactionMessage({payerKey,recentBlockhash,instructions:[]}).compileToV0Message();
  const rpc={
    isBlockhashValid:async(hash,config)=>{
      assert.equal(hash,recentBlockhash);
      assert.deepEqual(config,{commitment:'confirmed'});
      return {value:true};
    },
    getFeeForMessage:async(tx,commitment)=>{
      assert.equal(tx,message);
      assert.equal(commitment,'confirmed');
      return {value:5000};
    }
  };
  assert.equal(await reviewCurrent(rpc,message,'5000'),true);
  assert.equal(await reviewCurrent(rpc,message,'5001'),false);
  assert.equal(await reviewCurrent({...rpc,isBlockhashValid:async()=>({value:false}),
    getFeeForMessage:async()=>assert.fail('expired message')},message,'5000'),false);
  await assert.rejects(reviewCurrent({...rpc,getFeeForMessage:async()=>({value:null})},message,'5000'),/fee/i);
});

test('rebuilding a native attestation with the same amounts requires review of changed evidence or configuration',async()=>{
  const asset={mint:'mint',source:'source',amount:'1',configVersion:'2'};
  const summary={priceLamports:'100',feeLamports:'1',rentRefundLamports:'30',networkFeeLamports:'2'};
  const original={...asset,schema:'last-bid-evidence/1',stage:'approved-unsigned',approvalId:'original',expiresAt:'100',reviewedAt:'before',
    purchase:{signatures:['first']},trades:{latest:'2026-12-01'}};
  const archive=new Map<string,unknown>();
  async function offer(data:unknown){
    const evidenceHash=await exitEvidenceHash(data);
    archive.set('/api/evidence/'+evidenceHash,data);
    return {...asset,summary,evidenceHash};
  }
  const first=await offer(original);
  const refreshed={...original,approvalId:'new',expiresAt:'200',reviewedAt:'after'};
  const next=await offer(refreshed);
  const read=async(url:string)=>Response.json(archive.get(url));
  const changed=await offer({...refreshed,purchase:{signatures:['second']}});
  assert.match((await nativeApprovalChanges([first],[changed],read)).join(' '),/purchase/i);
  assert.match((await nativeApprovalChanges([first],[{...first,configVersion:'3'}],read)).join(' '),/configuration.*2.*3/i);
  assert.deepEqual(await nativeApprovalChanges([first],[next],read),[]);
  assert.ok((await nativeApprovalChanges([first],[next],async()=>Response.json(original))).length);
  assert.ok((await nativeApprovalChanges([first],[next],async()=>new Response(null,{status:404}))).length);
  assert.ok((await nativeApprovalChanges([first],[{...first,summary:{...summary,networkFeeLamports:'3'}}],read)).length);
  assert.ok((await nativeApprovalChanges([first,next],[first],read)).length);
  const trade=await offer({...refreshed,trades:{latest:'2026-12-02'}});
  assert.match((await nativeApprovalChanges([first,next],[first,trade],read)).join(' '),/trades/i);
});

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
