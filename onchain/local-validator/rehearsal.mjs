import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {AddressLookupTableProgram,Connection,Keypair,PublicKey,SystemProgram,Transaction,TransactionMessage,VersionedTransaction,sendAndConfirmTransaction} from '@solana/web3.js';
import {TOKEN_2022_PROGRAM_ID as token,createInitializeMint2Instruction,createInitializeAccount3Instruction,createInitializeImmutableOwnerInstruction,createMintToCheckedInstruction,getAccount,getAssociatedTokenAddressSync,ACCOUNT_SIZE,MINT_SIZE} from '@solana/spl-token';
import {initIx} from './scripts/operator.mjs';
import {ACTIVITY_SIZE,activityPda,createBuyerAta,parseActivity,parseConfig,pda,resaleInstruction} from '../web/lib/server/abi.ts';
import {staticSaleAddresses,verifiedStaticTable} from '../web/lib/static-lookup.ts';
import {RESALE_HOLD_SECONDS} from '../src/chain-layout.ts';
import {hash} from '../src/core.ts';
const [stage,run,profile='hold']=process.argv.slice(2);
assert(['setup','exercise','recover'].includes(stage)&&run&&['hold','sales-only'].includes(profile)&&process.argv.length<=5,
  'Expected setup|exercise|recover WORKSPACE [hold|sales-only]');
