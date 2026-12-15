import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ComputeBudgetProgram,PublicKey,VersionedTransaction} from '@solana/web3.js';
import {TOKEN,TOKEN22,SOL} from '../../src/core.ts';
import {PUMP} from '../../src/pump-acquisition.ts';
import {Net} from '../../src/providers.ts';
import {pumpAccumulator,PUMP_CLOSE_ACCUMULATOR} from '../lib/server/exit.ts';
import {InvalidReclaim,reclaimBatch,reclaimSummary} from '../lib/server/reclaim.ts';
import {GET,POST} from '../app/api/reclaim/route.ts';
import {previewAllowance} from '../lib/server/preview-budget.ts';

// Deterministic public addresses, no signing keys or live transport.
const pk=(s:string)=>new PublicKey(createHash('sha256').update('reclaim '+s).digest()).toBase58();
const wallet=pk('owner'),hash=pk('blockhash'),pump=pumpAccumulator(wallet);
const rent:Record<number,number>={165:754475,170:767350};
const row=(i:number,extra=10000,space=i%2?170:165)=>({
  address:pk(String(i)),space,lamports:rent[space]+extra,program:space===165?TOKEN:TOKEN22,
  native:false,headerOwner:wallet,state:1,delegated:false,
});
type Row=ReturnType<typeof row>;
const source=(x:Row)=>{
  const data=Buffer.alloc(Math.min(166,x.space));
  new PublicKey(x.native?SOL:pk('mint')).toBuffer().copy(data);
  new PublicKey(x.headerOwner).toBuffer().copy(data,32);
  data.writeUInt32LE(x.delegated?1:0,72);
  data[108]=x.state;
  data.writeUInt32LE(x.native?1:0,109);
  if(x.space>165)data[165]=2;
  return {data:[data.toString('base64'),'base64'],owner:x.program,space:x.space,lamports:x.lamports};
};
function fixture(rows:Row[],pumpDeposit=0,modify?:(sim:any,addresses:string[])=>void){
  const calls:string[]=[],sizes:number[]=[],simulated:string[][]=[];
  const byAddress=new Map(rows.map(r=>[r.address,r]));
  const rpc=async(method:string,params:any[])=>{
    calls.push(method);
    if(method==='getTokenAccountsByOwner'){
      assert.equal(params[0],wallet);
      assert.deepEqual(params[2].dataSlice,{offset:0,length:0});
      const {mint,programId}=params[1];
      const matches=rows.filter(r=>programId?r.program===programId:r.native&&mint===SOL&&r.program===TOKEN);
      return {context:{slot:45},value:matches.map(r=>({
        pubkey:r.address,account:{owner:r.program,space:r.space,lamports:r.lamports},
      }))};
    }
    if(method==='getAccountInfo'){
      assert.equal(params[0],pump);
      return {value:pumpDeposit?{owner:PUMP,lamports:pumpDeposit}:null};
    }
    if(method==='getMinimumBalanceForRentExemption'){sizes.push(params[0]);return rent[params[0]];}
    if(method==='getLatestBlockhash')return {value:{blockhash:hash,lastValidBlockHeight:1200}};
    if(method==='getMultipleAccounts'){
      assert.ok(params[0].length<=100);
      assert.deepEqual(params[1].dataSlice,{offset:0,length:166});
      return {value:params[0].map((address:string)=>source(byAddress.get(address)!))};
    }
    assert.equal(method,'simulateTransaction');
    assert.equal(params[1].sigVerify,false);
    assert.equal(params[1].replaceRecentBlockhash,true);
    assert.equal(params[1].encoding,'base64');
    const tx=VersionedTransaction.deserialize(Buffer.from(params[0],'base64'));
    assert.equal(tx.signatures.length,1);
    assert.ok(tx.signatures[0].every(x=>x===0));
    const {staticAccountKeys:keys,compiledInstructions:ix}=tx.message;
    assert.equal(keys[0].toBase58(),wallet);
    const addresses=ix.slice(1).map(i=>keys[i.accountKeyIndexes[keys[i.programIdIndex].toBase58()===PUMP?1:0]].toBase58());
    simulated.push(addresses);
    const gross=addresses.reduce((s,a)=>{
      if(a===pump)return s+pumpDeposit;
      const r=byAddress.get(a)!;
      return s+r.lamports-rent[r.space];
    },0);
    const value={err:null,fee:5000,preBalances:[20_000_000],postBalances:[20_000_000+gross-5000],unitsConsumed:3210};
    modify?.(value,addresses);
    return {value};
  };
  return {rpc,calls,sizes,simulated};
}

