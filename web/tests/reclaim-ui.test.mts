import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ComputeBudgetProgram,PublicKey,TransactionInstruction,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {canReclaim,checkDeposits,depositLine,inspectReclaim,observedReclaim,reclaimSigner,recordedDeposits,runReclaim,scanSolRate} from '../ui/model.ts';
import {signatureId} from '../ui/wallet.ts';

// Synthetic addresses and unsigned packets. Wallet and relay doubles below never sign or use a network.
const pub=(i:number)=>new PublicKey(new Uint8Array(32).fill(i));
const payerKey=pub(41),owner=payerKey.toBase58(),blockhash=pub(46).toBase58();
const token22='TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const classic='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const pump='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const at='2026-12-14T02:00:00Z';
const fixture=(n=2)=>{
  const positions=Array.from({length:n},(_,i)=>({address:pub(i+1).toBase58(),program:i%2?classic:token22,depositLamports:'1000000',surplusLamports:'10000'}));
  const summary={accounts:n,nativeAccounts:0,positions,depositLamports:String(1000000*n),surplusLamports:String(10000*n),accountsWithSurplus:n,
    minimumBySize:{},pumpAccumulator:{exists:false,lamports:'0'},at};
  const transactions=positions.map(p=>({
    kind:'withdraw' as const,accounts:[p.address],feeLamports:'5000',expectedChangeLamports:'5000',unitsConsumed:500,
    transaction:packet([new PublicKey(p.address),payerKey,payerKey],p.program)
  }));
  return {summary,batch:{wallet:owner,at,blockhash,lastValidBlockHeight:120,transactions,excludedAccounts:0,
    nextCursor:null,expectedChangeLamports:String(n*5000),feeLamports:String(n*5000)}};
};
function packet(accounts:PublicKey[],id:string,data=[38]){
  const closing=id===pump;
  const ix=new TransactionInstruction({programId:new PublicKey(id),data:Buffer.from(data),
    keys:accounts.map((pubkey,i)=>({pubkey,isWritable:i<2,isSigner:i===(closing?0:2)}))});
  const ixBudget=ComputeBudgetProgram.setComputeUnitLimit({units:closing?100000:13000});
  const tx=new VersionedTransaction(new TransactionMessage({payerKey,recentBlockhash:blockhash,instructions:[ixBudget,ix]}).compileToV0Message());
  return Buffer.from(tx.serialize()).toString('base64');
}
test('only an active Mainnet wallet matching the live check may reclaim',()=>{
  assert.equal(canReclaim(owner,owner,'mainnet-beta','mainnet-readonly'),true);
  assert.equal(canReclaim(owner,blockhash,'mainnet-beta','mainnet-readonly'),false);
  assert.equal(canReclaim(owner,owner,'mainnet-beta'),false);
  assert.equal(canReclaim(owner,owner,'devnet','mainnet-readonly'),false);
  assert.equal(canReclaim(owner,owner,null,'mainnet-readonly'),false);
  assert.equal(canReclaim('','','mainnet-beta','mainnet-readonly'),false);
});
test('recorded rows distinguish gross burn deposits from surplus and never reuse the old USD rate',()=>{
  const check=JSON.parse(readFileSync(new URL('../ui/recorded-check.json',import.meta.url),'utf8'));
  const positions=recordedDeposits(check);
  assert.equal(positions.size,7);
  assert.deepEqual(positions.get(check.rows[0].row.address),{depositLamports:'1513840',surplusLamports:'746490'});
  const measured={depositLamports:'9549340830',surplusLamports:'4685379555'};
  assert.equal(depositLine(measured),"This wallet holds 9.54934083 SOL in token-account deposits. 4.685379555 SOL of it is above today's minimum and can come back to you without selling or burning anything.");
  const now=Date.parse(at);
  const rate=scanSolRate([{marketComparison:{solUsd:{source:'coingecko',usd:'57.52',at}}}] as never,[],now);
  assert.equal(rate?.solUsdMicros,'57520000');
  assert.match(depositLine(measured,rate,now),/about \$269.50/);
  assert.doesNotMatch(depositLine(measured,rate,now+600001),/\$/);
  assert.equal(scanSolRate([{marketComparison:{solUsd:{source:'other',usd:'57',at}}}] as never,[],now),null);
});
test('inconsistent GET totals, double-counted accounts and malformed positions fail closed',()=>{
  const {summary}=fixture();
  assert.equal(checkDeposits(summary),summary);
  assert.throws(()=>checkDeposits({...summary,surplusLamports:'9999'}));
  assert.throws(()=>checkDeposits({...summary,positions:[summary.positions[0],summary.positions[0]]}));
  assert.throws(()=>checkDeposits({...summary,nativeAccounts:1}));
  assert.throws(()=>checkDeposits({...summary,accountsWithSurplus:1}));
});
test('only canonical, fee-bound, owner-paid packets matching measured source and program pass',async()=>{
  const {batch,summary}=fixture();
  const done=new Set<string>();
  assert.equal((await inspectReclaim(batch,summary,owner,0,done)).length,2);
  for(const altered of [
    packet([pub(1),pub(90),payerKey],token22),packet([pub(1),payerKey,payerKey],token22,[9]),
    packet([pub(1),payerKey,payerKey],classic),packet([pub(99),payerKey,payerKey],token22),
    packet([pub(1),payerKey,payerKey],token22,[38,0]),batch.transactions[0].transaction+'AA==',
  ]){
    const forged=structuredClone(batch);
    forged.transactions[0].transaction=altered;
    await assert.rejects(inspectReclaim(forged,summary,owner,0,done));
  }
  await assert.rejects(inspectReclaim({...batch,feeLamports:'0'},summary,owner,0,done));
  await assert.rejects(inspectReclaim({...batch,nextCursor:7},summary,owner,7,done));
  await assert.rejects(inspectReclaim(batch,summary,owner,0,new Set([pub(1).toBase58()])));
  await assert.rejects(inspectReclaim(batch,summary,blockhash,0,done));
  await assert.rejects(inspectReclaim({...batch,transactions:[batch.transactions[0],batch.transactions[0]]},summary,owner,0,done));
});
test('pump is first-page only and bound to this wallet, the exact close discriminator and event PDA',async()=>{
  const {batch,summary}=fixture(1);
  const program=new PublicKey(pump),pda=PublicKey.findProgramAddressSync([Buffer.from('user_volume_accumulator'),payerKey.toBuffer()],program)[0];
  const event=PublicKey.findProgramAddressSync([Buffer.from('__event_authority')],program)[0];
  const close={...batch.transactions[0],kind:'pump' as const,accounts:[pda.toBase58()],
    transaction:packet([payerKey,pda,event,program],pump,[249,69,164,218,150,103,84,138])};
  const review={...batch,transactions:[close]},deposits={...summary,pumpAccumulator:{exists:true,lamports:'10000'}};
  assert.equal((await inspectReclaim(review,deposits,owner,0,new Set())).length,1);
  await assert.rejects(inspectReclaim(review,deposits,owner,1,new Set()));
  await assert.rejects(inspectReclaim(review,summary,owner,0,new Set()));
  close.transaction=packet([payerKey,pda,pub(9),program],pump,[249,69,164,218,150,103,84,138]);
  await assert.rejects(inspectReclaim(review,deposits,owner,0,new Set()));
});
test('the selected native wallet gets one batch call; Wallet Standard stays pinned to the connected account',async()=>{
  const {batch,summary}=fixture(),packets=await inspectReclaim(batch,summary,owner,0,new Set());
  const calls:unknown[]=[];
  const provider={publicKey:payerKey,supportsV0:true,signAllTransactions:async(t:unknown)=>{calls.push(t);return t;}};
  await reclaimSigner(provider as never,undefined,owner).signAllTransactions!(packets);
  assert.deepEqual(calls,[packets]);
  const account={features:['solana:signTransaction'],chains:['solana:mainnet'],address:owner,publicKey:payerKey.toBytes()};
  const registered={accounts:[account],features:{'solana:signTransaction':{supportedTransactionVersions:[0],
    signTransaction:async(...inputs:any[])=>{calls.push(inputs);return inputs.map(i=>({signedTransaction:i.transaction}));}}}};
  const signer=reclaimSigner(provider as never,registered as never,owner);
  await signer.signAllTransactions!(packets);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1],packets.map(t=>({chain:'solana:mainnet',account,transaction:t.serialize()})));
  registered.accounts=[{...account}];
  await assert.rejects(signer.signAllTransactions!(packets));
  assert.equal(calls.length,2);
});

