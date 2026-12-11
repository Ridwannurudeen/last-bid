import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {validWalletPnl} from '../src/history.ts';
import {SOL,USDC,TOKEN,TOKEN22} from '../src/core.ts';
import {Net} from '../src/providers.ts';
import {probeSummary,scan} from '../src/probe.ts';
import {gateReceiptFromProbe} from '../src/gate-receipt.ts';

const body={data:{id:SOL,type:'wallet_pnl',attributes:{
  wallet_address:SOL,networks:[{network:'solana'}],token_stats:[{network:'solana',address:USDC}],
}}};
test('wallet PnL is one matching filtered JSON API document, not a row array',()=>{
  assert.equal(validWalletPnl(body,SOL),true);
  assert.equal(validWalletPnl(body,TOKEN),false);
  assert.equal(validWalletPnl({data:[body.data]},SOL),false);
  assert.equal(validWalletPnl({data:{...body.data,attributes:{...body.data.attributes,networks:[{network:'eth'}]}}},SOL),false);
  assert.equal(validWalletPnl({data:{...body.data,attributes:{...body.data.attributes,token_stats:[]}}},SOL),true);
});

test('exact source absent from owner inventory avoids CoinGecko wallet history calls',async()=>{
  const net=new Net({COINGECKO_API_KEY:'internal-test-fixture'},async()=>{throw Error('unexpected provider call')});
  net.accounts=async()=>[{address:SOL,mint:USDC,program:TOKEN,amount:'1',decimals:6,state:'initialized',lamports:2039280,delegate:null,closeAuthority:null}];
  let cgCalls=0;
  net.cg=async()=>{cgCalls++;throw Error('unexpected history call');};
  const out=await scan(net,SOL,{source:TOKEN,cap:1});
  assert.equal(out.rows.length,0);
  assert.equal(cgCalls,0);
  assert.match(out.history.pnl,/not requested/);
});

const wallet='11111111111111111111111111111111';
const sources=[SOL,USDC,TOKEN,TOKEN22];
const signatures=sources.map((_,i)=>'1'.repeat(63)+String(i+2));
const mint='JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
function sample(history:unknown={id:'usd-coin',market_data:{current_price:{usd:1.02}}},status=200){
  const reads:string[]=[];
  const blockTime=Math.floor(Date.now()/1000)-86400;
  const net=new Net({},async(input,init)=>{
    const url=new URL(String(input));
    if(url.hostname==='api.jup.ag'){
      const amount=url.searchParams.get('amount');
      if(amount==='4')return Response.json({error:'Failed to get quotes'},{status:400});
      return Response.json({inputMint:mint,outputMint:SOL,inAmount:amount,outAmount:amount==='1'?'1000000':'10000',routePlan:[{}]});
    }
    if(url.hostname==='api.coingecko.com'){
      if(url.pathname.endsWith('/simple/price'))return Response.json({solana:{usd:60,last_updated_at:Math.floor(Date.now()/1000)}});
      return Response.json(history,{status});
    }
    if(url.hostname==='api.geckoterminal.com')return Response.json({data:[]});
    const {method,params}=JSON.parse(String(init?.body));
    if(method==='getSignaturesForAddress'){
      reads.push(params[0]);
      const i=sources.indexOf(params[0]);
      return Response.json({result:[{signature:signatures[i],slot:90+i,blockTime,err:null,confirmationStatus:'finalized'}]});
    }
    const i=signatures.indexOf(params[0]),amount=String(i+1);
    const balance=(mint:string,amount:string)=>({mint,owner:wallet,programId:TOKEN,accountIndex:mint===USDC?2:1,uiTokenAmount:{amount,decimals:6}});
    return Response.json({result:{slot:90+i,blockTime,
      transaction:{signatures:[params[0]],message:{accountKeys:[{pubkey:wallet,signer:true},{pubkey:sources[i],writable:true},{pubkey:'1'.repeat(31)+'9',writable:true}],instructions:[{programId:mint}]}},
      meta:{err:null,preTokenBalances:[balance(mint,'0'),balance(USDC,'1000000')],postTokenBalances:[balance(mint,amount),balance(USDC,'0')]}}});
  });
  net.accounts=async()=>sources.map((address,i)=>({address,mint,program:TOKEN,amount:String(i+1),decimals:6,state:i===2?'frozen':'initialized',lamports:2039280,delegate:null,closeAuthority:null}));
  return {net,reads};
}