test('reclaim inventory prices each size once, floors deficits and excludes wrapped principal',async()=>{
  const rows=[row(0,0),row(1,7000),row(2,1),row(3,-1),{...row(4,2_000_000_000),native:true}];
  const f=fixture(rows,1346200);
  const result=await reclaimSummary(wallet,f);
  assert.deepEqual(f.sizes,[165,170]);
  assert.deepEqual(result.minimumBySize,{165:'754475',170:'767350'});
  assert.equal(result.accounts,5);
  assert.equal(result.nativeAccounts,1);
  assert.equal(result.positions.length,4);
  assert.ok(!result.positions.some(p=>p.address===rows[4].address));
  assert.equal(result.depositLamports,String(2*rent[165]+2*rent[170]+7000));
  assert.equal(result.surplusLamports,'7001');
  assert.equal(result.accountsWithSurplus,2);
  assert.deepEqual(result.pumpAccumulator,{exists:true,lamports:'1346200'});
  assert.ok(Number.isFinite(Date.parse(result.at)));
});

test('reclaim refuses malformed, duplicated or unsafe balance data instead of fabricating zeroes',async()=>{
  for(const rows of [[row(1),row(1)],[row(0,Number.MAX_SAFE_INTEGER)],[{...row(0),space:164}]]){
    await assert.rejects(reclaimSummary(wallet,fixture(rows)));
  }
  const f=fixture([]);
  await assert.rejects(reclaimBatch({wallet:'bad'},f),InvalidReclaim);
  assert.equal(f.calls.length,0);
  await assert.rejects(reclaimBatch({wallet,accounts:[pk('not owned')]},f),InvalidReclaim);
  assert.equal(f.simulated.length,0);
});

test('pump close is first, separate and exact; 19 withdrawals plus budget fit the 20-instruction wire cap',async()=>{
  const rows=Array.from({length:20},(_,i)=>row(i));
  const f=fixture(rows,1346200);
  const result=await reclaimBatch({wallet},f);
  assert.deepEqual(result.transactions.map(t=>[t.kind,t.accounts.length]),[['pump',1],['withdraw',19],['withdraw',1]]);
  assert.equal(result.expectedChangeLamports,'1531200');
  assert.equal(result.feeLamports,'15000');
  assert.equal(result.lastValidBlockHeight,1200);
  assert.equal(result.nextCursor,null);
  for(const packet of result.transactions){
    const b=Buffer.from(packet.transaction,'base64');
    assert.ok(b.length<1232);
    const tx=VersionedTransaction.deserialize(b),m=tx.message,ix=m.compiledInstructions;
    assert.equal(tx.version,0);
    assert.equal(m.recentBlockhash,hash);
    assert.equal(m.header.numRequiredSignatures,1);
    assert.equal(m.addressTableLookups.length,0);
    assert.equal(ix.length,packet.accounts.length+1);
    assert.ok(ix.length<=20);
    const key=(index:number)=>m.staticAccountKeys[index].toBase58();
    assert.equal(key(ix[0].programIdIndex),ComputeBudgetProgram.programId.toBase58());
    assert.equal(ix[0].data[0],2);
    assert.equal(Buffer.from(ix[0].data).readUInt32LE(1),packet.kind==='pump'?100000:10000+3000*packet.accounts.length);
    for(const [j,i] of ix.slice(1).entries()){
      const account=packet.accounts[j];
      assert.ok(m.isAccountWritable(m.staticAccountKeys.findIndex(k=>k.toBase58()===account)));
      if(packet.kind==='pump'){
        const [event]=PublicKey.findProgramAddressSync([Buffer.from('__event_authority')],new PublicKey(PUMP));
        assert.equal(key(i.programIdIndex),PUMP);
        assert.deepEqual(i.accountKeyIndexes.map(key),[wallet,pump,event.toBase58(),PUMP]);
        assert.deepEqual(Buffer.from(i.data),PUMP_CLOSE_ACCUMULATOR);
      }else{
        assert.equal(key(i.programIdIndex),rows.find(r=>r.address===account)!.program);
        assert.deepEqual(i.accountKeyIndexes.map(key),[account,wallet,wallet]);
        assert.deepEqual([...i.data],[38]);
      }
    }
  }
});

