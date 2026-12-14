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
    const tx=new Transaction({feePayer:wallet,blockhash,lastValidBlockHeight:10}).add(memo);
    if(extra)tx.add(SystemProgram.transfer({fromPubkey:wallet,toPubkey:other,lamports:1}));
    return tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64');
  };
  assert.equal(inspectExitReceipt(make(),...args).instructions.length,1);
  assert.throws(()=>inspectExitReceipt(make('last-bid:exit:v2:'+evidenceHash+':'+swapSignature+':'+other.toBase58()),...args));
  assert.throws(()=>inspectExitReceipt(make(undefined,true),...args));
  assert.throws(()=>inspectExitReceipt(make('last-bid:exit:v1:'+evidenceHash+':'+swapSignature),...args));
});
