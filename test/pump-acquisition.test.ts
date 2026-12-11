import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SOL,TOKEN,TOKEN22} from '../src/core.ts';
import {hasPumpInteraction,pumpAcquisition} from '../src/pump-acquisition.ts';

const abc='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58(data:Buffer){
  let n=BigInt('0x'+data.toString('hex')),s='';
  for(;n;n/=58n)s=abc[Number(n%58n)]+s;
  return '1'.repeat(data.findIndex(b=>b!==0))+s;
}
const key=(n:number)=>b58(Buffer.alloc(32,n));
const curve='6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',amm='pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
const system='11111111111111111111111111111111';
const mint=key(31),wallet=key(32),address=key(33),signature=b58(Buffer.alloc(64,34));
const curveKeys={authority:'8FmD9pLWsuBapZ2WvccMR4BE9UMNqQJFy9kJcBQHyr8',baseVault:'B1AwmtPpTsq3axVdgteSu5xYyzXqH9QMAvGgFe88xcxe',quoteVault:null,eventAuthority:'Ce6TQqeHC9p8KetsN6JsjHK7UTZk7nasjjnr7XxXp9F1'};
const poolKeys={authority:'GSVHfA85mcmrZm6hYR1zAfVCcDa9aaDYC5LnxMutThqA',baseVault:'GHHkBCWgiAi5GG3DKr8JCBwsKR9MYFx5gni3cn456ApH',quoteVault:'wdsXiy42QtvAH2UGNxa1VhimobnyYDKujGRkTosDPbY',eventAuthority:'GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR'};
const derive=(venue:'pump'|'pumpswap')=>venue==='pump'?curveKeys:poolKeys;

