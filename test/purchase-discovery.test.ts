import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SOL,TOKEN,USDC,pubkey} from '../src/core.ts';
import {purchasedMints} from '../src/history.ts';
import {scan} from '../src/probe.ts';
import {Net} from '../src/providers.ts';

const ALPHABET='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(bytes:Uint8Array){
  let n=0n;for(const b of bytes)n=n*256n+BigInt(b);
  let out='';for(;n>0n;n/=58n)out=ALPHABET[Number(n%58n)]+out;
  for(const b of bytes){if(b!==0)break;out='1'+out;}
  return out;
}
const key=(tag:number,i:number)=>base58(Uint8Array.from({length:32},(_,k)=>k===0?tag:k===31?i+1:7));
const wallet=key(1,0);
// Twelve token accounts. Sorted by address, accounts 9 to 12 fall beyond the first page of eight.
const accounts=Array.from({length:12},(_,i)=>({address:key(2,i),mint:key(3,i),amount:String(1000+i),decimals:6})).sort((a,b)=>a.address<b.address?-1:1);
const beyondFirstPage=accounts.slice(8);

function market({credentials=true,tradesStatus=200,bought=[] as {mint:string;daysAgo:number}[]}={}){
  const calls:string[]=[];
  const now=Date.now();
  const request:typeof fetch=async (input,init)=>{
    const u=new URL(String(input));
    calls.push(u.pathname+u.search);
    if(u.hostname==='api.jup.ag'){
      const q=Object.fromEntries(u.searchParams);
      return Response.json({inputMint:q.inputMint,outputMint:q.outputMint,inAmount:q.amount,outAmount:'900000',routePlan:[{}]});
    }
    if(u.pathname.endsWith('/simple/price'))return new Response(`{"solana":{"usd":100,"last_updated_at":${Math.floor(now/1000)-5}}}`);
    if(u.pathname.includes('/wallets/')&&u.pathname.endsWith('/pnl'))return Response.json({},{status:404});
    if(u.pathname.includes('/wallets/')&&u.pathname.endsWith('/trades')){
      if(tradesStatus!==200)return Response.json({},{status:tradesStatus});
      const from=Number(u.searchParams.get('from'))*1000,to=Number(u.searchParams.get('to'))*1000;
      const data=bought.map((b,i)=>({attributes:{tx_hash:base58(Uint8Array.from({length:64},(_,k)=>k===0?9:k===63?i+1:5)),block_number:100+i,
        block_timestamp:new Date(now-b.daysAgo*86400000).toISOString().slice(0,19)+'Z',tx_from_address:wallet,is_anomalous:false,
        from_token_address:SOL,from_token_amount:'0.1',to_token_address:b.mint,to_token_amount:'5',volume_in_usd:'10'}}))
        .filter(x=>{const t=Date.parse(x.attributes.block_timestamp);return t>=from&&t<=to+999;});
      return Response.json({data,meta:{next_cursor:null}});
    }
    const token=/\/tokens\/([^/]+)$/.exec(u.pathname);
    if(token)return Response.json({data:{id:'solana_'+token[1],type:'token',attributes:{address:token[1],price_usd:null,total_reserve_in_usd:'300',volume_usd:{h24:'0'}}}});
    if(u.pathname.endsWith('/pools'))return Response.json({data:[]});
    if(u.pathname.endsWith('/trades'))return Response.json({data:[],meta:{next_cursor:null}});
    const {method,params}=JSON.parse(String(init?.body));
    assert.equal(method,'getTokenAccountsByOwner');
    return Response.json({result:{value:params[1].programId===TOKEN?accounts.map(a=>({pubkey:a.address,
      account:{owner:TOKEN,lamports:2039280,data:{parsed:{info:{owner:wallet,mint:a.mint,state:'initialized',tokenAmount:{amount:a.amount,decimals:a.decimals}}}}}})):[]}});
  };
  return {calls,net:new Net(credentials?{COINGECKO_API_KEY:'synthetic'}:{},request)};
}

test('purchasedMints counts only the wallet\'s own SOL or USDC buys of other tokens',()=>{
  const m=key(3,0),other=key(3,1);
  const trade=(patch:object)=>({tx_hash:'a'.repeat(5),block_timestamp:'2026-12-01T00:00:00Z',tx_from_address:wallet,is_anomalous:false,from_token_address:SOL,to_token_address:m,...patch});
  const found=purchasedMints([trade({}),trade({tx_hash:'b'}),trade({tx_hash:'b'}),trade({to_token_address:other,from_token_address:USDC,block_timestamp:'2026-12-05T00:00:00Z'}),
    trade({tx_from_address:other}),trade({is_anomalous:true}),trade({block_timestamp:'bad'}),trade({from_token_address:other}),trade({to_token_address:SOL}),trade({to_token_address:'nope'})],wallet);
  assert.deepEqual([...found.keys()].sort(),[m,other].sort());
  assert.equal(found.get(m)!.trades,2);
  assert.equal(found.get(other)!.latest,Date.parse('2026-12-05T00:00:00Z'));
});