// Sentinel bytes stand in for signatures under a test-only WebCrypto verification double.
// No private material is created, no transaction is signed, and all relay calls are in-memory.
function rehearsal(){
  const {batch,summary}=fixture(3),sent:Uint8Array[]=[],records:any[]=[],approvals:number[]=[];
  let sequence=0;
  const fake=(tx:VersionedTransaction)=>{
    const copy=VersionedTransaction.deserialize(tx.serialize());
    copy.signatures[0].fill(++sequence);
    return copy;
  };
  const rpc={
    getGenesisHash:async()=>'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
    getFeeForMessage:async()=>({value:5000}),
    isBlockhashValid:async()=>({value:true}),
    sendRawTransaction:async(bytes:Uint8Array,options:unknown)=>{
      assert.deepEqual(options,{skipPreflight:false,preflightCommitment:'confirmed',maxRetries:0});
      sent.push(bytes);
      return signatureId(VersionedTransaction.deserialize(bytes).signatures[0]);
    },
    getSignatureStatuses:async()=>({value:[{confirmationStatus:'confirmed',err:null as unknown}]})
  };
  const transport=async(url:unknown,opts:any)=>{
    assert.equal(url,'/api/rpc');
    const j=JSON.parse(opts.body);
    assert.equal(j.method,'getTransaction');
    assert.equal(j.params[0],records.at(-1).signature);
    assert.deepEqual(j.params[1],{encoding:'base64',commitment:'confirmed',maxSupportedTransactionVersion:0});
    return Response.json({result:{transaction:[Buffer.from(sent.at(-1)!).toString('base64'),'base64'],meta:{err:null,preBalances:[10000],postBalances:[15000]}}});
  };
  const signer={signAllTransactions:async(txs:VersionedTransaction[])=>{approvals.push(txs.length);return txs.map(fake);}};
  const options={batch,deposits:summary,refresh:async()=>({batch,deposits:summary}),owner,cursor:0,completed:new Set<string>(),rpc:rpc as never,signer,
    active:()=>true,record:(r:unknown)=>records.push(r),transport:transport as never};
  return {options,rpc,sent,records,approvals,fake};
}
test('expired approval refreshes once and only presents the new blockhash to the wallet',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  const {options,rpc,sent}=rehearsal();
  let refreshes=0,checked=false;
  rpc.isBlockhashValid=async(hash:string,config:{commitment:string})=>{
    assert.equal(config.commitment,'confirmed');
    if(hash===blockhash)checked=true;
    return {value:hash!==blockhash};
  };
  const batch=structuredClone(options.batch),fresh=pub(47).toBase58();
  batch.blockhash=fresh;
  for(const item of batch.transactions){
    const tx=VersionedTransaction.deserialize(Buffer.from(item.transaction,'base64'));
    tx.message.recentBlockhash=fresh;
    item.transaction=Buffer.from(tx.serialize()).toString('base64');
  }
  await runReclaim({...options,refresh:async()=>{
    assert.ok(checked,'check expiry before refreshing');
    refreshes++;
    return {batch,deposits:options.deposits};
  }});
  assert.equal(refreshes,1);
  assert.deepEqual(sent.map(bytes=>VersionedTransaction.deserialize(bytes).message.recentBlockhash),[fresh,fresh,fresh]);
});
test('a changed reclaim account or fee requires a new review, and a failed refresh never signs',async()=>{
  const {options,rpc,sent,approvals}=rehearsal();
  rpc.getFeeForMessage=async()=>({value:5001});
  const changed=fixture(3);
  changed.batch.transactions.reverse();
  const repriced=fixture(3);
  Object.assign(repriced.batch.transactions[0],{feeLamports:'5001',expectedChangeLamports:'4999'});
  Object.assign(repriced.batch,{feeLamports:'15001',expectedChangeLamports:'14999'});
  for(const {batch,summary} of [changed,repriced]){
    const result=await runReclaim({...options,refresh:async()=>({batch,deposits:summary})});
    assert.equal(result.changed,true);
    assert.equal(result.batch,batch);
  }
  const forged=fixture(3);
  forged.batch.transactions[0].transaction+='AA==';
  await assert.rejects(runReclaim({...options,refresh:async()=>({batch:forged.batch,deposits:forged.summary})}));
  await assert.rejects(runReclaim({...options,refresh:async()=>{throw Error('unavailable');}}),/unavailable/);
  assert.deepEqual(approvals,[]);
  assert.deepEqual(sent,[]);
});
test('valid review approves without refetch and confirms all three packets',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  const {options,sent,records,approvals}=rehearsal();
  await runReclaim({...options,refresh:async()=>assert.fail('valid batch must not refetch')});
  assert.deepEqual(approvals,[3]);
  assert.equal(sent.length,3);
  assert.deepEqual(records.map(r=>r.state),['pending','confirmed','pending','confirmed','pending','confirmed']);
  assert.equal(records.reduce((sum,r)=>sum+BigInt(r.net??'0'),0n),15000n);
});
function phantom(tx:VersionedTransaction,price=10001,units=13000,lighthouse=false){
  const message=TransactionMessage.decompile(tx.message);
  message.instructions.splice(0,1,ComputeBudgetProgram.setComputeUnitLimit({units}),
    ComputeBudgetProgram.setComputeUnitPrice({microLamports:price}));
  if(lighthouse)message.instructions.push(new TransactionInstruction({programId:new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'),keys:[],data:Buffer.from([1])}));
  return new VersionedTransaction(message.compileToV0Message());
}
test('Phantom batch sends the signed packets and displays rounded priority fees before relay',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  const {options,sent,fake}=rehearsal();
  const signed:Uint8Array[]=[];
  options.signer.signAllTransactions=async packets=>packets.map(tx=>{
    const adjusted=fake(phantom(tx));
    signed.push(adjusted.serialize());
    return adjusted;
  });
  let displayed=false;
  const result=await runReclaim({...options,onFees:batch=>{
    assert.equal(sent.length,0);
    assert.equal(batch.expectedChangeLamports,'14607');
    assert.equal(batch.feeLamports,'15393');
    assert.deepEqual(batch.transactions.map(x=>[x.expectedChangeLamports,x.feeLamports]),Array(3).fill(['4869','5131']));
    displayed=true;
  }});
  assert.ok(displayed);
  assert.equal(result.batch.expectedChangeLamports,'14607');
  assert.deepEqual(sent,signed);
});
test('individual approvals with Lighthouse update the running estimate without counting it as observed',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  const {options,records,fake}=rehearsal();
  const estimates:string[]=[];
  await runReclaim({...options,signer:{signTransaction:async tx=>fake(phantom(tx,10001,13000,true))},
    onFees:batch=>estimates.push(batch.expectedChangeLamports)});
  assert.deepEqual(estimates,['14869','14738','14607']);
  assert.deepEqual(records.map(r=>r.net),[null,'5000',null,'5000',null,'5000']);
});
test('one non-positive or altered Phantom packet prevents every batch send',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  for(const [price,units,reason] of [[384615,13000,/positive/],[400000,13000,/positive/],[80000000,13000,/0.001 SOL/],[1,13001,/different transaction/]] as const){
    const {options,sent,fake}=rehearsal();
    options.signer.signAllTransactions=async packets=>packets.map((tx,i)=>fake(i===2?phantom(tx,price,units):tx));
    await assert.rejects(runReclaim(options),reason);
    assert.deepEqual(sent,[]);
  }
});
test('a failed confirmation halts sequential approvals and keeps the prior success',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  const {options,rpc,sent,records,approvals,fake}=rehearsal();
  rpc.getSignatureStatuses=async()=>({value:[{confirmationStatus:'confirmed',err:sent.length===2?'failed':null}]});
  await assert.rejects(runReclaim({...options,signer:{signTransaction:async tx=>{approvals.push(1);return fake(tx);}}}),/batch was stopped/);
  assert.deepEqual(approvals,[1,1]);assert.equal(sent.length,2);
  assert.deepEqual(records.map(r=>r.state),['pending','confirmed','pending','failed']);
});
test('unverified bytes, account changes and blockhash expiry stop before any send',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  for(const behavior of ['changed message','wallet changed','expired']){
    const {options,rpc,sent,fake}=rehearsal();
    let active=true;
    options.active=()=>active;
    options.signer.signAllTransactions=async packets=>{
      if(behavior==='expired')rpc.isBlockhashValid=async()=>({value:false});
      if(behavior==='wallet changed')active=false;
      return (behavior==='changed message'?[...packets].reverse():packets).map(fake);
    };
    await assert.rejects(runReclaim(options));
    assert.equal(sent.length,0,behavior);
  }
});
test('a timed-out relay leaves a pending signature and never retries',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  const {options,rpc,sent,records}=rehearsal();
  rpc.sendRawTransaction=async bytes=>{sent.push(bytes);throw Error('timed out');};
  await assert.rejects(runReclaim(options),/timed out/);
  assert.equal(sent.length,1);
  assert.deepEqual(records.map(r=>r.state),['pending']);
});
test('an unavailable or mismatched receipt is not counted as the simulated payout',async t=>{
  t.mock.method(crypto.subtle,'verify',async()=>true);
  const {options,sent,records}=rehearsal();
  const wrong=async()=>Response.json({result:{transaction:['AAAA','base64'],meta:{err:null,preBalances:[0],postBalances:[777]}}});
  assert.equal(await observedReclaim('mock',new Uint8Array([1]),wrong),null);
  await assert.rejects(runReclaim({...options,transport:wrong}),/could not be verified/);
  assert.equal(sent.length,1);
  assert.equal(records.at(-1).state,'confirmed');
  assert.equal(records.at(-1).net,null);
});