const rpc=new Connection('http://127.0.0.1:24999','confirmed');
const base='http://127.0.0.1:24888';
const pf=new URL('file://'+run+'/proof/'), kf=new URL('file://'+run+'/fixture-keys/');
const save=(name,data)=>writeFile(new URL(name+'.json',pf),JSON.stringify(data,null,2)+'\n');
const load=async file=>JSON.parse(await readFile(file,'utf8'));
const pk=v=>new PublicKey(v), s=v=>v.toBase58();
const fromFile=async n=>Keypair.fromSecretKey(Uint8Array.from(await load(new URL(n+'.json',kf))));
const generate=async n=>{const key=Keypair.generate(); await writeFile(new URL(n+'.json',kf),JSON.stringify([...key.secretKey]),{mode:0o600,flag:'wx'});return key;};
const program=pk((await readFile(new URL('program-address.txt',pf),'utf8')).trim());
const tr=pda(program,'treasury'), va=pda(program,'vault');
const genesis=(await load(new URL('genesis.json',pf))).result;
assert.equal(await rpc.getGenesisHash(),genesis);
assert((await rpc.getAccountInfo(program,'finalized'))?.executable);
const send=(key,ixs,other=[])=>sendAndConfirmTransaction(rpc,new Transaction().add(...ixs),[key,...other],{commitment:'finalized',maxRetries:0});
const bal=key=>rpc.getBalance(key,'finalized');
const exactPrice=25000,resalePrice=profile==='sales-only'?0:21000,flat=100000;
if(stage==='setup'){
  const admin=await fromFile('admin');
  const deposit=(key,amount)=>SystemProgram.transfer({fromPubkey:admin.publicKey,toPubkey:key,lamports:amount});
  const buyer=await generate('buyer'),seller=await generate('seller'),oracle=await generate('attestor');
  const units=[41,43,45], tokens=[Keypair.generate(),Keypair.generate()], sources=units.map(()=>Keypair.generate());
  const initialize=await send(admin,[initIx(program,admin.publicKey,BigInt(exactPrice),BigInt(flat),BigInt(resalePrice),oracle.publicKey)]);
  const config=await rpc.getAccountInfo(pda(program,'config'),'finalized');
  assert(config.owner.equals(program));
  const terms=parseConfig(config.data);
  assert.equal(terms.resale,BigInt(resalePrice));assert.equal(terms.price,BigInt(exactPrice));assert.equal(terms.paused,false);
  const fund=await send(admin,[deposit(tr,25_000_000),deposit(seller.publicKey,35_000_000),deposit(buyer.publicKey,35_000_000)]);
  const mintRent=await rpc.getMinimumBalanceForRentExemption(MINT_SIZE), sourceRent=await rpc.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);
  const authority=admin.publicKey;
  // Preflight can run in the current finalized bank. Its slot hashes contain ancestors only.
  const {parentSlot}=await rpc.getBlock(await rpc.getSlot('finalized'),{commitment:'finalized',transactionDetails:'none'});
  const [create,lookupTable]=AddressLookupTableProgram.createLookupTable({authority,payer:authority,recentSlot:parentSlot});
  const extend=AddressLookupTableProgram.extendLookupTable({lookupTable,authority,payer:authority,addresses:staticSaleAddresses(program)});
  const freeze=AddressLookupTableProgram.freezeLookupTable({lookupTable,authority});
  const tableSignature=await send(admin,[create,extend,freeze]);
  const mintInit=[];
  for(const mint of tokens){
    mintInit.push(await send(admin,[SystemProgram.createAccount({fromPubkey:admin.publicKey,newAccountPubkey:mint.publicKey,lamports:mintRent,space:MINT_SIZE,programId:token}),createInitializeMint2Instruction(mint.publicKey,0,admin.publicKey,null,token)],[mint]));
  }
  const table=await rpc.getAddressLookupTable(lookupTable,{commitment:'finalized'});
  assert(verifiedStaticTable(table.value,program,table.context.slot));
  const mints=[];
  for(const [i,src] of sources.entries()){
    const mint=tokens[i%2];
    // Both new vaults need a 170-byte Token-2022 source refund. The Action
    // uses a smaller raw account for an existing vault with a flat charge.
    const space=i<2?170:ACCOUNT_SIZE;
    const lamports=i<2?await rpc.getMinimumBalanceForRentExemption(space):sourceRent;
    const owner=i<2?[createInitializeImmutableOwnerInstruction(src.publicKey,token)]:[];
    mints.push(await send(admin,[SystemProgram.createAccount({fromPubkey:admin.publicKey,newAccountPubkey:src.publicKey,lamports,space,programId:token}),...owner,createInitializeAccount3Instruction(src.publicKey,mint.publicKey,seller.publicKey,token),createMintToCheckedInstruction(mint.publicKey,src.publicKey,admin.publicKey,units[i],0,[],token)],[src]));
  }
  await save('fixture',{mode:'localnet',profile,resalePriceLamports:String(terms.resale),genesis,program:s(program),mint:s(tokens[0].publicKey),mintAddresses:tokens.map(t=>s(t.publicKey)),lookupTable:s(lookupTable),tableSignature,seller:s(seller.publicKey),buyer:s(buyer.publicKey),attestor:s(oracle.publicKey),sources:sources.map(x=>s(x.publicKey)),units,initialize,fund,mintInit,mints});
  process.exit(0);
}
const f=await load(new URL('fixture.json',pf));
assert.equal(f.genesis,genesis);assert.equal(f.program,s(program));
assert.equal(f.profile,profile);assert.equal(f.resalePriceLamports,String(resalePrice));
const app=async (path,options={})=>{
  const r=await fetch(base+path,{...options,signal:AbortSignal.timeout(60000)});
  const data=r.status===204?null:await r.json();
  assert(r.ok,path+' '+r.status+' '+JSON.stringify(data));
  return {r,data};
};
const post=(path,value)=>app(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value)});
const get=path=>app(path).then(x=>x.data);
const chain='localnet';
const readiness=await get('/api/sell-tx');
assert.equal(readiness.clusters['mainnet-beta'].enabled,false);
assert.equal(readiness.clusters.localnet.programId,s(program));
const vaultRead=()=>get('/api/vault?cluster='+chain);
if(stage==='recover'){
  assert.equal(readiness.clusters.localnet.enabled,false);
  assert.match(readiness.clusters.localnet.reason,/evidence signer/);
  const previous=await load(new URL('settlement-result.json',pf));
  assert.equal(previous.genesis,genesis);assert.equal(previous.program,s(program));
  assert.equal(previous.profile,profile);assert.equal(previous.sales.length,3);assert.equal(previous.packets.length,2);
  const recovered=[];
  for(const [i,sale] of previous.sales.entries()){
    const receipt=await get('/api/receipt?cluster='+chain+'&signature='+sale.signature+'&source='+f.sources[i]);
    assert.equal(receipt.source,f.sources[i]);assert.equal(receipt.amount,String(f.units[i]));
    assert.equal(receipt.wallet,f.seller);assert.equal(receipt.evidenceHash,sale.evidenceHash);
    const evidence=await get('/api/evidence/'+receipt.evidenceHash);
    assert.equal(hash(evidence),receipt.evidenceHash);
    assert.deepEqual(evidence,await load(new URL('evidence-http-'+i+'.json',pf)));
    recovered.push(receipt);
  }
  await verifyReport(previous.packets,recovered);
  assert.deepEqual(await vaultRead(),previous.finalVault);
  await save('restart-result',{localOnly:true,genesis,program:s(program),profile,readiness,
    receipts:recovered,verifiedEvidence:recovered.map(r=>r.evidenceHash),matchedExports:['json','csv','pdf'],inventoryUnchanged:true});
  console.log('PASS '+run+'/proof/restart-result.json');
  process.exit(0);
}
assert.equal(readiness.clusters.localnet.enabled,true);
const seller=await fromFile('seller'),buyer=await fromFile('buyer'),mint=pk(f.mint);
await save('readiness',readiness);
const assets=f.mintAddresses.map((mint,i)=>({mint,source:f.sources[i]}));
const review=await post('/api/sell-tx',{cluster:chain,wallet:f.seller,assets,versioned:true}).then(x=>x.data);
assert.equal(review.cluster,chain);
assert.deepEqual(review.transactions,[]);
assert.equal(review.packet.lookupTable,f.lookupTable);
assert.deepEqual(review.packet.items.map(({mint,source})=>({mint,source})),assets);
assert(review.packet.items.every(x=>x.simulation==='passed'));
const tBefore=(key)=>Promise.all([bal(key),bal(tr)]);
async function submitReviewed(key,b64,lastValid,expectCount){
  const wire=Buffer.from(b64,'base64'), tx=VersionedTransaction.deserialize(wire);
  assert(wire.length<=1232 && tx.signatures.length===1 && tx.signatures[0].every(x=>x===0));
  assert(tx.message.staticAccountKeys[0].equals(key.publicKey));
  assert(tx.message.staticAccountKeys.some(x=>x.equals(program)));
  assert.equal(tx.message.compiledInstructions.length,expectCount);
  if(expectCount===4){
    assert.equal(tx.version,0);
    assert.deepEqual(tx.message.addressTableLookups.map(x=>s(x.accountKey)),[f.lookupTable]);
  }
  let min,last=lastValid;
  if(!last){const recent=await rpc.getLatestBlockhash('confirmed');last=recent.lastValidBlockHeight;min=await rpc.getBlockHeight('confirmed');assert(last>min);}
  assert((await rpc.isBlockhashValid(tx.message.recentBlockhash,{commitment:'confirmed'})).value);
  const sim=await rpc.simulateTransaction(tx,{sigVerify:false,commitment:'confirmed'});
  assert.equal(sim.value.err,null,JSON.stringify(sim.value.logs));
  tx.sign([key]);
  const signature=await rpc.sendRawTransaction(tx.serialize(),{skipPreflight:false,maxRetries:0});
  assert.equal((await rpc.confirmTransaction({signature,blockhash:tx.message.recentBlockhash,lastValidBlockHeight:last},'finalized')).value.err,null);
  const finalized=await rpc.getTransaction(signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
  assert(finalized?.meta && !finalized.meta.err);
  return {signature,finalized,wireLength:wire.length};
}
const sales=[],packets=[];
async function sell(indices,packet){
  const [sellerBefore,treasuryBefore]=await tBefore(seller.publicKey);
  const rents=await Promise.all(indices.map(i=>bal(pk(f.sources[i]))));
  const vaultRent=await rpc.getMinimumBalanceForRentExemption(170,'finalized');
  const activityRent=await rpc.getMinimumBalanceForRentExemption(ACTIVITY_SIZE,'finalized');
  const settled=await submitReviewed(seller,packet.base64,packet.lastValidBlockHeight,2*indices.length);
  const {signature,finalized,wireLength}=settled;
  const networkFee=finalized.meta.fee;
  const url='/api/receipt?cluster='+chain+'&signature='+signature;
  const response=await get(url),receipts=response.receipts??[response];
  assert.equal(receipts.length,indices.length);
  assert.equal(receipts.reduce((sum,r)=>sum+Number(r.networkFeeLamports),0),networkFee);
  if(packet.items)assert.equal(packet.networkFeeLamports,String(networkFee));
  let sellerGross=0,treasuryChange=0;
  for(const [offset,i] of indices.entries()){
    const receipt=receipts[offset],source=f.sources[i],assetMint=pk(f.mintAddresses[i%2]);
    assert.deepEqual(await get(url+'&source='+source),receipt);
    assert.equal(receipt.signature,signature);assert.equal(receipt.cluster,chain);assert.equal(receipt.source,source);
    assert.equal(receipt.wallet,f.seller);assert.equal(receipt.mint,s(assetMint));
    const charge=i<2?vaultRent:flat,activityFunding=i<2?activityRent:0;
    assert.equal(receipt.amount,String(f.units[i]));assert.equal(receipt.feeLamports,String(charge));assert.equal(receipt.priceLamports,String(exactPrice));
    assert.equal(receipt.rentRefundLamports,String(rents[offset]));
    if(packet.items){
      assert.equal(receipt.evidenceHash,packet.items[offset].evidenceHash);
      assert.equal(receipt.networkFeeLamports,packet.items[offset].summary.networkFeeLamports);
      assert.equal(receipt.transactionNetworkFeeLamports,String(networkFee));
    }
    const evidence=await get('/api/evidence/'+receipt.evidenceHash);
    assert.equal(hash(evidence),receipt.evidenceHash);assert.equal(evidence.mode,'localnet-fixture');
    assert.equal(evidence.marketChecked,false);assert.equal(evidence.purchaseChecked,false);
    assert.equal(evidence.source,source);
    await save('evidence-http-'+i,evidence);
    const gross=rents[offset]+exactPrice-charge;
    assert.equal(receipt.netBeforeNetworkFeeLamports,String(gross));assert(gross>=exactPrice);
    sellerGross+=gross;
    treasuryChange+=charge-exactPrice-(i<2?vaultRent:0)-activityFunding;
    assert.equal(await rpc.getAccountInfo(pk(source),'finalized'),null);
    const vault=getAssociatedTokenAddressSync(assetMint,va,true,token);
    assert.equal(await bal(vault),vaultRent);
    const balance=Number((await getAccount(rpc,vault,'finalized',token)).amount);
    assert.equal(balance,i===2?f.units[0]+f.units[2]:f.units[i]);
    const activity=await rpc.getAccountInfo(activityPda(program,assetMint),'finalized');
    assert(activity.owner.equals(program));assert.equal(activity.lamports,activityRent);
    assert.equal(parseActivity(activity.data).salesCount,i===2?2n:1n);
    const row={...receipt,activityFunding,vaultBalance:balance,sourceClosed:true};
    await save('sale-'+i,row);sales.push(row);
  }
  const [sellerAfter,treasuryAfter]=await tBefore(seller.publicKey);
  assert.equal(sellerAfter-sellerBefore,sellerGross-networkFee);
  assert.equal(treasuryAfter-treasuryBefore,treasuryChange);
  packets.push({signature,wireLength,networkFee,sellerDelta:sellerAfter-sellerBefore,treasuryDelta:treasuryAfter-treasuryBefore,
    ...(packet.items?{frozenLookupTable:f.lookupTable}:{})});
  await save('transaction-'+indices[0],finalized);
}
await sell([0,1],review.packet);
const actionPath='/api/actions/sell?cluster='+chain+'&mint='+f.mint+'&source='+f.sources[2];
const registry=await get('/actions.json');
assert.deepEqual(registry.rules,[{pathPattern:'/api/actions/sell',apiPath:'/api/actions/sell'}]);
const options=await app(actionPath,{method:'OPTIONS',headers:{origin:'https://synthetic-client.invalid','access-control-request-method':'POST'}});
assert.equal(options.r.status,204);assert.equal(options.r.headers.get('access-control-allow-origin'),'*');
assert.equal(options.r.headers.get('x-blockchain-ids'),'solana:'+genesis.slice(0,32));
const metadata=await get(actionPath);
assert.equal(metadata.disabled,false);assert.match(metadata.title,/Localnet/);
const action=await post(actionPath,{account:f.seller}).then(x=>x.data);
assert.equal(action.type,'transaction');assert.match(action.message,/Localnet/);
await save('action-http',{registry,options:{status:options.r.status,cors:options.r.headers.get('access-control-allow-origin'),blockchain:options.r.headers.get('x-blockchain-ids')},metadata,action:{type:action.type,message:action.message}});
await sell([2],{base64:action.transaction});
assert.equal(new Set(sales.map(r=>r.saleId)).size,3);
await verifyReport(packets,sales);
async function verifyReport(packets,sales){
  const reportPath='/api/report?cluster='+chain+packets.map(p=>'&signature='+p.signature).join('')+'&format=';
  const report=await get(reportPath+'json');
  assert.equal(report.cluster,chain);assert.equal(report.records.length,3);
  for(const [i,record] of report.records.entries()){
    const original=sales[i];
    assert.equal(record.receipt.source,original.source);
    assert.equal(record.receipt.amount,original.amount);
    assert.equal(record.receipt.priceLamports,original.priceLamports);
    assert.equal(record.receipt.netBeforeNetworkFeeLamports,original.netBeforeNetworkFeeLamports);
    assert.equal(record.receipt.signature,original.signature);
    assert.equal(record.receipt.evidenceHash,original.evidenceHash);
    assert.equal(record.receipt.feeLamports,original.feeLamports);
    assert.equal(record.receipt.rentRefundLamports,original.rentRefundLamports);
    assert.equal(record.receipt.networkFeeLamports,original.networkFeeLamports);
    if(stage==='recover')assert.deepEqual(record.receipt,original);
    assert.equal(record.evidenceStatus,'hash and scope verified');
    assert.equal(hash(record.evidence),original.evidenceHash);
    assert.equal(record.marketContext,null);assert.deepEqual(record.prices,{sale:null,fx:[]});
    assert.match(record.notes[0],/TEST SETTLEMENT ONLY.*no reported fiat value/);
    assert.match(record.chainExplorerUrl,/^\/api\/receipt\?cluster=localnet&signature=/);
    for(const row of record.rows)for(const field of ['grossProceedsMicros','serviceFeeMicros','networkFeeMicros','rentRefundMicros','costMicros','gainLossBeforeFeesMicros']) assert.equal(row[field],null);
  }
  if(stage==='recover')assert.deepEqual(report,await load(new URL('report.json',pf)));
  else await save('report',report);
  for(const [format,contentType] of [['csv','text/csv'],['pdf','application/pdf']]){
    const res=await fetch(base+reportPath+format,{signal:AbortSignal.timeout(60000)});
    assert.equal(res.status,200);
    assert.match(res.headers.get('content-disposition'),new RegExp('localnet-test-receipts[.]'+format));
    assert(res.headers.get('content-type').startsWith(contentType));
    const body=Buffer.from(await res.arrayBuffer());
    if(format==='csv'){
      for(const text of ['LOCALNET TEST','(test lamports)',...sales.flatMap(q=>[q.signature,q.evidenceHash])])assert(body.includes(text),text);
      assert(!body.includes('USD'));
    }else{
      assert(body.subarray(0,5).equals(Buffer.from('%PDF-')));
      assert(body.includes('LOCALNET / TEST SETTLEMENT ONLY'));
      assert(!body.includes('MAINNET / SALE RECORD'));
    }
    const file=new URL('report.'+format,pf);
    if(stage==='recover')assert(body.equals(await readFile(file)),format+' changed after restart');
    else await writeFile(file,body);
  }
}
const finalVault=await vaultRead();
assert.equal(finalVault.mode,chain);assert.equal(finalVault.totalSales,'3');assert.equal(finalVault.vault.length,2);
assert.equal(finalVault.resalePriceLamports,String(resalePrice));assert.equal(finalVault.paused,false);
assert.equal(RESALE_HOLD_SECONDS,30*24*60*60);
for(const [i,address] of f.mintAddresses.entries()){
  const entry=finalVault.vault.find(x=>x.mint===address);
  assert.equal(entry.amount,String(i===0?f.units[0]+f.units[2]:f.units[1]));
  const activity=await rpc.getAccountInfo(activityPda(program,pk(address)),'finalized');
  assert.equal(Date.parse(entry.resaleAvailableAt),1000*(Number(parseActivity(activity.data).lastSaleAt)+RESALE_HOLD_SECONDS));
}
const refusal=await fetch(base+'/api/vault',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({cluster:chain,wallet:f.buyer,mint:f.mint}),signal:AbortSignal.timeout(60000)});
const denied=await refusal.json();
assert.equal(refusal.status,409);assert.match(denied.error,profile==='sales-only'?/Vault resale is closed/:/30-day holding period/);assert(!denied.base64);
// Exercise the program independently of the HTTP refusal, on the private validator.
const [buyerBefore,treasuryBefore]=await tBefore(buyer.publicKey);
const latest=await rpc.getLatestBlockhash('confirmed');
const buyerAta=getAssociatedTokenAddressSync(mint,buyer.publicKey,false,token);
const instructions=[createBuyerAta(buyer.publicKey,mint,token),resaleInstruction({program,buyer:buyer.publicKey,mint,token,
  amount:BigInt(f.units[0]+f.units[2]),price:BigInt(resalePrice)})];
