import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ComputeBudgetProgram,Keypair,PublicKey,SystemProgram,TransactionInstruction,TransactionMessage,VersionedMessage,VersionedTransaction} from '@solana/web3.js';
import {inspectExitSwap,inspectExitReceipt,exitEvidenceHash,checkSignedReceipt,checkSignedV0,describeDifference} from '../ui/wallet.ts';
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
const v0Receipt=(payer:PublicKey,instructions:TransactionInstruction[])=>Buffer.from(new VersionedTransaction(new TransactionMessage({payerKey:payer,recentBlockhash:blockhash,instructions}).compileToV0Message()).serialize()).toString('base64');
const receipt=(mutate:(close:TransactionInstruction,memo:TransactionInstruction,opts:{payer:PublicKey})=>void=()=>{})=>{
  const close=new TransactionInstruction({programId:TOKEN,data:Buffer.from([9]),keys:[{pubkey:source,isSigner:false,isWritable:true},{pubkey:wallet,isSigner:false,isWritable:true},{pubkey:wallet,isSigner:true,isWritable:false}]});
  const memo=new TransactionInstruction({programId:MEMO,data:Buffer.from('last-bid:exit:v1:'+evidenceHash+':'+swapSignature),keys:[{pubkey:wallet,isSigner:true,isWritable:false}]});
  const opts={payer:wallet};
  mutate(close,memo,opts);
  return v0Receipt(opts.payer,[close,memo]);
};
test('the swap must be paid and signed only by the connected wallet',()=>{
  assert.equal(inspectExitSwap(v0(wallet),wallet.toBase58()).message.staticAccountKeys[0].toBase58(),wallet.toBase58());
  assert.throws(()=>inspectExitSwap(v0(other),wallet.toBase58()));
  assert.throws(()=>inspectExitSwap(v0(wallet,other),wallet.toBase58()));
});

test('the receipt may only close the sold account back to the wallet and write the reviewed memo',()=>{
  const ok=inspectExitReceipt(receipt(),wallet.toBase58(),source.toBase58(),evidenceHash,swapSignature);
  assert.equal(ok.version,0);assert.equal(ok.message.compiledInstructions.length,2);
  const args=[wallet.toBase58(),source.toBase58(),evidenceHash,swapSignature] as const;
  assert.throws(()=>inspectExitReceipt(receipt(c=>{c.keys[1].pubkey=other;}),...args));
  assert.throws(()=>inspectExitReceipt(receipt(c=>{c.data=Buffer.from([3]);}),...args));
  assert.throws(()=>inspectExitReceipt(receipt((c,m)=>{m.data=Buffer.from('last-bid:exit:v1:'+'00'.repeat(32)+':'+swapSignature);}),...args));
  assert.throws(()=>inspectExitReceipt(receipt((c,m,o)=>{o.payer=other;}),...args));
  assert.throws(()=>inspectExitReceipt(receipt(),wallet.toBase58(),other.toBase58(),evidenceHash,swapSignature));
});

test('the browser recomputes the evidence hash it will anchor',async()=>{
  const evidence={schema:'last-bid-exit/1',mode:'mainnet-readonly',wallet:wallet.toBase58(),source:source.toBase58(),quote:{outLamports:'40',at:'2026-12-11T00:00:00Z'}};
  assert.equal(await exitEvidenceHash(evidence),hash(evidence));
});