test('public diagnostic applies the same RPC budget across routes, dust, blocked and ambiguous rows',async()=>{
  const {net,reads}=sample();
  const report=await scan(net,wallet,{fallback:true,publicMode:'estimates'});
  assert.deepEqual(reads,sources.toSorted());
  const rows=report.rows.toSorted((a,b)=>Number(a.amount)-Number(b.amount));
  assert.deepEqual(rows.map(r=>r.quote.kind),['sellable','dust','unknown','unknown']);
  assert.equal(rows[2].transfer.kind,'blocked');
  assert.equal(rows[1].status,'unknown');
  assert.match(rows[0].quote.price.url,/^https:\/\/api\.coingecko\.com\//);
  for(const row of rows){
    assert.equal(row.costMicros,'1020000');
    assert.equal(row.costSource,'rpc_derived');
    assert.equal(row.evidence.usdReferences[0].signature,signatures[sources.indexOf(row.address)]);
    assert.match(row.evidence.usdReferences[0].url,/\/coins\/usd-coin\/history\?date=/);
  }
  assert.equal(await net.solUsd(),null);
  const reports=[wallet,...sources].map(wallet=>({...report,wallet,rows:[rows[1]],scanned:1,tokenAccounts:1}));
  const summary=probeSummary(reports,wallet);
  assert.equal(summary.status,'INCONCLUSIVE');
  assert.equal(summary.passedWallets,0);
  assert.equal(summary.wallets[0].purchaseRecord.indexed,null);
  assert.throws(()=>gateReceiptFromProbe({schema:'last-bid-probe/1',checkedAt:new Date().toISOString(),report:reports},wallet),/inventory/);
});

test('public estimates reject stale, future, malformed or unavailable spot and historical data',async()=>{
  const now=Math.floor(Date.now()/1000);
  for(const [ts,usd,status] of [[now-601,60,200],[now+30,60,200],[now,0,200],[now,60,429],[now,'60',200]] as const){
    const net=new Net({},async()=>Response.json({solana:{usd,last_updated_at:ts}},{status}));
    assert.equal(await net.solUsd(true),null);
  }
  for(const [id,usd,status] of [['solana',1,200],['usd-coin',0,200],['usd-coin','1',200],['usd-coin',1,429]] as const){
    const {net}=sample({id,market_data:{current_price:{usd}}},status);
    const report=await scan(net,wallet,{cap:1,fallback:true,publicMode:'estimates'});
    assert.equal(report.rows[0].costMicros,null);
    assert.deepEqual(report.rows[0].evidence.usdReferences,[]);
  }
});

test('ordinary keyless previews still skip public prices and broad history',async()=>{
  const {net,reads}=sample();
  const report=await scan(net,wallet,{fallback:true});
  assert.equal(report.mode,'mainnet-readonly');
  assert.deepEqual(reads,[]);
  assert.ok(report.rows.every(row=>row.quote.kind==='unknown'&&row.costMicros===null));
});

test('keyless CLI reports unavailable indexed coverage on failed and empty inventories',()=>{
  for(const flags of [[],['--public-diagnostic']]){
    for(const result of [{},{result:{value:[]}}]){
      const RPC_URL='data:application/json,'+encodeURIComponent(JSON.stringify(result));
      const run=spawnSync(process.execPath,['scripts/probe.ts',...flags,wallet],{env:{RPC_URL},encoding:'utf8'});
      assert.equal(run.status,4,run.stderr);
      const summary=JSON.parse(run.stdout);
      assert.equal(summary.status,'INCONCLUSIVE');
      assert.equal(summary.diagnosticOnly,true);
      assert.equal(summary.wallets[0].tokenAccounts,'result' in result?0:null);
      assert.equal(summary.wallets[0].purchaseRecord.indexed,null);
      assert.equal(summary.wallets[0].purchaseRecord.needsRpcFallback,null);
    }
  }
});

test('authenticated CLI refuses a different RPC genesis before any wallet collection',()=>{
  const RPC_URL='data:application/json,'+encodeURIComponent(JSON.stringify({result:'different-genesis'}));
  const run=spawnSync(process.execPath,['scripts/probe.ts',wallet],{
    env:{RPC_URL,COINGECKO_API_KEY:'synthetic'},encoding:'utf8',
  });
  assert.equal(run.status,2,run.stderr);
  assert.match(run.stderr,/verified Solana Mainnet RPC/);
  assert.equal(run.stdout,'');
});
