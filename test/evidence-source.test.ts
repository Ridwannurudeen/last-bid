import assert from 'node:assert/strict';
import {test} from 'node:test';
import {reviewedSaleEvidence} from '../src/approval.ts';
import {SOL,TOKEN,TOKEN22,USDC} from '../src/core.ts';
import {scan} from '../src/probe.ts';
import {Net} from '../src/providers.ts';

const wallet='11111111111111111111111111111111';
const mint='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const paidSource=TOKEN22,otherSource=USDC,signature='1'.repeat(64),slot=40;

test('one indexed trade authorizes only the acquired source, without inventing account-level basis',async()=>{
  const blockTime=Math.floor(Date.now()/1000)-3600;
  const trade={block_timestamp:new Date(blockTime*1000).toISOString(),block_number:slot,tx_hash:signature,tx_from_address:wallet,
    is_anomalous:false,from_token_address:SOL,to_token_address:mint,from_token_amount:'0.01',to_token_amount:'42',volume_in_usd:'1'};
  const balance=(accountIndex:number,amount:string)=>({accountIndex,owner:wallet,mint,programId:TOKEN,uiTokenAmount:{amount,decimals:0}});
  const transaction={slot,blockTime,transaction:{signatures:[signature],message:{accountKeys:[
    {pubkey:wallet,signer:true,writable:true},{pubkey:paidSource,signer:false,writable:true},{pubkey:otherSource,signer:false,writable:true},
  ]}},meta:{err:null,preBalances:[10_000_000,1_000_000,1_000_000],
    preTokenBalances:[balance(1,'0'),balance(2,'42')],postTokenBalances:[balance(1,'42'),balance(2,'42')]}};
  const readTransactions:string[]=[];
  const net=new Net({COINGECKO_API_KEY:'synthetic'},async (input,init)=>{
    const url=new URL(String(input));
    if(url.hostname==='api.jup.ag')return Response.json({errorCode:'NO_ROUTES_FOUND'},{status:400});
    if(url.hostname==='pro-api.coingecko.com'){
      if(url.pathname.endsWith('/pnl'))return Response.json({},{status:404});
      if(url.pathname.includes('/wallets/')){
        const from=Number(url.searchParams.get('from')),to=Number(url.searchParams.get('to'));
        return Response.json({data:from<=blockTime&&blockTime<=to?[{attributes:trade}]:[],meta:{next_cursor:null}});
      }
      return Response.json({data:[],meta:{next_cursor:null}});
    }
    const {method,params}=JSON.parse(String(init?.body));
    if(method==='getSignaturesForAddress')return Response.json({result:[]});
    assert.equal(method,'getTransaction');
    assert.equal(params[1].commitment,'finalized');
    readTransactions.push(params[0]);
    return Response.json({result:transaction});
  });
  const row=(address:string)=>({address,mint,program:TOKEN,amount:'42',decimals:0,state:'initialized',lamports:2039280,
    delegate:null,closeAuthority:null,tokenExtensions:[]});
  net.accounts=async()=>[row(paidSource),row(otherSource)];
  const paid=(await scan(net,wallet,{source:paidSource,fallback:true})).rows[0];
  const unsupported=(await scan(net,wallet,{source:otherSource,fallback:true})).rows[0];
  assert.equal(unsupported.status,'unknown');
  assert.equal(paid.status,'eligible');
  assert.deepEqual(paid.purchase,{kind:'purchased',source:'coingecko_trades',sourceAccount:paidSource,signatures:[signature]});
  assert.equal(paid.costMicros,null);
  assert.equal(reviewedSaleEvidence(paid.evidence,{wallet,mint,source:paidSource,amount:'42'}).accepted,true);
  assert.equal(reviewedSaleEvidence(unsupported.evidence,{wallet,mint,source:otherSource,amount:'42'}).accepted,false);
  assert.deepEqual(readTransactions,[signature,signature]);
});

