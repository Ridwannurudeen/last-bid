import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validWalletPnl} from '../src/history.ts';
import {SOL,USDC,TOKEN} from '../src/core.ts';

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
  const {Net}=await import('../src/providers.ts');
  const {scan}=await import('../src/probe.ts');
  const net=new Net({COINGECKO_API_KEY:'internal-test-fixture'},async()=>{throw Error('unexpected provider call')});
  net.accounts=async()=>[{address:SOL,mint:USDC,program:TOKEN,amount:'1',decimals:6,state:'initialized',lamports:2039280,delegate:null,closeAuthority:null}];
  let cgCalls=0;
  net.cg=async()=>{cgCalls++;throw Error('unexpected history call');};
  const out=await scan(net,SOL,{source:TOKEN,cap:1});
  assert.equal(out.rows.length,0);
  assert.equal(cgCalls,0);
  assert.match(out.history.pnl,/not requested/);
});
