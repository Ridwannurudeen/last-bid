import assert from 'node:assert/strict';
import {test} from 'node:test';
import {hash,SOL,TOKEN,USDC,TOKEN22} from '../src/core.ts';
import {scan} from '../src/probe.ts';
import {Net} from '../src/providers.ts';

const wallet='11111111111111111111111111111111';
const source=TOKEN22,mint=USDC,amount='10000000000000000000',decimals=2;
const outLamports='900000';
const account={address:source,mint,amount,decimals,program:TOKEN,state:'initialized',lamports:2039280,delegate:null,closeAuthority:null};

function fixture({pro=true,price='9e-19',rate='100',address=mint,bid=outLamports,reserves=pro?'4.2e2':null}:
  {pro?:boolean;price?:string;rate?:string|null;address?:string;bid?:string|null;reserves?:string|null}={}){
  const calls:string[]=[];
  const at=Math.floor(Date.now()/1000)-10;
  const env=pro?{COINGECKO_API_KEY:'synthetic'}:{};
  const request:typeof fetch=async (input,init)=>{
    const u=new URL(String(input));
    calls.push(u.origin+u.pathname);
    if(u.hostname==='api.jup.ag'){
      assert.deepEqual(Object.fromEntries(u.searchParams),{inputMint:mint,outputMint:SOL,amount});
      return bid===null?Response.json({errorCode:'NO_ROUTES_FOUND'},{status:400}):
        Response.json({inputMint:mint,outputMint:SOL,inAmount:amount,outAmount:bid,routePlan:[{}]});
    }
    if(u.pathname.endsWith('/simple/price'))return rate===null?Response.json({}, {status:503}):
      new Response(`{"solana":{"usd":${rate},"last_updated_at":${at}}}`);
    if(u.pathname.endsWith('/tokens/'+mint)){
      assert.equal(new Headers(init?.headers).get('x-cg-pro-api-key'),pro?'synthetic':null);
      return Response.json({data:{id:'solana_'+address,type:'token',attributes:{address,price_usd:price,
        total_reserve_in_usd:reserves,volume_usd:{h24:'678.90'},...(pro?{last_trade_timestamp:String(at-60)}:{})}}});
    }
    if(u.pathname.endsWith('/pnl'))return Response.json({}, {status:404});
    if(u.pathname.endsWith('/trades'))return Response.json({data:[],meta:{next_cursor:null}});
    if(u.pathname.endsWith('/pools'))return Response.json({data:[]});
    const {method,params}=JSON.parse(String(init?.body));
    if(method==='getTokenAccountsByOwner')return Response.json({result:{value:params[1].programId===TOKEN?[{pubkey:source,
      account:{owner:TOKEN,lamports:account.lamports,data:{parsed:{info:{owner:wallet,mint,state:account.state,tokenAmount:{amount,decimals}}}}}}]:[]}});
    assert.equal(method,'getSignaturesForAddress');
    assert.equal(params[0],source);
    return Response.json({result:[]});
  };
  const net=new Net(env,request);
  return {env,net,request,calls,at};
}

test('paired marks use the full decimal-adjusted balance and exact exponent arithmetic',async()=>{
  for(const price of ['9e-19','0.0000000000000000009']){
    const {net,calls,at}=fixture({price});
    const {rows:[row]}=await scan(net,wallet,{source,displayEvidence:true});
    const pair=row.marketComparison;
    assert.deepEqual([pair.sourceAccount,pair.mint,pair.amountRaw,pair.decimals],[source,mint,amount,decimals]);
    assert.equal(pair.market.source,'coingecko');
    assert.equal(pair.market.priceUsd,price);
    assert.equal(pair.market.indexedPoolReservesUsd,'4.2e2');
    assert.equal(pair.market.volume24hUsd,'678.90');
    assert.equal(pair.market.lastTradeAt,new Date((at-60)*1000).toISOString());
    assert.equal(pair.bid.kind,'quoted');
    assert.equal(pair.bid.outLamports,outLamports);
    assert.equal(pair.solUsd.at,new Date(at*1000).toISOString());
    assert.equal(pair.observationGapMs,Math.abs(Date.parse(pair.market.at)-Date.parse(pair.bid.at)));
    assert.deepEqual([pair.markUsd,pair.bidUsd,pair.agreement,pair.relation],['0.09','0.09','agree','equal']);
    assert.equal(calls.filter(u=>u===`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${mint}`).length,1);
    assert.equal(calls.filter(u=>u.endsWith('/simple/price')).length,1);
    assert.equal(row.evidenceHash,hash(row.evidence));
    assert.equal(Object.hasOwn(row.evidence,'marketComparison'),false);
    assert.equal(Object.hasOwn(row.evidence.quote.price,'usd'),false);
  }
});