test('the RPC program filter accepts the unsigned exit swap and close-and-memo fixtures',async()=>{
  const {rpcProxy}=await import('../lib/server/rpc-proxy.ts');
  for(const encoded of [v0(wallet),receipt()]){
    const req=new Request('https://last-bid.test/api/rpc',{method:'POST',headers:{origin:'https://last-bid.test'},
      body:JSON.stringify({method:'sendTransaction',params:[encoded,{encoding:'base64'}]})});
    const result=await rpcProxy(req,'https://rpc.example',async (_url,init)=>{
      assert.equal(JSON.parse(String(init?.body)).params[0],encoded);
      return Response.json({result:'mock'});
    },'https://last-bid.test');
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{result:'mock'});
  }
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

test('break-even conditions come from the recorded data: the first case ties at 41,544 extra lamports, the second needs more than 6,663 against burning',async()=>{
  const {recorded,recordedMargin,breakEven,breakEvenText}=await import('../ui/model.ts');
  assert.deepEqual(recorded.map(r=>r.name),['Solana Inu','Super Inu Protocol','WarHound']);
  assert.deepEqual(recorded.map(recordedMargin),[41544n,-6663n,null]);
  assert.deepEqual(breakEven(recordedMargin(recorded[0])!),{side:'sell',lamports:41544n});
  assert.deepEqual(breakEven(recordedMargin(recorded[1])!),{side:'burn',lamports:6663n});
  assert.deepEqual(breakEven(0n),{side:'tie',lamports:0n});
  assert.match(breakEvenText(breakEven(41544n)),/ties at 41,544 extra lamports/);
  assert.match(breakEvenText(breakEven(-6663n)),/more than 6,663 lamports/);
  assert.match(breakEvenText(breakEven(1n)),/ties at 1 extra lamport\b/);
  assert.match(breakEvenText(breakEven(0n)),/even/);
});

test('a passed simulation gives its own margin over burning, and every missing input is named',async()=>{
  const {simulatedAdvantage,previewGaps}=await import('../ui/model.ts');
  const terms=(fees=true,min:string|null='30000')=>({quote:{outLamports:'40000',minOutLamports:min,networkFeeLamports:'6000',feesComplete:fees},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}});
  assert.equal(simulatedAdvantage(terms(),{status:'passed',solChangeLamports:'33971'}),33971n);
  assert.equal(simulatedAdvantage({...terms(),closeFeeLamports:'5001'},{status:'passed',solChangeLamports:'1'}),0n);
  assert.equal(simulatedAdvantage(terms(),{status:'passed',solChangeLamports:null}),null);
  assert.equal(simulatedAdvantage(terms(),{status:'failed'}),null);
  const ok=previewGaps(terms(),{available:true},{status:'passed',solChangeLamports:'1'});
  assert.equal(ok.length,1);
  assert.match(ok[0],/No cleaner's actual burn terms/);
  const gaps=previewGaps(terms(false,null),{available:false,reason:'down'},{status:'unavailable',reason:'Solana RPC unavailable.'});
  assert.deepEqual(gaps.slice(0,4),['Jupiter did not state every fee or who pays it.','Jupiter stated no minimum output.','Simulation unavailable: Solana RPC unavailable.','Market data unavailable: down']);
  assert.match(previewGaps(terms(),{available:true},{status:'passed',solChangeLamports:null}).join(' '),/did not report the wallet's SOL change/);
});

test('the shown verdict defers to the simulation: a failed sale is never called a win, and a passed simulation can overturn the quote',async()=>{
  const {shownVerdict}=await import('../ui/model.ts');
  const terms=(out='40000')=>({quote:{outLamports:out,minOutLamports:'39000',networkFeeLamports:'6000',feesComplete:true},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}});
  assert.equal(shownVerdict(terms()),'sell');
  assert.equal(shownVerdict(terms(),{status:'failed'}),'failed');
  assert.equal(shownVerdict(terms(),{status:'unavailable',reason:'down'}),'unknown');
  assert.equal(shownVerdict(terms(),{status:'passed',solChangeLamports:'34000'}),'sell');
  assert.equal(shownVerdict(terms(),{status:'passed',solChangeLamports:'-1'}),'burn');
  assert.equal(shownVerdict(terms(),{status:'passed',solChangeLamports:'0'}),'tie');
  assert.equal(shownVerdict(terms('2000'),{status:'passed',solChangeLamports:'1'}),'sell');
  assert.equal(shownVerdict({...terms(),quote:{...terms().quote,feesComplete:false}},{status:'passed',solChangeLamports:'34000'}),'unknown');
});

test('a simulated win that loses at the minimum output depends on the fill, even when the quote said burn',async()=>{
  const {shownVerdict}=await import('../ui/model.ts');
  const e={quote:{outLamports:'5000',minOutLamports:'4000',networkFeeLamports:'6000',feesComplete:true},closeFeeLamports:'5000',burnAlternative:{feeLamports:'5000'}};
  assert.equal(shownVerdict(e,{status:'passed',solChangeLamports:'7000'}),'depends');
  assert.equal(shownVerdict({...e,quote:{...e.quote,minOutLamports:null}},{status:'passed',solChangeLamports:'7000'}),'sell');
});

test('the browser recovery record keeps only what resuming the sale needs, with no provider data',async()=>{
  const {recoveryRecord}=await import('../ui/model.ts');
  const row={mint:'m',address:'a',amount:'5',decimals:6,costMicros:'555790000',quote:{kind:'dust',outMicros:'2844'},purchase:{kind:'ok',url:'https://pro-api.coingecko.com/x'},evidence:{x:1}};
  const saved=JSON.parse(recoveryRecord({row,order:{evidenceHash:'h',market:{available:true,priceUsd:'1',source:'coingecko'}},swapSignature:'s'},'w'));
  assert.deepEqual(saved,{row:{mint:'m',address:'a',amount:'5',decimals:6},order:{evidenceHash:'h',market:null},swapSignature:'s',wallet:'w'});
});

test('the CoinGecko comparison and the three cost-basis kinds display only for the selected account, with missing values unavailable',async()=>{
  const {evidenceView,usdText,gapText}=await import('../ui/model.ts');
  assert.equal(usdText('0.002843921'),'$0.00284');
  assert.equal(usdText('0.5'),'$0.50');
  assert.equal(usdText('1234.565'),'$1,234.57');
  assert.equal(usdText('0.000'),'$0');
  assert.equal(usdText(null),'unavailable');
  assert.equal(usdText('1e-7'),'unavailable');
  assert.equal(gapText(null),'unavailable');assert.equal(gapText(1500),'1.5 s');assert.equal(gapText(125000),'2.1 min');
  const market={source:'geckoterminal',url:'https://api.geckoterminal.com/api/v2/networks/solana/tokens/M',at:'2026-12-12T10:00:02.000Z',available:true,status:200,priceUsd:null,indexedPoolReservesUsd:'2.01',volume24hUsd:null,lastTradeAt:null};
  const body={marketComparison:{sourceAccount:'S',mint:'M',amountRaw:'5',decimals:0,market,bid:{kind:'quoted',source:'jupiter',outLamports:'47682',url:null,at:'2026-12-12T10:00:00.500Z',status:200},
      solUsd:{source:'coingecko',usd:'150.25',at:'2026-12-12T09:59:00.000Z',url:'https://api.coingecko.com/api/v3/simple/price'},observationGapMs:1500,markUsd:null,bidUsd:'0.0071642205',agreement:'unavailable',relation:null},
    costBasis:{walletEstimate:{amount:'5',costMicros:'555788810',lots:[{amount:'5'}],complete:true,coverage:[],sources:[]},confirmedPurchase:null,
      remainingLots:{amount:'5',costMicros:null,lots:[{amount:'3'},{amount:'2'}],priceReferences:[{signature:'x'}],coverage:{limit:50,listed:3,examined:3,truncated:false},reason:'A historical USD reference is unavailable for a remaining lot'}}};
  assert.equal(evidenceView(body,'other','M'),null);
  assert.equal(evidenceView(body,'S','other'),null);
  const v=evidenceView(body,'S','M')!;
  assert.deepEqual(v.comparison,{provider:'GeckoTerminal',providerUrl:'https://www.geckoterminal.com/',marketAt:'2026-12-12T10:00:02.000Z',bidAt:'2026-12-12T10:00:00.500Z',
    mark:'unavailable',bid:'$0.00716',bidLamports:'47682',agreement:'Comparison unavailable: a mark or a SOL rate is missing.',gap:'1.5 s',
    solRate:'$150.25 per SOL, CoinGecko, 2026-12-12 09:59 UTC',reserves:'$2.01',volume:'unavailable',lastTrade:'unavailable'});
  assert.deepEqual(v.cost.map(c=>[c.kind,c.cost]),[['Wallet estimate','$555.79'],['Confirmed buy','unavailable'],['Remaining lots','unavailable']]);
  assert.match(v.cost[0].detail,/CoinGecko wallet trades/);
  assert.match(v.cost[2].detail,/2 lots.*historical USD reference/);
  const below={...body,marketComparison:{...body.marketComparison,market:{...market,source:'coingecko',priceUsd:'1'},markUsd:'5',agreement:'disagree',relation:'bid_below_mark'},
    costBasis:{...body.costBasis,confirmedPurchase:{source:'rpc_derived',sourceAccount:'S',signature:'5'.repeat(88),slot:9,blockTime:1765454400,amount:'5',paidMint:'So11111111111111111111111111111111111111112',paidAmount:'1000000'}}};
  const w=evidenceView(below,'S','M')!;
  assert.equal(w.comparison!.provider,'CoinGecko');
  assert.equal(w.comparison!.agreement,'The bid is below the market mark.');
  assert.equal(w.cost[1].cost,'unavailable');
  assert.match(w.cost[1].detail,/Solana transaction.*0.001 SOL paid/);
  assert.equal(w.cost[1].signature,'5'.repeat(88));
});

test('a swap-closed receipt contains only the exact source-bound memo',()=>{
  const args=[wallet.toBase58(),source.toBase58(),evidenceHash,swapSignature] as const;
  const make=(body='last-bid:exit:v2:'+evidenceHash+':'+swapSignature+':'+source.toBase58(),extra=false)=>{
    const memo=new TransactionInstruction({programId:MEMO,data:Buffer.from(body),keys:[{pubkey:wallet,isSigner:true,isWritable:false}]});
    return v0Receipt(wallet,extra?[memo,SystemProgram.transfer({fromPubkey:wallet,toPubkey:other,lamports:1})]:[memo]);
  };
  assert.equal(inspectExitReceipt(make(),...args).message.compiledInstructions.length,1);
  assert.throws(()=>inspectExitReceipt(make('last-bid:exit:v2:'+evidenceHash+':'+swapSignature+':'+other.toBase58()),...args));
  assert.throws(()=>inspectExitReceipt(make(undefined,true),...args));
  assert.throws(()=>inspectExitReceipt(make('last-bid:exit:v1:'+evidenceHash+':'+swapSignature),...args));
});

// A mock wallet: it signs with a throwaway test key whatever message it decides to return.
const holder=Keypair.generate(),holderKey=holder.publicKey;
const LIGHTHOUSE=new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95');
const reviewedIx=(closed=false)=>{
  const memo=new TransactionInstruction({programId:MEMO,data:Buffer.from(closed?'last-bid:exit:v2:'+evidenceHash+':'+swapSignature+':'+source.toBase58():'last-bid:exit:v1:'+evidenceHash+':'+swapSignature),keys:[{pubkey:holderKey,isSigner:true,isWritable:false}]});
  if(closed)return [memo];
  return [new TransactionInstruction({programId:TOKEN,data:Buffer.from([9]),keys:[{pubkey:source,isSigner:false,isWritable:true},{pubkey:holderKey,isSigner:false,isWritable:true},{pubkey:holderKey,isSigner:true,isWritable:false}]}),memo];
};
const unsignedReceipt=(ixs=reviewedIx(),hash=blockhash,payer=holderKey)=>new VersionedTransaction(new TransactionMessage({payerKey:payer,recentBlockhash:hash,instructions:ixs}).compileToV0Message());
const walletSigns=(tx:VersionedTransaction)=>{const out=VersionedTransaction.deserialize(tx.serialize());out.sign([holder]);return out;};
const lighthouse=()=>new TransactionInstruction({programId:LIGHTHOUSE,data:Buffer.from([5,1,2,3]),keys:[{pubkey:source,isSigner:false,isWritable:false}]});
const priority=(units=60000,price=5000)=>[ComputeBudgetProgram.setComputeUnitLimit({units}),ComputeBudgetProgram.setComputeUnitPrice({microLamports:price})];
const receiptArgs=()=>[holderKey.toBase58(),source.toBase58(),evidenceHash,swapSignature] as const;

test('a wallet that adds priority-fee instructions is named by the strict check and accepted by the receipt check',async()=>{
  const review=inspectExitReceipt(unsignedReceipt().serialize().length?Buffer.from(unsignedReceipt().serialize()).toString('base64'):'',...receiptArgs());
  const reviewed=review.message.serialize();
  assert.equal(inspectExitReceipt(Buffer.from(review.serialize()).toString('base64'),...receiptArgs()).version,0);
  // Unchanged: both checks pass.
  await checkSignedReceipt(reviewed,walletSigns(review),holderKey.toBase58());
  const adjusted=walletSigns(unsignedReceipt([...priority(),...reviewedIx(),lighthouse()]));
  // The strict sale check refuses, and its message says what differs.
  await assert.rejects(checkSignedV0(reviewed,adjusted,holderKey.toBase58()),(e:Error)=>
    /^The wallet returned a different transaction \(/.test(e.message)&&/programs added: ComputeBudget \(ComputeBudget1111/.test(e.message)&&/Lighthouse \(L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95\)/.test(e.message)&&/Nothing sent\.$/.test(e.message));
  const r=await checkSignedReceipt(reviewed,adjusted,holderKey.toBase58());
  assert.deepEqual(r,{added:[r!.added[0],r!.added[1],r!.added[2]]});
  assert.equal(r!.added.length,3);
  // The signed bytes are still a single-signer v0 message with the reviewed close and memo.
  const sent=VersionedTransaction.deserialize(adjusted.serialize());
  assert.equal(sent.message.header.numRequiredSignatures,1);
  const swapClosed=unsignedReceipt(reviewedIx(true));
  await checkSignedReceipt(swapClosed.message.serialize(),walletSigns(unsignedReceipt([...priority(),...reviewedIx(true)])),holderKey.toBase58());
});

test('describeDifference names the fee payer, blockhash and program changes',()=>{
  const base=unsignedReceipt().message.serialize();
  const text=(tx:VersionedTransaction)=>describeDifference(base,tx.message);
  assert.match(text(unsignedReceipt(reviewedIx(),pk('bh2').toBase58())),/blockhash .* became /);
  assert.match(text(unsignedReceipt(reviewedIx(),blockhash,other)),/fee payer /);
  assert.match(text(unsignedReceipt([...priority(),...reviewedIx()])),/programs added: ComputeBudget/);
  assert.match(text(unsignedReceipt([reviewedIx()[1]])),/programs removed: Token \(TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA\)/);
  assert.match(describeDifference(base,new Uint8Array([1,2,3])),/could not be read/);
});

test('the receipt check refuses every change except added priority-fee and Lighthouse instructions',async()=>{
  const reviewed=unsignedReceipt().message.serialize(),w=holderKey.toBase58();
  const refuse=async(tx:VersionedTransaction,pattern=/different transaction|signature/)=>
    assert.rejects(checkSignedReceipt(reviewed,tx,w),pattern);
  const [close,memo]=reviewedIx();
  const wrongMemo=new TransactionInstruction({programId:MEMO,data:Buffer.from('last-bid:exit:v1:'+'00'.repeat(32)+':'+swapSignature),keys:memo.keys});
  const steal=new TransactionInstruction({programId:TOKEN,data:Buffer.from([9]),keys:[close.keys[0],{pubkey:other,isSigner:false,isWritable:true},close.keys[2]]});
  const transfer=SystemProgram.transfer({fromPubkey:holderKey,toPubkey:other,lamports:1});
  await refuse(walletSigns(unsignedReceipt([...priority(),close,wrongMemo])),/memo|different transaction/);
  await refuse(walletSigns(unsignedReceipt([...priority(),steal,memo])));
  await refuse(walletSigns(unsignedReceipt([...priority(),close,memo,transfer])),/programs added: .*System \(1111/);
  await refuse(walletSigns(unsignedReceipt([...priority(),memo])),/programs removed/);
  await refuse(walletSigns(unsignedReceipt([...priority(),memo,close])));
  await refuse(walletSigns(unsignedReceipt([...priority(),...reviewedIx()],pk('bh2').toBase58())),/blockhash/);
  await refuse(walletSigns(unsignedReceipt([...priority(),...reviewedIx()],blockhash,other)),/fee payer|different transaction/);
  // Unsigned, or with a signature that does not verify.
  await refuse(unsignedReceipt([...priority(),...reviewedIx()]),/signature missing/);
  const forged=walletSigns(unsignedReceipt([...priority(),...reviewedIx()]));forged.signatures[0][5]^=1;
  await refuse(forged,/signature verification failed/);
  // Priority fee above 0.001 SOL, a duplicate limit, and a ComputeBudget heap request.
  await refuse(walletSigns(unsignedReceipt([...priority(1_400_000,2_000_000),...reviewedIx()])),/priority fee above/);
  await refuse(walletSigns(unsignedReceipt([priority()[0],priority()[0],...reviewedIx()])),/unsupported ComputeBudget/);
  await refuse(walletSigns(unsignedReceipt([ComputeBudgetProgram.requestHeapFrame({bytes:65536}),...reviewedIx()])),/unsupported ComputeBudget/);
  // A wallet that returns a legacy transaction is not accepted.
  const legacy=new (await import('@solana/web3.js')).Transaction({feePayer:holderKey,blockhash,lastValidBlockHeight:1}).add(...reviewedIx());
  legacy.sign(holder);
  await assert.rejects(checkSignedReceipt(reviewed,legacy as never,w));
  // A Lighthouse instruction whose signer is not the wallet cannot be signed by it.
  const evil=new TransactionInstruction({programId:LIGHTHOUSE,data:Buffer.from([1]),keys:[{pubkey:other,isSigner:true,isWritable:false}]});
  await refuse(walletSigns(unsignedReceipt([evil,...reviewedIx()])),/signers 1 became 2|different transaction/);
  // Too many Lighthouse instructions.
  await refuse(walletSigns(unsignedReceipt([...Array.from({length:9},lighthouse),...reviewedIx()])));
});

test('the RPC relay carries a wallet-adjusted receipt and nothing wider',async()=>{
  const {rpcProxy}=await import('../lib/server/rpc-proxy.ts');
  const send=async(tx:VersionedTransaction)=>{
    const encoded=Buffer.from(tx.serialize()).toString('base64');
    let forwarded=false;
    const res=await rpcProxy(new Request('https://last-bid.test/api/rpc',{method:'POST',headers:{origin:'https://last-bid.test'},
      body:JSON.stringify({method:'sendTransaction',params:[encoded,{encoding:'base64'}]})}),'https://rpc.example',async()=>{forwarded=true;return Response.json({result:'mock'});},'https://last-bid.test');
    assert.equal(res.status===200,forwarded);
    return res.status===200;
  };
  const transfer=SystemProgram.transfer({fromPubkey:holderKey,toPubkey:other,lamports:1});
  assert.equal(await send(walletSigns(unsignedReceipt([...priority(),...reviewedIx(),lighthouse()]))),true);
  assert.equal(await send(walletSigns(unsignedReceipt([...priority(),...reviewedIx(true),lighthouse()]))),true);
  // Lighthouse alone, or beside a transfer, or with a memo that is not a Last Bid receipt, stays refused.
  assert.equal(await send(walletSigns(unsignedReceipt([lighthouse(),transfer]))),false);
  assert.equal(await send(walletSigns(unsignedReceipt([lighthouse(),...reviewedIx(),transfer]))),false);
  const plainMemo=new TransactionInstruction({programId:MEMO,data:Buffer.from('hello'),keys:[]});
  assert.equal(await send(walletSigns(unsignedReceipt([lighthouse(),plainMemo]))),false);
  assert.equal(await send(walletSigns(unsignedReceipt([lighthouse(),...reviewedIx(),...reviewedIx(true)]))),false);
});
test('inspectBurnTransaction accepts exact burn+close+memo and refuses tampered instructions',async()=>{
  const {inspectBurnTransaction}=await import('../ui/wallet.ts');
  const mint=pk('burn-mint');
  const amount='123456';
  const burnData=Buffer.alloc(9);burnData[0]=8;burnData.writeBigUInt64LE(BigInt(amount),1);
  const burnIx=new TransactionInstruction({programId:TOKEN,data:burnData,
    keys:[{pubkey:source,isSigner:false,isWritable:true},{pubkey:mint,isSigner:false,isWritable:true},{pubkey:holderKey,isSigner:true,isWritable:false}]});
  const closeIx=new TransactionInstruction({programId:TOKEN,data:Buffer.from([9]),
    keys:[{pubkey:source,isSigner:false,isWritable:true},{pubkey:holderKey,isSigner:false,isWritable:true},{pubkey:holderKey,isSigner:true,isWritable:false}]});
  const memoIx=new TransactionInstruction({programId:MEMO,data:Buffer.from('last-bid:burn:v1:'+evidenceHash+':'+source.toBase58()),
    keys:[{pubkey:holderKey,isSigner:true,isWritable:false}]});
  const encode=(ixs:TransactionInstruction[])=>Buffer.from(new VersionedTransaction(new TransactionMessage({
    payerKey:holderKey,recentBlockhash:blockhash,instructions:ixs}).compileToV0Message()).serialize()).toString('base64');
  const args=[holderKey.toBase58(),source.toBase58(),mint.toBase58(),amount,TOKEN.toBase58(),evidenceHash] as const;
  assert.ok(inspectBurnTransaction(encode([burnIx,closeIx,memoIx]),...args));
  assert.throws(()=>inspectBurnTransaction(encode([burnIx,closeIx,new TransactionInstruction({programId:MEMO,data:Buffer.from('last-bid:burn:v1:'+'00'.repeat(32)+':'+source.toBase58()),keys:memoIx.keys})]),...args));
  assert.throws(()=>inspectBurnTransaction(encode([burnIx,memoIx]),...args));
  assert.throws(()=>inspectBurnTransaction(encode([burnIx,closeIx,memoIx]),holderKey.toBase58(),source.toBase58(),mint.toBase58(),'999',TOKEN.toBase58(),evidenceHash));
});