test('discovery finds bought tokens beyond the first eight accounts and claims no exact-account purchase',async()=>{
  assert.ok(pubkey(wallet)&&accounts.every(a=>pubkey(a.address)&&pubkey(a.mint)));
  const bought=[{mint:beyondFirstPage[0].mint,daysAgo:9},{mint:beyondFirstPage[2].mint,daysAgo:2},{mint:beyondFirstPage[1].mint,daysAgo:40}];
  const {net}=market({bought});
  const result=await scan(net,wallet,{cap:8,displayMarket:true,discover:'purchased'});
  // Most recent purchase first. Three of twelve accounts were returned: no whole-wallet coverage is implied.
  assert.deepEqual(result.rows.map(r=>r.address),[beyondFirstPage[2].address,beyondFirstPage[0].address,beyondFirstPage[1].address]);
  assert.equal(result.tokenAccounts,12);
  assert.equal(result.complete,false);
  assert.equal(result.nextCursor,null);
  assert.equal(result.discovery.accountsTotal,12);
  assert.equal(result.discovery.accountsMatched,3);
  assert.equal(result.discovery.accountsReturned,3);
  assert.deepEqual(result.discovery.purchasedMints.map((m:any)=>m.mint).sort(),bought.map(b=>b.mint).sort());
  // The purchase is of the mint. No account is reconciled, so none is called purchased.
  assert.deepEqual(result.discovery.reconciledAccounts,[]);
  assert.ok(result.rows.every(r=>r.purchase.kind!=='purchased'));
  assert.ok(result.rows.every(r=>r.marketComparison.market.available===true));
});

test('discovery is capped at the page size and says how many accounts matched',async()=>{
  const many=accounts.map((a,i)=>({mint:a.mint,daysAgo:1+i}));
  const result=await scan(market({bought:many}).net,wallet,{cap:8,displayMarket:true,discover:'purchased'});
  assert.equal(result.rows.length,8);
  assert.equal(result.discovery.accountsMatched,12);
  assert.equal(result.discovery.accountsReturned,8);
  assert.equal(result.nextCursor,null);
  assert.equal(result.discovery.historyComplete,true);
});

test('without wallet trades the purchase history is unknown, never empty',async()=>{
  const keyless=await scan(market({credentials:false}).net,wallet,{cap:8,displayMarket:true,discover:'purchased'});
  assert.deepEqual(keyless.rows,[]);
  assert.match(keyless.discovery.unavailable,/not enabled on this server/);
  const failed=await scan(market({tradesStatus:503}).net,wallet,{cap:8,displayMarket:true,discover:'purchased'});
  assert.deepEqual(failed.rows,[]);
  assert.match(failed.discovery.unavailable,/could not be read/);
});

test('discovery cannot be combined with the address cursor, a source account or a fallback read',async()=>{
  const {net}=market();
  for(const extra of [{cursor:accounts[0].address},{source:accounts[0].address},{fallback:true},{publicMode:'inventory' as const}])
    await assert.rejects(scan(net,wallet,{cap:8,discover:'purchased',...extra}),/own read/);
  await assert.rejects(scan(net,wallet,{cap:8,discover:'other' as any}),/own read/);
});

test('address-ordered pagination is unchanged by discovery: eight, then the rest, with no skipped or repeated account',async()=>{
  const {net}=market({bought:[{mint:beyondFirstPage[0].mint,daysAgo:1}]});
  const first=await scan(net,wallet,{cap:8,displayMarket:true});
  assert.deepEqual(first.rows.map(r=>r.address),accounts.slice(0,8).map(a=>a.address));
  assert.equal(first.nextCursor,accounts[7].address);
  assert.equal(first.complete,false);
  assert.equal('discovery' in first,false);
  const second=await scan(net,wallet,{cap:8,displayMarket:true,cursor:first.nextCursor!});
  assert.deepEqual(second.rows.map(r=>r.address),accounts.slice(8).map(a=>a.address));
  assert.equal(second.nextCursor,null);
  const all=[...first.rows,...second.rows].map(r=>r.address);
  assert.equal(new Set(all).size,12);
  // Running discovery in between changes neither page.
  await scan(net,wallet,{cap:8,displayMarket:true,discover:'purchased'});
  const again=await scan(net,wallet,{cap:8,displayMarket:true,cursor:first.nextCursor!});
  assert.deepEqual(again.rows.map(r=>r.address),second.rows.map(r=>r.address));
});

test('discovery reads wallet trades once, even when the history is incomplete',async()=>{
  const bought=[{mint:beyondFirstPage[0].mint,daysAgo:9}];
  const {net,calls}=market({bought});
  await scan(net,wallet,{cap:8,displayMarket:true,discover:'purchased'});
  const trades=calls.filter(c=>c.includes('/wallets/')&&c.endsWith('')&&c.includes('/trades'));
  assert.ok(trades.length>0);
  assert.equal(new Set(trades).size,trades.length,'a wallet-trades window was requested twice');
});