test('cursor stays anchored to all positions as previous surpluses disappear and pump closes',async()=>{
  const rows=Array.from({length:400},(_,i)=>row(i));
  const first=await reclaimBatch({wallet},fixture(rows,1346200));
  assert.equal(first.transactions.length,20);
  const done=new Set(first.transactions.slice(1).flatMap(p=>p.accounts));
  assert.equal(done.size,361);
  assert.equal(first.nextCursor,362);
  for(const r of rows)if(done.has(r.address))r.lamports=rent[r.space];
  const last=await reclaimBatch({wallet,cursor:first.nextCursor!},fixture(rows.reverse()));
  assert.equal(last.nextCursor,null);
  assert.deepEqual(last.transactions.map(p=>p.accounts.length),[19,19,1]);
  assert.equal(new Set([...done,...last.transactions.flatMap(p=>p.accounts)]).size,400);
});

test('a single-packet pump review never skips a source or repeats pump on continuation',async()=>{
  const rows=[row(1),row(2)];
  const first=await reclaimBatch({wallet,maxTransactions:1},fixture(rows,1346200));
  assert.equal(first.nextCursor,1);
  assert.equal(first.transactions[0].kind,'pump');
  const second=await reclaimBatch({wallet,cursor:1,maxTransactions:1},fixture(rows,1346200));
  assert.deepEqual(second.transactions.map(t=>t.kind),['withdraw']);
  assert.equal(second.transactions[0].accounts.length,2);
  assert.equal(second.nextCursor,null);
});

test('only selected accounts at or above 1000 lamports with current matching owner are simulated',async()=>{
  const rows=[row(0,999),row(1,1000),row(2,10000),{...row(3),headerOwner:pk('other')},row(4)];
  const f=fixture(rows);
  const result=await reclaimBatch({wallet,accounts:rows.slice(0,4).map(r=>r.address)},f);
  assert.equal(f.simulated.length,1);
  assert.deepEqual(f.simulated[0].sort(),[rows[1].address,rows[2].address].sort());
  assert.equal(result.expectedChangeLamports,'6000');
  assert.equal(result.excludedAccounts,1);
});

test('a failed simulation drops its whole packet without dropping successful siblings',async()=>{
  const rows=Array.from({length:20},(_,i)=>row(i));
  const f=fixture(rows,0,(v,addresses)=>{if(addresses.length===19)v.err={InstructionError:[4,'InvalidArgument']};});
  const result=await reclaimBatch({wallet},f);
  assert.equal(f.simulated.length,2);
  assert.equal(result.transactions.length,1);
  assert.equal(result.expectedChangeLamports,'5000');
  assert.equal(result.feeLamports,'5000');
  assert.equal(result.excludedAccounts,19);
});

test('an unavailable simulation is excluded rather than forwarded or charged',async()=>{
  const f=fixture([row(1)],1346200,(_,addresses)=>{
    if(addresses[0]===pump)throw Error('RPC timeout');
  });
  const result=await reclaimBatch({wallet},f);
  assert.equal(result.excludedAccounts,1);
  assert.deepEqual(result.transactions.map(tx=>tx.kind),['withdraw']);
  assert.equal(result.expectedChangeLamports,'5000');
  assert.equal(result.feeLamports,'5000');
});

