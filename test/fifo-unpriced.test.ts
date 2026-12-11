import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SOL,TOKEN,TOKEN22,USDC} from '../src/core.ts';
import {fifo,rpcHistory} from '../src/history.ts';
import {Net} from '../src/providers.ts';

const trade=(ts:number,delta:bigint,usd:bigint|null)=>({signature:String(ts),ts,delta,usd,source:'rpc_derived'});
const unknown={costMicros:null,lotDates:[],costSource:null,lots:[]};

test('only retained lots supply FIFO basis after several disposals consume an unpriced purchase',()=>{
  const first=trade(1000,7n,null),kept=trade(2000,9n,9007199254740997n);
  const events=[kept,trade(3000,-4n,null),first,trade(4000,-6n,null)];
  const result=fifo(events,6n);
  assert.deepEqual(result,{costMicros:'6004799503160665',lotDates:['1970-01-01T00:00:02.000Z'],costSource:'rpc_derived',
    lots:[{amount:'6',costMicros:'6004799503160665',acquiredAt:'1970-01-01T00:00:02.000Z',source:'rpc_derived',signature:'2000'}]});
  assert.deepEqual(fifo(events,7n),unknown);
  assert.deepEqual(fifo(events.slice(0,3),12n),unknown);
  assert.deepEqual(fifo([...events,trade(5000,1n,null)],7n),unknown);
});

test('a later priced purchase cannot repair invalid amounts, prices or ambiguous ordering',()=>{
  const first=trade(1000,7n,null),exit=trade(2000,-7n,null),kept=trade(3000,6n,55n);
  for(const usd of [0n,-1n,1.5,'not a price',undefined]){
    assert.deepEqual(fifo([{...first,usd:usd as bigint},exit,kept],6n),unknown);
  }
  assert.deepEqual(fifo([{...first,source:'coingecko_trades'},exit,kept],6n),unknown);
  assert.deepEqual(fifo([{...first,delta:7 as unknown as bigint},exit,kept],6n),unknown);
  assert.deepEqual(fifo([first,{...exit,delta:-8n},kept],5n),unknown);
  assert.deepEqual(fifo([first,{...exit,ts:first.ts},kept],6n),unknown);
  assert.deepEqual(fifo([{...first,position:1},{...exit,ts:first.ts,position:1},kept],6n),unknown);
  assert.deepEqual(fifo([{...first,position:1},{...exit,ts:first.ts,position:NaN},kept],6n),unknown);
  assert.deepEqual(fifo([first,{...exit,signature:first.signature},kept],6n),unknown);
});

test('exact RPC history preserves both paid buys but values only the remaining purchase',async()=>{
  const wallet=TOKEN,account={address:SOL,mint:TOKEN22,amount:'5',program:TOKEN,decimals:6};
  const entries=[0,1,2].map(i=>({signature:'1'.repeat(63)+String(i+2),slot:100+i,
    blockTime:1767225600+86400*i,err:null,confirmationStatus:'finalized'}));
  const balance=(accountIndex:number,mint:string,amount:string)=>({accountIndex,mint,owner:wallet,programId:TOKEN,uiTokenAmount:{amount,decimals:6}});
  const netFor=(historical:unknown)=>new Net({COINGECKO_API_KEY:'synthetic'},async (url,init)=>{
    const request=new URL(String(url));
    if(request.hostname==='pro-api.coingecko.com'){
      return request.searchParams.get('date')==='2026-01-03'?Response.json(historical):Response.json({}, {status:404});
    }
    const {method,params}=JSON.parse(String(init?.body));
    if(method==='getSignaturesForAddress')return Response.json({result:[...entries].reverse()});
    const i=entries.findIndex(e=>e.signature===params[0]);
    const {signature,slot,blockTime}=entries[i];
    const target=balance(1,account.mint,i===2?'5':'7'),payment=balance(2,USDC,i===2?'2500001':'1000000');
    return Response.json({result:{slot,blockTime,transaction:{signatures:[signature],message:{
      accountKeys:[{pubkey:wallet,signer:true},{pubkey:account.address,writable:true},{pubkey:USDC,writable:true}],
      instructions:[{programId:'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'}]}},
      meta:{err:null,preTokenBalances:[i===1?target:balance(1,account.mint,'0'),i===1?balance(2,USDC,'0'):payment],
        postTokenBalances:[i===1?balance(1,account.mint,'0'):target,i===1?payment:balance(2,USDC,'0')]}}});
  });
  const market_data={current_price:{usd:1}};
  const result=await rpcHistory(netFor({id:'usd-coin',market_data}),wallet,account);
  assert.deepEqual(result.buys,[entries[2].signature,entries[0].signature]);
  assert.equal(result.reason,null);
  assert.equal(result.cost.costMicros,'2500001');
  assert.deepEqual(result.cost.lots.map(l=>l.signature),[entries[2].signature]);
  for(const payload of [{id:'solana',market_data},{market_data},{id:'usd-coin',market_data:{current_price:{usd:'1'}}}]){
    const invalid=await rpcHistory(netFor(payload),wallet,account);
    assert.deepEqual(invalid.buys,result.buys);
    assert.equal(invalid.cost.costMicros,null);
  }
});