// Sanitized transfer amounts, event lengths and CPI levels from three public finalized buys.
function fixture(version:'curve'|'pool'|'older'){
  const isCurve=version==='curve',older=version==='older';
  const program=isCurve?TOKEN:TOKEN22,venue=isCurve?curve:amm,k=isCurve?curveKeys:poolKeys;
  const amount=isCurve?13768426127713n:older?21365397744n:5347409031654n;
  const cost=isCurve?2000000000n:older?995000000n:19980000000n;
  const fees=older?[989568237n,246899n,4937966n,246898n]:[19802136498n,4940653n,167982196n,4940653n];
  const a=Array.from({length:isCurve?17:older?27:26},(_,i)=>key(i+1));
  if(isCurve)Object.assign(a,{1:mint,2:SOL,3:TOKEN,4:TOKEN,5:k.authority,6:k.baseVault,8:wallet,9:address,14:system});
  else Object.assign(a,{0:k.authority,1:wallet,3:mint,4:SOL,5:address,7:k.baseVault,8:k.quoteVault,11:TOKEN22,12:TOKEN,13:system,14:'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'});
  a[15]=k.eventAuthority;a[16]=venue;
  const depth=older?3:2;
  const blockTime=older?1777604294:isCurve?1795124270:1788296320;
  const args=Buffer.alloc(isCurve?25:24);
  args.write(isCurve?'e1f7501ed5b38488':'c62e1552b4d9e870','hex');args.writeBigUInt64LE(cost,8);args.writeBigUInt64LE(1n,16);
  const event=Buffer.alloc(isCurve?413:older?463:488);
  event.write(isCurve?'e445a52e51cb9a1dbddb7fd34ee661ee':'e445a52e51cb9a1d67f4521f2cf57777','hex');
  event.writeBigUInt64LE(BigInt(blockTime),isCurve?97:16);
  event.writeBigUInt64LE(amount,isCurve?56:24);
  event.writeUInt32LE(18,isCurve?266:409);event.write('buy_exact_quote_in',isCurve?270:413);
  if(isCurve){
    Buffer.alloc(32,31).copy(event,16);Buffer.alloc(32,32).copy(event,65);event[64]=1;
    event.writeBigUInt64LE(1975308641n,48);event.writeBigUInt64LE(18765433n,177);event.writeBigUInt64LE(5925926n,225);
    event.writeBigUInt64LE(1975308641n,357);
  }else{
    let n=0n;for(const c of k.authority)n=n*58n+BigInt(abc.indexOf(c));
    Buffer.from(n.toString(16).padStart(64,'0'),'hex').copy(event,128);
    for(const [offset,id] of [[160,32],[192,33],[224,7],[256,10],[288,11]])Buffer.alloc(32,id).copy(event,offset);
    event.writeBigUInt64LE(older?cost:20000000000n,48);
    const lp=older?1975187n:39525223n;
    for(const [offset,value] of [[32,cost],[72,cost],[88,lp],[104,fees[1]+fees[3]],[112,fees[0]],[120,fees[0]-lp],[360,fees[2]],[401,1n],[455,fees[3]]] as const)event.writeBigUInt64LE(value,offset);
  }
  const transfer=(source:string,destination:string,authority:string,base:boolean,n:bigint)=>({
    programId:base?program:TOKEN,stackHeight:depth+1,parsed:{type:'transferChecked',info:{source,destination,authority,mint:base?mint:SOL,tokenAmount:{amount:String(n),decimals:base?6:9}}}});
  const receipt={programId:venue,stackHeight:depth+1,data:b58(event),accounts:[k.eventAuthority]};
  const buy={programId:venue,stackHeight:depth,data:b58(args),accounts:a};
  const base=transfer(k.baseVault,address,k.authority,true,amount);
  const debit={programId:system,stackHeight:depth+1,parsed:{type:'transfer',info:{source:wallet,destination:k.authority,lamports:Number(cost)}}};
  const quote=[8,10,17,25].map((to,i)=>transfer(a[6],a[to],wallet,false,fees[i]));
  const init={programId:TOKEN,stackHeight:depth,parsed:{type:'initializeAccount3',info:{account:a[6],owner:wallet,mint:SOL}}};
  const create={programId:system,stackHeight:depth,parsed:{type:'createAccount',info:{source:wallet,newAccount:a[6],owner:TOKEN,space:165,lamports:2039280+(older?Number(cost):0)}}};
  const wrap={programId:system,stackHeight:depth,parsed:{type:'transfer',info:{source:wallet,destination:a[6],lamports:20000000000}}};
  const sync={programId:TOKEN,stackHeight:depth,parsed:{type:'syncNative',info:{account:a[6]}}};
  const sibling={programId:TOKEN,stackHeight:depth,parsed:{type:'transfer',info:{source:a[6],destination:key(46),authority:wallet,amount:'20000000'}}};
  const close={programId:TOKEN,stackHeight:depth,parsed:{type:'closeAccount',info:{account:a[6],owner:wallet,destination:wallet}}};
  const wrapper={programId:key(46),stackHeight:2,data:'2',accounts:a};
  const instructions=[...(older?[wrapper]:[]),...(!isCurve?[create,init,...(older?[]:[wrap,sync])]:[]),buy,base,...(isCurve?[debit]:quote),receipt,...(isCurve?[]:older?[close]:[sibling,close])];
  const keys=[...new Set([...a,key(46)])].map(pubkey=>({pubkey,signer:pubkey===wallet}));
  const balance=(account:string,owner:string,n:bigint)=>({accountIndex:keys.findIndex(x=>x.pubkey===account),owner,programId:program,mint,uiTokenAmount:{amount:String(n),decimals:6}});
  const tx={blockTime,transaction:{signatures:[signature],message:{accountKeys:keys,instructions:[{...wrapper,stackHeight:1}]}},
    meta:{err:null,preTokenBalances:[balance(k.baseVault,k.authority,amount)],postTokenBalances:[balance(k.baseVault,k.authority,0n),balance(address,wallet,amount)],innerInstructions:[{index:0,instructions}]}};
  const payerBalance={...balance(a[6],wallet,0n),programId:TOKEN,mint:SOL,uiTokenAmount:{amount:'0',decimals:9}};
  const read=()=>pumpAcquisition(tx,wallet,{address,mint,program,decimals:6},signature,derive);
  return {tx,read,amount,cost,blockTime,buy,base,debit,quote,receipt,instructions,event,init,create,wrap,sync,close,sibling,payerBalance};
}

for(const variant of ['curve','pool','older'] as const)test('scoped gross debit for '+variant,()=>{
  const f=fixture(variant);
  assert.deepEqual(f.read(),{delta:f.amount,spent:f.cost,paidMint:SOL,ts:f.blockTime*1000,venue:variant==='curve'?'pump':'pumpswap',consideration:'gross_swap_debit'});
  f.instructions.push({...f.debit,stackHeight:f.buy.stackHeight});
  assert.equal(f.read()?.spent,f.cost);
});

test('direct buys have one top-level parent and a single finalized instruction group',()=>{
  assert.equal(hasPumpInteraction(null),false);
  assert.equal(hasPumpInteraction({transaction:{message:{instructions:[]}}}),false);
  const f=fixture('curve');
  assert.equal(hasPumpInteraction(f.tx),true);
  f.tx.transaction.message.instructions=[{...f.buy,stackHeight:1}];
  f.instructions.shift();
  for(const z of f.instructions)z.stackHeight=2;
  assert.equal(hasPumpInteraction(f.tx),true);
  assert.equal(f.read()?.spent,f.cost);
  f.tx.meta.innerInstructions.push({index:0,instructions:[]});
  assert.equal(f.read(),null);
});