test('frozen and delegated sources are tested, not assumed successful or rejected on sight',async()=>{
  for(const r of [{...row(1),state:2},{...row(2),delegated:true}]){
    const failed=fixture([r],0,v=>{v.err={InstructionError:[1,'Custom']};});
    const result=await reclaimBatch({wallet},failed);
    assert.deepEqual(failed.simulated,[[r.address]]);
    assert.equal(result.excludedAccounts,1);
    assert.equal(result.transactions.length,0);
    const success=await reclaimBatch({wallet},fixture([r]));
    assert.equal(success.transactions.length,1);
  }
});

test('nonpositive, missing and inconsistent simulated wallet changes never reach the wallet',async()=>{
  for(const amount of [1000,5000]){
    const result=await reclaimBatch({wallet},fixture([row(1,amount)]));
    assert.equal(result.transactions.length,0);
  }
  for(const bad of [{preBalances:null},{postBalances:[40_000_000]},{fee:null},{err:undefined}]){
    const result=await reclaimBatch({wallet},fixture([row(1)],0,v=>Object.assign(v,bad)));
    assert.deepEqual(result.transactions,[]);
    assert.equal(result.feeLamports,'0');
    assert.equal(result.expectedChangeLamports,'0');
  }
});

const request=(address:string,ip:string,body?:unknown)=>new Request('http://localhost/api/reclaim?wallet='+address,{
  headers:{'x-real-ip':ip,'content-type':'application/json'},
  ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),
});

test('exhausted auto-check previews leave reclaim review and approval refresh available',async t=>{
  t.mock.method(Date,'now',()=>150000);
  t.mock.method(Net.prototype,'rpc',fixture([row(1)]).rpc);
  const ip='192.0.2.3';
  for(let i=0;i<8;i++)assert.equal(previewAllowance(wallet,ip),true);
  assert.equal(previewAllowance(wallet,ip),false);
  assert.equal((await GET(request(wallet,ip))).status,200);
  assert.equal((await POST(request(wallet,ip,{wallet}))).status,200);
  assert.equal((await POST(request(wallet,ip,{wallet}))).status,200);
});

test('reclaim routes reject bad input and enforce wallet and IP budgets across reads and batches',async t=>{
  let now=250000;
  t.mock.method(Date,'now',()=>now);
  const f=fixture([row(1)]);
  t.mock.method(Net.prototype,'rpc',f.rpc);
  const ip='192.0.2.1';
  assert.equal((await GET(request('bad',ip))).status,400);
  for(const bad of [{wallet,cursor:-1},{wallet,cursor:1.5},{wallet,maxTransactions:21},{wallet,accounts:['abc']},
    {wallet,accounts:[pk('x'),pk('x')]},{wallet,accounts:[]},{wallet,pad:'x'.repeat(25000)}]){
    assert.equal((await POST(request(wallet,ip,bad))).status,400);
  }
  assert.equal(f.calls.length,0);
  for(let i=0;i<6;i++){
    const result=i%2?await POST(request(wallet,ip,{wallet})):await GET(request(wallet,ip));
    assert.equal(result.status,200);
    assert.equal(result.headers.get('cache-control'),'no-store');
    const data=await result.json();
    assert.equal(i%2?data.expectedChangeLamports:data.surplusLamports,i%2?'5000':'10000');
  }
  const before=f.calls.length;
  assert.equal((await GET(request(wallet,'192.0.2.2'))).status,429);
  assert.equal((await POST(request(pk('other'),ip,{wallet:pk('other')}))).status,429);
  assert.equal(f.calls.length,before);
  now+=9999;
  assert.equal((await GET(request(wallet,ip))).status,429);
  now++;
  assert.equal((await GET(request(wallet,ip))).status,200);
  assert.equal((await GET(request(wallet,ip))).status,429);
});

test('route accepts a bounded 400-address selection and allows a smaller review than the server cap',async t=>{
  t.mock.method(Date,'now',()=>350000);
  const rows=Array.from({length:400},(_,i)=>row(i));
  const f=fixture(rows);
  t.mock.method(Net.prototype,'rpc',f.rpc);
  const r=await POST(request(wallet,'192.0.2.5',{wallet,accounts:rows.map(x=>x.address),maxTransactions:6}));
  assert.equal(r.status,200);
  const data=await r.json();
  assert.equal(data.transactions.length,6);
  assert.equal(data.nextCursor,115);
});