const otherSignature='1'.repeat(63)+'2';
async function routableScan({source=paidSource,acquisition=true,indexed=acquisition,accountHistory=acquisition,indexPriced=true,
  complete=true,priced=true,abortAtPrice=false}={}){
  const controller=new AbortController();
  const blockTime=Math.floor(Date.now()/1000)-3600;
  const trade=(id:string,tradeSlot:number,time:number)=>({block_timestamp:new Date(time*1000).toISOString(),block_number:tradeSlot,
    tx_hash:id,tx_from_address:wallet,is_anomalous:false,from_token_address:SOL,to_token_address:mint,
    from_token_amount:'0.01',to_token_amount:'42',volume_in_usd:indexPriced?'1':null});
  const rows=[trade(signature,slot,blockTime),trade(otherSignature,slot-1,blockTime-1)];
  const balance=(accountIndex:number,amount:string)=>({accountIndex,owner:wallet,mint,programId:TOKEN,uiTokenAmount:{amount,decimals:0}});
  const payment=(amount:string)=>({...balance(3,amount),mint:SOL,uiTokenAmount:{amount,decimals:9}});
  const transaction={slot,blockTime,transaction:{signatures:[signature],message:{accountKeys:[
    {pubkey:wallet,signer:true,writable:true},{pubkey:paidSource,signer:false,writable:true},
    {pubkey:otherSource,signer:false,writable:true},{pubkey:SOL,signer:false,writable:true},
  ],instructions:[{programId:'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'}]}},meta:{err:null,
    preTokenBalances:[balance(1,'0'),balance(2,'42'),payment('10000000')],postTokenBalances:[balance(1,'42'),balance(2,'42'),payment('0')]}};
  const net=new Net({COINGECKO_API_KEY:'synthetic'},async (input,init)=>{
    const url=new URL(String(input));
    if(url.hostname==='api.jup.ag')return Response.json({inputMint:mint,outputMint:SOL,inAmount:'42',outAmount:'50000000',routePlan:[{}]});
    if(url.hostname==='pro-api.coingecko.com'){
      if(url.pathname.endsWith('/simple/price'))return Response.json({solana:{usd:100,last_updated_at:blockTime+3600}});
      if(url.pathname.endsWith('/coins/solana/history')){
        if(abortAtPrice)controller.abort();
        controller.signal.throwIfAborted();
        return priced?Response.json({id:'solana',market_data:{current_price:{usd:100}}}):Response.json({},{status:404});
      }
      if(url.pathname.endsWith('/tokens/'+mint))return Response.json({data:{id:'solana_'+mint,type:'token',attributes:{address:mint,
        price_usd:'0.10',total_reserve_in_usd:'400',volume_usd:{h24:'18'},last_trade_timestamp:blockTime}}});
      if(url.pathname.endsWith('/trades')){
        const from=Number(url.searchParams.get('from')),to=Number(url.searchParams.get('to'));
        if(!complete&&to<blockTime-86400)return Response.json({},{status:503});
        return Response.json({data:indexed?rows.filter(row=>from<=Date.parse(row.block_timestamp)/1000&&Date.parse(row.block_timestamp)/1000<=to)
          .map(attributes=>({attributes})):[],meta:{next_cursor:null}});
      }
      return Response.json({},{status:404});
    }
    const {method,params}=JSON.parse(String(init?.body));
    if(method==='getSignaturesForAddress'){
      const entries=accountHistory&&params[0]===paidSource?[{signature,slot,blockTime,err:null}]:[];
      if(entries.length&&!complete)entries.push({signature:otherSignature,slot:slot-1,blockTime:blockTime-1,err:null});
      return Response.json({result:entries});
    }
    assert.equal(method,'getTransaction');
    return Response.json({result:acquisition&&params[0]===signature?transaction:null});
  },controller.signal);
  net.accounts=async()=>[paidSource,otherSource].map(address=>({address,mint,program:TOKEN,amount:'42',decimals:0,state:'initialized',lamports:2039280,
    delegate:null,closeAuthority:null,tokenExtensions:[]}));
  return (await scan(net,wallet,{source,fallback:true,rpcHistoryLimit:1,displayEvidence:true,signal:controller.signal})).rows[0];
}

