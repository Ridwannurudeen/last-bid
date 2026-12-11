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