const attempt=new VersionedTransaction(new TransactionMessage({payerKey:buyer.publicKey,recentBlockhash:latest.blockhash,instructions}).compileToV0Message());
attempt.sign([buyer]);
const signature=await rpc.sendRawTransaction(attempt.serialize(),{skipPreflight:true,maxRetries:0});
const idl=await load(new URL('./idl/last_bid.json',import.meta.url));
const programError=profile==='sales-only'?'ResaleDisabled':'VaultHoldingPeriod';
const code=idl.errors.find(e=>e.name===programError).code;
// The websocket confirmation may reject as soon as the failed instruction is
// seen. Read the finalized transaction before asserting its error and fees.
let rejected=null;
for(let i=0;i<80;i++){
  rejected=await rpc.getTransaction(signature,{commitment:'finalized',maxSupportedTransactionVersion:0});
  if(rejected)break;
  await delay(500);
}
assert(rejected?.meta,'Rejected resale did not appear at finalized commitment');
assert.deepEqual(rejected.meta.err,{InstructionError:[1,{Custom:code}]});
assert(rejected.meta.logMessages.some(x=>x.includes(programError)));
assert(rejected.meta.fee>0);
assert.deepEqual(rejected.meta.postBalances,rejected.meta.preBalances.map((n,i)=>i===0?n-rejected.meta.fee:n));
assert.deepEqual(rejected.meta.postTokenBalances,rejected.meta.preTokenBalances);
assert.equal(await rpc.getAccountInfo(buyerAta,'finalized'),null);
assert.equal(await bal(tr),treasuryBefore);
assert.equal(buyerBefore-await bal(buyer.publicKey),rejected.meta.fee);
assert.deepEqual(await vaultRead(),finalVault);
await save('resale-refused',rejected);
const hold={seconds:RESALE_HOLD_SECONDS,httpStatus:refusal.status,reason:denied.error,signature,programError,error:rejected.meta.err,
  networkFee:rejected.meta.fee,buyerAtaRolledBack:true,inventoryUnchanged:true};
await save('settlement-result',{localOnly:true,genesis,program:s(program),profile,packets,sales,hold,finalVault});
console.log('PASS '+run+'/proof/settlement-result.json');