test('unsupported scopes, false identity and uncorroborated debits stay unknown',()=>{
  for(const change of [
    (f:ReturnType<typeof fixture>)=>{f.tx.transaction.signatures[0]=key(45);},
    f=>{f.tx.transaction.message.accountKeys.forEach(k=>k.signer=false);},
    f=>{f.tx.meta.innerInstructions[0].index=1;},
    f=>{f.base.stackHeight++;},
    f=>{f.buy.accounts[0]=key(45);},
    f=>{f.buy.accounts[4]=mint;},
    f=>{f.base.parsed.info.authority=wallet;},
    f=>{f.tx.meta.postTokenBalances[1].uiTokenAmount.amount='10';},
    f=>{f.tx.meta.postTokenBalances.shift();},
    f=>{f.tx.meta.preTokenBalances[0].owner=wallet;},
    f=>{f.tx.meta.postTokenBalances.push(f.tx.meta.postTokenBalances[1]);},
    f=>{f.tx.blockTime++;},
    f=>{f.buy.data=b58(Buffer.alloc(24,7));},
    f=>{f.quote[0].parsed.info.tokenAmount.amount='9';},
    f=>{f.quote[0].parsed.info.destination=key(45);},
    f=>{f.quote[0].stackHeight=f.buy.stackHeight;},
    f=>{f.init.parsed.info.owner=key(45);},
    f=>{f.instructions.push({...f.base,stackHeight:2});},
    f=>{f.instructions.push(f.buy);},
    f=>{f.instructions.unshift({...f.buy,data:b58(Buffer.from('5df6823ce7e940b2','hex'))});},
    f=>{f.receipt.data=b58(f.event.subarray(0,-1));},
    f=>{f.event[72]^=1;f.receipt.data=b58(f.event);},
  ] as ((f:ReturnType<typeof fixture>)=>void)[]){
    const f=fixture('pool');change(f);assert.equal(f.read(),null,String(change));
  }
  const curveBuy=fixture('curve');curveBuy.debit.parsed.info.lamports--;assert.equal(curveBuy.read(),null);
  const wrongCurve=fixture('curve');wrongCurve.buy.accounts[5]=wallet;assert.equal(wrongCurve.read(),null);
  const wrongFee=fixture('curve');wrongFee.event[225]^=1;wrongFee.receipt.data=b58(wrongFee.event);assert.equal(wrongFee.read(),null);
});

test('PumpSwap requires consistent wallet-owned WSOL evidence throughout the transaction',()=>{
  for(const field of [{owner:key(45)},{mint},{programId:TOKEN22},{uiTokenAmount:{amount:'0',decimals:6}}]){
    const f=fixture('pool');
    f.instructions.pop();
    f.tx.meta.postTokenBalances.push({...f.payerBalance,...field});
    assert.equal(f.read(),null);
  }
  const f=fixture('pool');
  f.instructions.splice(0,4);
  f.tx.meta.preTokenBalances.push({...f.payerBalance,uiTokenAmount:{amount:'20000000000',decimals:9}});
  f.instructions.pop();f.tx.meta.postTokenBalances.push(f.payerBalance);
  assert.equal(f.read()?.spent,f.cost);
  f.payerBalance.owner=key(45);
  assert.equal(f.read(),null);
});

test('PumpSwap rejects third-party funding, unmatched wrapping and ownership changes',()=>{
  for(const change of [
    (f:ReturnType<typeof fixture>)=>{f.wrap.parsed.info.source=key(45);},
    f=>{f.create.parsed.info.source=key(45);},
    f=>{f.wrap.parsed.info.lamports--;},
    f=>{f.instructions.splice(f.instructions.indexOf(f.sync),1);},
    f=>{f.instructions.splice(f.instructions.indexOf(f.sync),0,{...f.wrap,parsed:{type:'transfer',info:{...f.wrap.parsed.info,source:key(45)}}});},
    f=>{f.instructions.splice(f.instructions.indexOf(f.buy),0,{...f.init,parsed:{...f.init.parsed,type:'setAuthority'}});},
    f=>{f.close.parsed.info.destination=key(45);},
    f=>{f.sibling.parsed.info.amount='20000001';},
  ] as ((f:ReturnType<typeof fixture>)=>void)[]){
    const f=fixture('pool');change(f);assert.equal(f.read(),null,String(change));
  }
  const f=fixture('older');f.create.parsed.info.lamports++;assert.equal(f.read(),null);
});

test('native Pump V3 requires the observed empty shareholders and native quote sentinel',()=>{
  for(const offset of [321,325,356]){
    const f=fixture('curve');f.event[offset]=1;f.receipt.data=b58(f.event);assert.equal(f.read(),null);
  }
});