test('a raw SOL/USD numeric lexeme can show a difference below one microdollar',async()=>{
  const {net}=fixture({rate:'1.00000000000000000001e2'});
  const {rows:[{marketComparison:pair}]}=await scan(net,wallet,{source,displayEvidence:true});
  assert.equal(pair.solUsd.usd,'1.00000000000000000001e2');
  assert.deepEqual([pair.markUsd,pair.bidUsd,pair.agreement,pair.relation],['0.09','0.0900000000000000000009','disagree','bid_above_mark']);
  const lower=fixture({bid:'899999'});
  const {rows:[{marketComparison:discount}]}=await scan(lower.net,wallet,{source,displayEvidence:true});
  assert.deepEqual([discount.bidUsd,discount.agreement,discount.relation],['0.0899999','disagree','bid_below_mark']);
});

test('GeckoTerminal can pair with a keyless SOL rate, while a missing rate preserves the exact SOL quote',async()=>{
  for(const rate of ['100',null]){
    const {net,calls}=fixture({pro:false,rate});
    const {rows:[row]}=await scan(net,wallet,{source,displayEvidence:true});
    const pair=row.marketComparison;
    assert.equal(pair.market.source,'geckoterminal');
    assert.equal(pair.market.indexedPoolReservesUsd,null);
    assert.equal(pair.market.lastTradeAt,null);
    assert.ok(calls.includes(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}`));
    assert.equal(pair.bid.kind,'quoted');
    assert.equal(pair.bid.outLamports,outLamports);
    assert.equal(pair.markUsd,'0.09');
    assert.equal(pair.solUsd?.source,rate===null?undefined:'coingecko');
    assert.equal(pair.bidUsd,rate===null?null:'0.09');
    assert.equal(pair.agreement,rate===null?'unavailable':'agree');
    assert.equal(row.quote.kind,'unknown');
    assert.equal(row.quote.outLamports,outLamports);
  }
});

test('GeckoTerminal reserves retain the precision returned by the aggregate endpoint',async()=>{
  const reserves='42.'+'0'.repeat(101)+'1';
  const {net}=fixture({pro:false,reserves});
  const {rows:[{marketComparison:pair}]}=await scan(net,wallet,{source,displayEvidence:true});
  assert.equal(pair.market.indexedPoolReservesUsd,reserves);
});

test('wrong-mint metadata and an explicit no-route response cannot imply mark agreement',async()=>{
  const wrong=fixture({address:SOL}), noBid=fixture({bid:null});
  const {rows:[{marketComparison:pair}]}=await scan(wrong.net,wallet,{source,displayEvidence:true});
  assert.equal(pair.market.available,false);
  assert.equal(pair.markUsd,null);
  assert.equal(pair.bidUsd,'0.09');
  assert.equal(pair.agreement,'unavailable');
  const {rows:[{marketComparison:unquoted}]}=await scan(noBid.net,wallet,{source,displayEvidence:true});
  assert.equal(unquoted.bid.kind,'no_route');
  assert.equal(unquoted.bid.outLamports,null);
  assert.equal(unquoted.observationGapMs,null);
  assert.equal(unquoted.agreement,'unavailable');
});

test('the exact evidence API exposes both display fields beside the unchanged hash boundary',async t=>{
  const f=fixture();
  const env=process.env;
  process.env=f.env;
  t.after(()=>{process.env=env;});
  t.mock.method(globalThis,'fetch',f.request);
  const {POST}=await import('../web/app/api/evidence/route.ts');
  const response=await POST(new Request('https://last-bid.test/api/evidence',{method:'POST',body:JSON.stringify({wallet,source})}));
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const body=await response.json();
  assert.equal(body.marketComparison.sourceAccount,source);
  assert.equal(body.costBasis.confirmedPurchase,null);
  assert.equal(body.evidence.source,source);
  assert.equal(body.hash,hash(body.evidence));
  assert.equal(Object.hasOwn(body.evidence,'marketComparison'),false);
  assert.equal(Object.hasOwn(body.evidence,'costBasis'),false);

  const withoutDisplay=fixture();
  const {rows:[row]}=await scan(withoutDisplay.net,wallet,{source});
  assert.equal(Object.hasOwn(row,'marketComparison'),false);
  assert.equal(withoutDisplay.calls.some(u=>u.endsWith('/tokens/'+mint)),false);
});

test('a wallet page includes account-specific market marks for ranking without exact-account basis or market evidence',async t=>{
  const f=fixture({bid:null});
  const env=process.env;
  process.env=f.env;
  t.after(()=>{process.env=env;});
  t.mock.method(globalThis,'fetch',f.request);
  const {mainnet}=await import('../web/lib/server/market.ts');
  const {rows:[row]}=await mainnet(wallet);
  const pair=row.marketComparison;
  assert.deepEqual([pair.sourceAccount,pair.mint,pair.amountRaw],[source,mint,amount]);
  assert.equal(pair.market.available,true);
  assert.equal(pair.market.indexedPoolReservesUsd,'4.2e2');
  assert.equal(pair.markUsd,'0.09');
  assert.deepEqual([pair.bid.kind,pair.bidUsd,pair.agreement],['no_route',null,'unavailable']);
  assert.equal(Object.hasOwn(row,'costBasis'),false);
  assert.equal(Object.hasOwn(row.evidence,'marketComparison'),false);
  assert.equal(Object.hasOwn(row.evidence.quote,'solUsdRate'),false);
  assert.equal(row.evidenceHash,hash(row.evidence));
  assert.equal(f.calls.filter(u=>u.endsWith('/tokens/'+mint)).length,1);
});

test('tokenMarkets batches 8 mints into 1 /tokens/multi/ call and falls back only for missing mints',async()=>{
  const mints=Array.from({length:8},(_,i)=>'So1111111111111111111111111111111111111111'+String(i+2));
  const calls:string[]=[];
  const net=new Net({COINGECKO_API_KEY:'fixture-key'},(async(url:string)=>{
    calls.push(url);
    if(url.includes('/tokens/multi/')){
      return Response.json({data:mints.slice(0,7).map(m=>({id:'solana_'+m,type:'token',attributes:{address:m,price_usd:'0.10',total_reserve_in_usd:'500',volume_usd:{h24:'10'}}}))});
    }
    const single=mints[7];
    return Response.json({data:{id:'solana_'+single,type:'token',attributes:{address:single,price_usd:'0.25',total_reserve_in_usd:'900',volume_usd:{h24:'50'}}}});
  }) as unknown as typeof fetch);
  const res=await net.tokenMarkets(mints);
  assert.equal(res.size,8);
  assert.equal(calls.filter(u=>u.includes('/tokens/multi/')).length,1);
  assert.equal(calls.filter(u=>u.includes('/tokens/')&&!u.includes('/tokens/multi/')).length,1);
  assert.equal(res.get(mints[0])?.priceUsd,'0.10');
  assert.equal(res.get(mints[7])?.priceUsd,'0.25');
});
