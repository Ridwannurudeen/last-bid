import assert from 'node:assert/strict';
import test from 'node:test';
import {PublicKey} from '@solana/web3.js';
import {indexedSeller,recordFinalizedSale,type SaleCheckpoint} from '../lib/server/sale-registry.ts';
import {isolatedRedis} from './redis-fixture.mts';

const [program,mint,wallet,source,buyer]=[1,2,3,4,5].map(n=>new PublicKey(Buffer.alloc(32,n)).toBase58());
const env={LAST_BID_KV_REST_URL:'https://registry-fixture.upstash.io',LAST_BID_KV_REST_TOKEN:'fixture-token'};
const proof:SaleCheckpoint={cluster:'mainnet-beta',program,mint,start:50n,slot:300,count:1n};
const row={saleId:'0',mint,wallet,source,slot:'75',signature:'1'.repeat(64),evidenceHash:'ab'.repeat(32)};

test('invalid chain checkpoints and ambiguous Redis replies never clear a buyer',async()=>{
  const signal=AbortSignal.timeout(1000);
  let called=0;
  for(const partial of [{count:0n},{start:0n},{start:301n},{slot:NaN},{mint:'bad'}]){
    assert.equal(await indexedSeller({...proof,...partial},buyer,signal,env,async()=>{called++;return Response.json({result:'clear'});}), 'unverified');
  }
  assert.equal(called,0);
  for(const body of [{result:null},{result:1},{result:'ok'},{result:'clear',error:'failed'}]){
    assert.equal(await indexedSeller(proof,buyer,signal,env,async()=>Response.json(body)),'unverified');
  }
  assert.equal(await recordFinalizedSale(proof.cluster,program,row,signal,env,async()=>Response.json({error:'down'})),false);
  assert.equal(await indexedSeller(proof,buyer,signal,{}),'unverified');
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('real registry requires matching sale IDs, membership cardinality and finalized slot bounds',{timeout:15000},async t=>{
  const {cli,redis}=await isolatedRedis(t);
  const signal=AbortSignal.timeout(10000);
  const store=(sale:typeof row)=>recordFinalizedSale(proof.cluster,program,sale,signal,env,redis);
  const read=(who:string,partial:Partial<SaleCheckpoint>={})=>indexedSeller({...proof,...partial},who,signal,env,redis);
  assert.equal(await read(buyer),'unverified');
  assert(await store(row));
  assert(await store(row));
  assert.equal(await read(wallet),'prior');
  assert.equal(await read(buyer),'clear');
  for(const partial of [{start:76n},{slot:74},{mint:source},{program:source},{cluster:'devnet' as const},{count:2n}]){
    assert.equal(await read(buyer,partial),'unverified');
  }
  for(let i=1;i<130;i++){
    assert(await store({...row,saleId:String(i),slot:String(75+i),source:new PublicKey(Buffer.alloc(32,i)).toBase58()}));
  }
  assert.equal(await read(buyer),'unverified');
  assert.equal(await read(wallet,{count:130n}),'prior');
  assert.equal(await read(buyer,{count:130n}),'clear');
  assert.equal(await read(buyer,{count:130n,slot:203}),'unverified');
  const members=cli('KEYS','*:sellers');
  assert.equal(cli('ZREM',members,wallet+':0'),'1');
  assert.equal(await read(buyer,{count:130n}),'unverified');
  assert.equal(await store({...row,saleId:'130'}),false);
});

if(process.env.LAST_BID_TEST_REDIS==='1')test('contradictory sale IDs and orphan memberships quarantine the mint until rebuild',{timeout:15000},async t=>{
  const {cli,redis}=await isolatedRedis(t);
  const signal=AbortSignal.timeout(10000);
  const store=(sale:typeof row)=>recordFinalizedSale(proof.cluster,program,sale,signal,env,redis);
  const read=(who:string)=>indexedSeller(proof,who,signal,env,redis);
  assert(await store(row));
  assert.equal(await store({...row,wallet:buyer}),false);
  assert.equal(await read(buyer),'unverified');
  assert.equal(await read(wallet),'unverified');
  assert.equal(await store(row),false);
  assert.equal(await store({...row,saleId:'1'}),false);
  const records=cli('KEYS','*:records'),members=cli('KEYS','*:sellers');
  assert.equal(cli('HGET',records,'conflict'),'1');
  cli('DEL',records,members);
  assert(await store(row));
  assert.equal(await read(wallet),'prior');
  cli('HDEL',records,row.saleId);
  assert.equal(await store(row),false);
  assert.equal(cli('HGET',records,'conflict'),'1');
  assert.equal(await read(buyer),'unverified');
});