test('routable accounts expose a wallet estimate separately from the verified acquisition and remaining lots',async()=>{
  const paid=await routableScan();
  const other=await routableScan({source:otherSource});
  const withheld=await routableScan({acquisition:false});
  for(const row of [paid,other,withheld]){
    assert.equal(row.status,'sellable');
    assert.equal(row.quote.outLamports,'50000000');
    assert.equal(row.marketComparison.markUsd,'4.2');
    assert.equal(row.marketComparison.bidUsd,'5');
    assert.equal(row.marketComparison.agreement,'disagree');
    assert.equal(row.marketComparison.relation,'bid_above_mark');
  }
  assert.equal(paid.costBasis.confirmedPurchase.signature,signature);
  assert.equal(paid.costBasis.confirmedPurchase.sourceAccount,paidSource);
  assert.equal(paid.costBasis.confirmedPurchase.source,'coingecko_trades');
  assert.equal(paid.costBasis.confirmedPurchase.usdMicros,'1000000');
  assert.equal(paid.costBasis.remainingLots.costMicros,'1000000');
  assert.deepEqual(paid.costBasis.remainingLots.lots.map((lot:{signature:string;amount:string})=>[lot.signature,lot.amount]),[[signature,'42']]);
  const [reference,...more]=paid.costBasis.remainingLots.priceReferences;
  assert.deepEqual(more,[]);
  assert.equal(reference.signature,signature);
  assert.equal(reference.micros,'100000000');
  assert.equal(new URL(reference.url).origin,'https://pro-api.coingecko.com');
  assert.equal(new URL(reference.url).searchParams.get('date'),reference.date);
  for(const row of [paid,other]){
    assert.equal(row.costBasis.walletEstimate.amount,'84');
    assert.equal(row.costBasis.walletEstimate.costMicros,'2000000');
    assert.equal(row.costBasis.walletEstimate.complete,true);
    assert.equal(row.costBasis.walletEstimate.coverage.length,3);
    assert.equal(row.costBasis.walletEstimate.sources.length,3);
  }
  for(const row of [other,withheld]){
    assert.equal(row.costBasis.confirmedPurchase,null);
    assert.equal(row.costBasis.remainingLots.costMicros,null);
    assert.deepEqual(row.costBasis.remainingLots.lots,[]);
    assert.equal(row.costMicros,null);
  }
  assert.equal(withheld.costBasis.walletEstimate.costMicros,null);
  assert.equal(Object.hasOwn(paid.evidence,'costBasis'),false);
});

test('an exact-account buy survives incomplete history without establishing remaining lots',async()=>{
  const row=await routableScan({complete:false});
  assert.equal(row.status,'sellable');
  assert.equal(row.quote.outLamports,'50000000');
  assert.equal(row.costBasis.walletEstimate.costMicros,null);
  assert.equal(row.costBasis.confirmedPurchase.signature,signature);
  assert.equal(row.costBasis.confirmedPurchase.sourceAccount,paidSource);
  assert.equal(row.costBasis.remainingLots.coverage.truncated,true);
  assert.equal(row.costBasis.remainingLots.costMicros,null);
  assert.deepEqual(row.costBasis.remainingLots.lots,[]);
  assert.equal(row.evidence.cost.costMicros,null);
});

test('remaining quantities can reconcile while their historical USD cost is unknown',async()=>{
  const row=await routableScan({indexed:false,priced:false});
  assert.equal(row.status,'sellable');
  assert.equal(row.costBasis.confirmedPurchase.signature,signature);
  assert.equal(row.costBasis.confirmedPurchase.source,'rpc_derived');
  assert.equal(row.costBasis.confirmedPurchase.sourceAccount,paidSource);
  assert.equal(row.costBasis.confirmedPurchase.paidMint,SOL);
  assert.equal(row.costBasis.confirmedPurchase.paidAmount,'10000000');
  assert.equal(row.costBasis.walletEstimate.costMicros,null);
  assert.equal(row.costBasis.remainingLots.costMicros,null);
  assert.deepEqual(row.costBasis.remainingLots.lots.map((lot:{signature:string;amount:string;costMicros:string|null})=>[lot.signature,lot.amount,lot.costMicros]),[[signature,'42',null]]);
  assert.deepEqual(row.costBasis.remainingLots.priceReferences,[]);
  assert.equal(row.evidence.cost.costMicros,null);
});

test('an indexed acquisition can corroborate an exact recipient without a dollar value',async()=>{
  const row=await routableScan({indexPriced:false,accountHistory:false});
  assert.equal(row.status,'sellable');
  assert.equal(row.quote.outLamports,'50000000');
  assert.equal(row.costBasis.confirmedPurchase.signature,signature);
  assert.equal(row.costBasis.confirmedPurchase.source,'coingecko_trades');
  assert.equal(row.costBasis.confirmedPurchase.sourceAccount,paidSource);
  assert.equal(row.costBasis.confirmedPurchase.usdMicros,null);
  assert.equal(row.costBasis.walletEstimate.costMicros,null);
  assert.equal(row.costBasis.remainingLots.costMicros,null);
  assert.equal(row.evidence.purchase.kind,'unknown');
});

test('a later price timeout preserves a verified RPC buy in the display',async()=>{
  const row=await routableScan({indexed:false,abortAtPrice:true});
  assert.equal(row.quote.outLamports,'50000000');
  assert.equal(row.costBasis.confirmedPurchase.signature,signature);
  assert.equal(row.costBasis.confirmedPurchase.source,'rpc_derived');
  assert.deepEqual(row.costBasis.remainingLots.lots,[]);
  assert.equal(row.evidence.purchase.kind,'unknown');
});
