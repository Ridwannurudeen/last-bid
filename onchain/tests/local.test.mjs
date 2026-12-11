import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LiteSVM } from 'litesvm';
import { getBase58Decoder, getTransactionDecoder } from '@solana/kit';
import { instructions as webInstructions, parseConfig as webConfig, createBuyerAta as webBuyerAta, resaleInstruction as webResale } from '../../web/lib/server/abi.ts';
import { eventFrom as webEvent } from '../../web/lib/server/devnet.ts';
import { createRecord, reportCsv } from '../../src/report.ts';
import { hash } from '../../src/core.ts';
import { Keypair, PublicKey, Transaction, TransactionInstruction, Ed25519Program,
  SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, TransactionMessage, VersionedTransaction, AddressLookupTableAccount, AddressLookupTableProgram } from '@solana/web3.js';
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID,
  MINT_SIZE, ACCOUNT_SIZE, TYPE_SIZE, LENGTH_SIZE, ExtensionType, getMintLen, getExtensionTypes, getAssociatedTokenAddressSync,
  createAssociatedTokenAccountInstruction, createInitializeMint2Instruction, createMintToInstruction,
  createFreezeAccountInstruction, createInitializeTransferFeeConfigInstruction, createInitializeTransferHookInstruction,
  createInitializeMetadataPointerInstruction, createInitializeMintCloseAuthorityInstruction,
  createInitializeAccount3Instruction } from '@solana/spl-token';
import { createInitializeInstruction as initializeTokenMetadata, pack as packTokenMetadata } from '@solana/spl-token-metadata';

const ID = new PublicKey(process.env.LAST_BID_TEST_PROGRAM??'Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt');
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const pd = PublicKey.findProgramAddressSync([ID.toBuffer()], LOADER)[0];
const pda = name => PublicKey.findProgramAddressSync([Buffer.from(name)], ID)[0];
const activity=mint=>PublicKey.findProgramAddressSync([Buffer.from('activity'),mint.toBuffer()],ID)[0];
const [cfg, treasury, va, ea] = ['config','treasury','vault','__event_authority'].map(pda);
const { programId: sys } = SystemProgram;
const as = pubkey => pubkey.toBase58();
const discriminator = tag => createHash('sha256').update(tag).digest().subarray(0,8);
const num = (n, signed=false) => {
  const b = Buffer.alloc(8);
  (signed ? b.writeBigInt64LE : b.writeBigUInt64LE).call(b, BigInt(n));
  return b;
};
const acct = (pubkey, isWritable=false, isSigner=false) => ({pubkey,isWritable,isSigner});
const ix = (name, keys, ...fields) => new TransactionInstruction({programId:ID,keys,
  data:Buffer.concat([discriminator('global:'+name), ...fields])});
const ELF = readFileSync(process.env.LAST_BID_TEST_ELF??new URL('../target/deploy/last_bid.so', import.meta.url));
const decoder = getTransactionDecoder();
const PRICE=1000n, FLAT=100000n, RESALE=2100n, AMOUNT=42n;
const HOLD=30n*24n*60n*60n;
function advanceClock(v,seconds){const c=v.chain.getClock();c.unixTimestamp+=seconds;v.chain.setClock(c);}
const HASH = Buffer.alloc(32, 99);
const tokenBalance = (v, k) => Buffer.from(v.chain.getAccount(as(k)).data).readBigUInt64LE(64);
const balance = (v, k) => v.chain.getBalance(as(k)) ?? 0n;
const state = v => Buffer.from(v.chain.getAccount(as(cfg)).data).readBigUInt64LE(97);
const terms = v => Buffer.from(v.chain.getAccount(as(cfg)).data).readBigUInt64LE(113);
const total = v => Buffer.from(v.chain.getAccount(as(cfg)).data).readBigUInt64LE(105);
const vaultAddress = (mint,tokenProgram) => getAssociatedTokenAddressSync(mint, va, true, tokenProgram);
function fight(v, payer, ixs, extra=[], expected) {
  v.chain.expireBlockhash();
  const tx = new Transaction({ feePayer:payer.publicKey, recentBlockhash:v.chain.latestBlockhash() }).add(...ixs);
  tx.sign(payer, ...extra);
  const bytes = tx.serialize();
  const r = v.chain.sendTransaction(decoder.decode(bytes));
  if (expected) {
    assert.equal(typeof r.err, 'function', 'transaction unexpectedly succeeded');
    if (expected !== true) assert.match(r.meta().logs().join('\n'), expected, String(r.err()));
  } else {
    assert.equal(typeof r.err, 'undefined', typeof r.err === 'function' ? r.meta().logs().join('\n') + '\n' + String(r.err()) : '');
  }
  return {r, size:bytes.length};
}
function env({init=true}={}) {
  const chain=new LiteSVM();
  const admin=Keypair.generate(), oracle=Keypair.generate();
  chain.addProgramWithLoader(as(ID), ELF, as(LOADER));
  const programData = chain.getAccount(as(pd));
  assert(programData.exists !== false && programData.data, 'upgradeable program data missing');
  const bytes = Buffer.from(programData.data);
  assert.equal(bytes.readUInt32LE(0),3);
  bytes[12]=1; admin.publicKey.toBuffer().copy(bytes,13);
  chain.setAccount({...programData, data:bytes});
  const v={chain,admin,oracle};
  chain.airdrop(as(admin.publicKey), 100_000_000_000n);
  chain.airdrop(as(treasury),10_000_000_000n);
  if(init) initProgram(v,admin);
  return v;
}
function initProgram(v, signer, expected, resale=RESALE) {
  fight(v, signer, [ix('initialize',[acct(cfg,true),acct(signer.publicKey,true,true),acct(ID),acct(pd),acct(sys)],
    num(PRICE),num(FLAT),num(resale),v.oracle.publicKey.toBuffer())],[],expected);
}
function newMint(v,{tokenProgram=TOKEN_PROGRAM_ID, extension}={}) {
  const mint = Keypair.generate();
  const ext = extension===undefined ? [] : Array.isArray(extension)?extension:[extension];
  const space = ext.length ? getMintLen(ext) : MINT_SIZE;
  const isMetadata=ext.includes(ExtensionType.MetadataPointer);
  const fields={name:'Local metadata-only fixture',symbol:'LBF',uri:'https://example.invalid/local-metadata.json'};
  const rentSpace=isMetadata?space+TYPE_SIZE+LENGTH_SIZE+packTokenMetadata({
    ...fields,updateAuthority:v.admin.publicKey,mint:mint.publicKey,additionalMetadata:[],
  }).length:space;
  const prep = ext.flatMap(kind=>kind===ExtensionType.TransferFeeConfig
    ? [createInitializeTransferFeeConfigInstruction(mint.publicKey,v.admin.publicKey,v.admin.publicKey,100,10000n,tokenProgram)]
    : kind===ExtensionType.TransferHook
    ? [createInitializeTransferHookInstruction(mint.publicKey,v.admin.publicKey,sys,tokenProgram)]
    : kind===ExtensionType.MetadataPointer
    ? [createInitializeMetadataPointerInstruction(mint.publicKey,v.admin.publicKey,mint.publicKey,tokenProgram)]
    : kind===ExtensionType.MintCloseAuthority
    ? [createInitializeMintCloseAuthorityInstruction(mint.publicKey,v.admin.publicKey,tokenProgram)]
    : []);
  const writeMetadata=isMetadata?[initializeTokenMetadata({programId:tokenProgram,metadata:mint.publicKey,updateAuthority:v.admin.publicKey,
    mint:mint.publicKey,mintAuthority:v.admin.publicKey,...fields})]:[];
  fight(v,v.admin,[SystemProgram.createAccount({fromPubkey:v.admin.publicKey,newAccountPubkey:mint.publicKey,
    space,lamports:Number(v.chain.minimumBalanceForRentExemption(BigInt(rentSpace))),programId:tokenProgram}),
    ...prep,createInitializeMint2Instruction(mint.publicKey,0,v.admin.publicKey,v.admin.publicKey,tokenProgram),...writeMetadata], [mint]);
  return {mint:mint.publicKey,tokenProgram};
}
function ownerToken(v, m, {seller=Keypair.generate(), amount=AMOUNT, customAccount=false, mintTo=true}={}) {
  v.chain.airdrop(as(seller.publicKey),5_000_000_000n);
  const sourceKey=customAccount?Keypair.generate():null;
  const source=sourceKey?.publicKey??getAssociatedTokenAddressSync(m.mint,seller.publicKey,false,m.tokenProgram);
  const setup=customAccount ? [
    SystemProgram.createAccount({fromPubkey:v.admin.publicKey,newAccountPubkey:source,space:ACCOUNT_SIZE,
      lamports:Number(v.chain.minimumBalanceForRentExemption(BigInt(ACCOUNT_SIZE))),programId:m.tokenProgram}),
    createInitializeAccount3Instruction(source,m.mint,seller.publicKey,m.tokenProgram),
  ] : [createAssociatedTokenAccountInstruction(v.admin.publicKey,source,seller.publicKey,m.mint,m.tokenProgram)];
  if (amount && mintTo) setup.push(createMintToInstruction(m.mint,source,v.admin.publicKey,amount,[],m.tokenProgram));
  fight(v,v.admin,setup,sourceKey?[sourceKey]:[]);
  return {seller,source,...m};
}
function sale(v, t, overrides={}, signedOverrides={}, oracle=v.oracle) {
  const values={amount:AMOUNT, hash:HASH, expiry:v.chain.getClock().unixTimestamp+540n,
    price:PRICE, maxFee:5_000_000n, version:terms(v), ...t, ...overrides};
  const {amount,hash,expiry,price,maxFee,version,mint,source,tokenProgram,seller}=values;
  const s={...values,...signedOverrides};
  const msg=Buffer.concat([Buffer.from('LAST_BID_SALE_V3'),ID.toBuffer(),s.seller.publicKey.toBuffer(),
    s.source.toBuffer(),s.mint.toBuffer(),num(s.amount),s.hash,num(s.expiry,true),num(s.price),num(s.maxFee),num(s.version)]);
  const ed=Ed25519Program.createInstructionWithPrivateKey({privateKey:oracle.secretKey,message:createHash('sha256').update(msg).digest()});
  const sell=ix('sell',[acct(cfg,true),acct(treasury,true),acct(va),acct(seller.publicKey,true,true),
    acct(source,true),acct(mint),acct(vaultAddress(mint,tokenProgram),true),acct(tokenProgram),
    acct(ASSOCIATED_TOKEN_PROGRAM_ID),acct(sys),acct(SYSVAR_INSTRUCTIONS_PUBKEY),acct(activity(mint),true),acct(ea),acct(ID)],
    num(amount),hash,num(expiry,true),num(price),num(maxFee),num(version));
  return [ed,sell];
}
function event(meta) {
  const eventDiscriminator=discriminator('event:SaleEvent');
  const ixData=meta.innerInstructions().flat().map(i=>Buffer.from(i.instruction().data()))
    .find(d=>d.subarray(8,16).equals(eventDiscriminator));
  assert(ixData, 'CPI sale receipt not found');
  const b=ixData.subarray(16);
  assert.equal(b.length,200);
  return {
    seller:new PublicKey(b.subarray(0,32)),mint:new PublicKey(b.subarray(32,64)),source:new PublicKey(b.subarray(64,96)),
    amount:b.readBigUInt64LE(96),price:b.readBigUInt64LE(104),fee:b.readBigUInt64LE(112),
    refund:b.readBigUInt64LE(120),net:b.readBigUInt64LE(128),vaultRent:b.readBigUInt64LE(136),
    hash:b.subarray(144,176), slot:b.readBigUInt64LE(176), unixTs:b.readBigInt64LE(184), saleIndex:b.readBigUInt64LE(192),
  };
}
// Control packet has the two fee-bearing signatures of a sale: one payer, one
// Ed25519 precompile. It has no settlement instruction or balance-moving CPI.
function measureSaleNetworkFee(v,t) {
  const payer=t.seller.publicKey, before=balance(v,payer);
  fight(v,t.seller,[sale(v,t)[0]]);
  const actual=before-balance(v,payer);
  assert(actual>0n,'the local runtime must charge an independently observed fee');
  return actual;
}
function go(v,t,vaultFee) {
  const networkFee=measureSaleNetworkFee(v,t);
  const tb=balance(v,treasury), sb=balance(v,t.seller.publicKey), sourceRent=balance(v,t.source), saleIndex=state(v), count=total(v);
  const activityBefore=balance(v,activity(t.mint));
  const {r,size}=fight(v,t.seller,sale(v,t));
  const result=event(r);
  const vault=vaultAddress(t.mint,t.tokenProgram);
  const expectedFee=vaultFee==='rent'?balance(v,vault):vaultFee;
  assert.equal(balance(v,t.source),0n);
  assert.equal(result.fee,expectedFee);
  assert.equal(result.refund,sourceRent);
  assert.equal(result.net,sourceRent+PRICE-expectedFee);
  assert.equal(result.vaultRent,vaultFee==='rent'?expectedFee:0n);
  const sellerBeforeNetwork=balance(v,t.seller.publicKey)-sb+networkFee;
  assert.equal(sellerBeforeNetwork,result.net,'event agrees with seller balance change after adding back measured network cost');
  assert(sellerBeforeNetwork>=PRICE,'settlement alone cannot leave the seller with less than the posted price');
  const activityLocked=balance(v,activity(t.mint))-activityBefore;
  const treasuryDelta=balance(v,treasury)-tb+activityLocked;
  assert.equal(activityLocked,v.chain.minimumBalanceForRentExemption(24n)>activityBefore
    ?v.chain.minimumBalanceForRentExemption(24n)-activityBefore:0n,'only the first activity rent top-up is locked by treasury');
  assert.equal(treasuryDelta,-PRICE+(vaultFee==='rent'?0n:expectedFee));
  assert(treasuryDelta>=-PRICE,'settlement excluding the separate activity rent reserve cannot reduce treasury by more than the posted price');
  assert.equal(result.saleIndex,saleIndex);
  assert.equal(result.amount,AMOUNT);
  assert.equal(result.price,PRICE);
  assert.equal(result.unixTs,v.chain.getClock().unixTimestamp);
  assert.equal(result.slot,v.chain.getClock().slot);
  assert.deepEqual(result.hash,HASH);
  assert.equal(as(result.seller),as(t.seller.publicKey));
  assert.equal(as(result.source),as(t.source));
  assert.equal(as(result.mint),as(t.mint));
  assert.equal(state(v),saleIndex+1n);
  assert.equal(total(v),count+1n);
  assert(size<=1232);
  return {vault,size,cu:r.computeUnitsConsumed(),event:result,networkFee,treasuryDelta};
}
test('real upgrade-authority check gates initialization',()=>{
  const v=env({init:false}), impostor=Keypair.generate();
  v.chain.airdrop(as(impostor.publicKey),5_000_000_000n);
  initProgram(v,impostor,/WrongUpgradeAuthority/);
  initProgram(v,v.admin);
  assert.equal(state(v),0n);
  assert.equal(total(v),0n);
});
test('SPL transfer, exact fresh vault rent, second seller fee, CPI receipts, resale, reclaim',()=>{
  const v=env(), m=newMint(v), first=ownerToken(v,m), second=ownerToken(v,m);
  const r=go(v,first,'rent');
  assert.equal(r.event.fee,v.chain.minimumBalanceForRentExemption(BigInt(ACCOUNT_SIZE)));
  assert.notEqual(r.event.fee,FLAT,'fresh vault did not charge the flat fee');
  assert.equal(tokenBalance(v,r.vault),AMOUNT);
  const later=go(v,second,FLAT);
  assert.equal(later.event.vaultRent,0n);
  assert.equal(later.event.fee,FLAT);
  assert.equal(later.treasuryDelta,FLAT-PRICE);
  assert.equal(tokenBalance(v,r.vault),2n*AMOUNT);
  const buyer=ownerToken(v,m,{amount:0n});
  const t0=balance(v,treasury), vaultBefore=balance(v,r.vault);
  const close=ix('close_empty_vault',[acct(cfg),acct(v.admin.publicKey,false,true),acct(treasury,true),
    acct(va),acct(m.mint),acct(r.vault,true),acct(m.tokenProgram)]);
  fight(v,v.admin,[close],[],/VaultHasTokens/);
  const resale=(price,amount=2n*AMOUNT)=>ix('resale',[acct(cfg),acct(treasury,true),acct(va),acct(buyer.seller.publicKey,true,true),
    acct(m.mint),acct(r.vault,true),acct(buyer.source,true),acct(m.tokenProgram),acct(sys),acct(activity(m.mint))],num(price),num(amount));
  fight(v,buyer.seller,[resale(RESALE,AMOUNT)],[],/ResaleAmountChanged/);
  fight(v,buyer.seller,[resale(RESALE+1n)],[],/TermsChanged/);
  advanceClock(v,HOLD);
  fight(v,buyer.seller,[resale(RESALE)]);
  assert.equal(tokenBalance(v,buyer.source),2n*AMOUNT);
  assert.equal(tokenBalance(v,r.vault),0n);
  assert.equal(balance(v,treasury),t0+RESALE);
  fight(v,v.admin,[close]);
  assert.equal(balance(v,r.vault),0n);
  assert.equal(balance(v,treasury),t0+RESALE+vaultBefore);
  const history=Buffer.from(v.chain.getAccount(as(activity(m.mint))).data);
  assert.equal(history.readBigUInt64LE(16),2n,'closing the empty token ATA preserves vault lifetime history');
  assert.equal(total(v),2n);
  console.log('SPL fresh vault single-sale wire bytes:',r.size,'compute units:',String(r.cu));
  for(const [path,x] of [['new',r],['existing',later]])
    console.log(`SPL ${path} vault (lamports): refund=${x.event.refund}, charge=${x.event.fee}, seller-before-network=${x.event.net}, treasury-delta=${x.treasuryDelta}, measured-network-fee=${x.networkFee}`);
});
test('different sellers reviewed against one config settle in either order',()=>{
  for(const order of [[0,1],[1,0]]){
    const v=env(), m=newMint(v), wallets=[ownerToken(v,m),ownerToken(v,m)];
    const offers=wallets.map(w=>sale(v,w));
    for(const [id,index] of order.entries()){
      const {r}=fight(v,wallets[index].seller,offers[index]);
      assert.equal(event(r).saleIndex,BigInt(id));
      assert.equal(balance(v,wallets[index].source),0n);
    }
    assert.equal(total(v),2n);
    assert.equal(tokenBalance(v,vaultAddress(m.mint,m.tokenProgram)),2n*AMOUNT);
  }
});
test('Token-2022 with no mint extensions and immutable-owner ATA sells',()=>{
  const v=env(), m=newMint(v,{tokenProgram:TOKEN_2022_PROGRAM_ID}), t=ownerToken(v,m);
  const r=go(v,t,'rent');
  assert.equal(tokenBalance(v,r.vault),AMOUNT);
  assert.equal(v.chain.getAccount(as(r.vault)).data.length,170);
});
test('Token-2022 mint with official MetadataPointer and TokenMetadata initialization sells into a standard ATA',()=>{
  const v=env(), m=newMint(v,{tokenProgram:TOKEN_2022_PROGRAM_ID,extension:ExtensionType.MetadataPointer}), t=ownerToken(v,m);
  const mintBytes=Buffer.from(v.chain.getAccount(as(m.mint)).data);
  assert.deepEqual(getExtensionTypes(mintBytes.subarray(166)),[ExtensionType.MetadataPointer,ExtensionType.TokenMetadata]);
  const r=go(v,t,'rent');
  assert.equal(tokenBalance(v,r.vault),AMOUNT);
  assert.equal(v.chain.getAccount(as(r.vault)).data.length,170);
  assert.equal(r.event.vaultRent,v.chain.minimumBalanceForRentExemption(170n));
});
test('Token-2022 refuses a valid but unlisted mint extension and an unrecognized TLV tag',()=>{
  const v=env();
  const m=newMint(v,{tokenProgram:TOKEN_2022_PROGRAM_ID,extension:ExtensionType.MintCloseAuthority});
  const t=ownerToken(v,m), mintAccount=v.chain.getAccount(as(m.mint)), mintBytes=Buffer.from(mintAccount.data);
  assert.deepEqual(getExtensionTypes(mintBytes.subarray(166)),[ExtensionType.MintCloseAuthority]);
  const before=balance(v,treasury);
  fight(v,t.seller,sale(v,t),[],/UnsupportedToken/);
  mintBytes.writeUInt16LE(0xfffe,166); // deliberately malformed, emulator-only fixture
  v.chain.setAccount({...mintAccount,data:mintBytes});
  fight(v,t.seller,sale(v,t),[],/UnsupportedToken/);
  assert.equal(tokenBalance(v,t.source),AMOUNT);
  assert.equal(balance(v,vaultAddress(t.mint,t.tokenProgram)),0n);
  assert.equal(balance(v,treasury),before);
  assert.equal(state(v),0n);
  assert.equal(total(v),0n);
});
test('Token-2022 metadata cannot make a transfer-fee mint eligible',()=>{
  const v=env(), m=newMint(v,{tokenProgram:TOKEN_2022_PROGRAM_ID,
    extension:[ExtensionType.MetadataPointer,ExtensionType.TransferFeeConfig]}), t=ownerToken(v,m);
  const bytes=Buffer.from(v.chain.getAccount(as(m.mint)).data);
  assert.deepEqual(new Set(getExtensionTypes(bytes.subarray(166))),
    new Set([ExtensionType.MetadataPointer,ExtensionType.TokenMetadata,ExtensionType.TransferFeeConfig]));
  fight(v,t.seller,sale(v,t),[],/UnsupportedToken/);
  assert.equal(tokenBalance(v,t.source),AMOUNT);
  assert.equal(balance(v,vaultAddress(t.mint,t.tokenProgram)),0n);
  assert.equal(total(v),0n);
});
test('every context binding rejects forged, absent, malformed, non-adjacent or expired evidence without moving assets',()=>{
  const v=env(), m=newMint(v), t=ownerToken(v,m), t2=ownerToken(v,m);
  const alternate=ownerToken(v,m,{seller:t.seller,customAccount:true});
  const otherMint=newMint(v).mint;
  const t0=balance(v,treasury);
  const bad=[
    [sale(v,t).slice(1),/MissingEvidence/],
    [sale(v,t,{}, {},Keypair.generate()),/EvidenceSigner/],
    [sale(v,t,{}, {seller:t2.seller}),/EvidenceMessage/],
    [sale(v,t,{}, {source:alternate.source}),/EvidenceMessage/],
    [sale(v,t,{}, {mint:otherMint}),/EvidenceMessage/],
    [sale(v,t,{}, {amount:AMOUNT+1n}),/EvidenceMessage/],
    [sale(v,t,{}, {maxFee:1n}),/EvidenceMessage/],
    [sale(v,t,{}, {price:PRICE+1n}),/EvidenceMessage/],
    [sale(v,t,{}, {version:1n}),/EvidenceMessage/],
    [sale(v,t,{}, {hash:Buffer.alloc(32,1)}),/EvidenceMessage/],
    [sale(v,t,{expiry:v.chain.getClock().unixTimestamp-1n}),/EvidenceExpired/],
    [sale(v,t,{expiry:v.chain.getClock().unixTimestamp+601n}),/EvidenceTtl/],
    [sale(v,t,{amount:AMOUNT-1n}),/FullBalance/],
    [sale(v,t,{price:PRICE+1n}),/TermsChanged/],
    [sale(v,t,{maxFee:1n}),/OverMaxFee/],
    [sale(v,t,{hash:Buffer.alloc(32)}),/EmptyEvidence/],
  ];
  const [signature,sell]=sale(v,t);
  bad.push([[signature,SystemProgram.transfer({fromPubkey:t.seller.publicKey,toPubkey:treasury,lamports:1}),sell],/MissingEvidence/]);
  const invalidSignature=sale(v,t);
  invalidSignature[0].data[48]^=1;
  bad.push([invalidSignature,true]);
  for(const [packet,expected] of bad){
    fight(v,t.seller,packet,[],expected);
    assert.equal(tokenBalance(v,t.source),AMOUNT);
    assert.equal(balance(v,vaultAddress(m.mint,m.tokenProgram)),0n);
    assert.equal(balance(v,treasury),t0,'treasury and vault creations roll back');
    assert.equal(state(v),0n);
  assert.equal(total(v),0n);
  }
  go(v,t,'rent');
});
test('recreation and refill cannot replay a consumed signed envelope',()=>{
  const v=env(), m=newMint(v), t=ownerToken(v,m), original=sale(v,t);
  go(v,t,'rent');
  const refilled=ownerToken(v,m,{seller:t.seller});
  assert.equal(as(refilled.source),as(t.source));
  fight(v,t.seller,original,[],/EvidenceConsumed/);
  assert.equal(tokenBalance(v,t.source),AMOUNT);
  const next=sale(v,refilled,{expiry:v.chain.getClock().unixTimestamp+541n});
  fight(v,t.seller,next);
  assert.equal(total(v),2n);
});
test('a full approval window refuses settlement through expiry and admits it afterward',()=>{
  const v=env(),m=newMint(v),vault=vaultAddress(m.mint,m.tokenProgram);
  const expiry=v.chain.getClock().unixTimestamp+180n;
  for(let i=0;i<64;i++){
    const t=ownerToken(v,m);
    fight(v,t.seller,sale(v,t,{expiry}));
    assert.equal(balance(v,t.source),0n);
  }
  const pending=ownerToken(v,m);
  const approved=sale(v,pending,{expiry:expiry+180n});
  const treasuryBefore=balance(v,treasury);
  advanceClock(v,180n);
  fight(v,pending.seller,approved,[],/ReplayWindowFull/);
  assert.equal(tokenBalance(v,pending.source),AMOUNT);
  assert.equal(tokenBalance(v,vault),64n*AMOUNT);
  assert.equal(balance(v,treasury),treasuryBefore);
  assert.equal(state(v),64n);
  assert.equal(total(v),64n);
  advanceClock(v,1n);
  fight(v,pending.seller,approved);
  assert.equal(balance(v,pending.source),0n);
  assert.equal(tokenBalance(v,vault),65n*AMOUNT);
  assert.equal(total(v),65n);
});
test('only the admin can resume the exact paused version and an intervening pause revokes a pending release',()=>{
  const v=env(), outsider=Keypair.generate();
  v.chain.airdrop(as(outsider.publicKey),10_000_000n);
  const keys=signer=>[acct(cfg,true),acct(signer.publicKey,false,true)];
  const pause=b=>ix('set_paused',keys(v.admin),Buffer.from([Number(b)]));
  const resume=(version,signer=v.admin)=>ix('resume',keys(signer),num(version));
  const config=()=>v.chain.getAccount(as(cfg));
  const refused=(instruction,error,signer=v.admin)=>{
    const before=config();
    fight(v,signer,[instruction],[],error);
    assert.deepEqual(config(),before);
  };
  fight(v,v.admin,[pause(true)]);
  assert.equal(terms(v),1n);
  const delayed=resume(terms(v));
  refused(pause(false),/ResumeRequiresPausedVersion/);
  refused(resume(1n,outsider),/ConstraintHasOne/,outsider);
  fight(v,v.admin,[pause(true)]);
  assert.equal(terms(v),2n);
  refused(delayed,/ConfigVersionChanged/);
  refused(resume(3n),/ConfigVersionChanged/);
  const paused=webConfig(Buffer.from(config().data));
  assert.equal(paused.paused,true);
  fight(v,v.admin,[resume(2n)]);
  assert.deepEqual(webConfig(Buffer.from(config().data)),{...paused,paused:false,configVersion:3n});
  refused(resume(3n),/ResumeRequiresPausedVersion/);
  refused(resume(2n),/ConfigVersionChanged/);
});
test('frozen, paused, transfer-hook, transfer-fee and insufficient refund paths reject',()=>{
  const v=env(), m=newMint(v), t=ownerToken(v,m);
  fight(v,v.admin,[createFreezeAccountInstruction(t.source,m.mint,v.admin.publicKey,[],m.tokenProgram)]);
  fight(v,t.seller,sale(v,t),[],/Frozen/);
  const admin=[acct(cfg,true),acct(v.admin.publicKey,false,true)];
  const unpaused=ownerToken(v,m);
  const stale=sale(v,unpaused);
  fight(v,v.admin,[ix('set_paused',admin,Buffer.from([1]))]);
  fight(v,unpaused.seller,sale(v,unpaused),[],/Paused/);
  fight(v,v.admin,[ix('resume',admin,num(terms(v)))]);
  assert.equal(state(v),0n);
  assert.equal(terms(v),2n);
  assert.equal(total(v),0n);
  fight(v,unpaused.seller,stale,[],/ConfigVersionChanged/);
  for(const extension of [ExtensionType.TransferHook, ExtensionType.TransferFeeConfig]){
    const x=ownerToken(v,newMint(v,{tokenProgram:TOKEN_2022_PROGRAM_ID,extension}));
    fight(v,x.seller,sale(v,x),[],/UnsupportedToken/);
    assert.equal(tokenBalance(v,x.source),AMOUNT);
  }
  const funded=go(v,unpaused,'rent');
  fight(v,v.admin,[ix('set_config',[acct(cfg,true),acct(v.admin.publicKey,false,true)],
    num(PRICE),num(4_000_000n),num(RESALE),v.oracle.publicKey.toBuffer())]);
  const later=ownerToken(v,m);
  fight(v,later.seller,sale(v,later),[],/RefundTooSmall/);
  assert.equal(state(v),1n);
  assert.equal(terms(v),3n);
  assert.equal(total(v),1n);
  assert.equal(tokenBalance(v,funded.vault),AMOUNT);
});
test('a prefunded but uninitialized vault reimburses only its measured top-up',()=>{
  const v=env(), m=newMint(v), t=ownerToken(v,m), vault=vaultAddress(m.mint,m.tokenProgram);
  const prefund=v.chain.minimumBalanceForRentExemption(0n);
  fight(v,v.admin,[SystemProgram.transfer({fromPubkey:v.admin.publicKey,toPubkey:vault,lamports:prefund})]);
  const t0=balance(v,treasury), sourceRent=balance(v,t.source);
  const {r}=fight(v,t.seller,sale(v,t));
  const result=event(r);
  assert.equal(result.fee,balance(v,vault)-prefund);
  assert.equal(result.vaultRent,result.fee);
  assert.equal(result.net,sourceRent+PRICE-result.fee);
  assert.equal(balance(v,treasury)+balance(v,activity(t.mint)),t0-PRICE);
});
test('new vault rejects a source refund one lamport below its exact rent and rolls back ATA creation',()=>{
  const v=env(), m=newMint(v), t=ownerToken(v,m), vault=vaultAddress(m.mint,m.tokenProgram);
  const rent=v.chain.minimumBalanceForRentExemption(BigInt(ACCOUNT_SIZE));
  const networkFee=measureSaleNetworkFee(v,t);
  const source=v.chain.getAccount(as(t.source));
  // Deliberately construct a shortfall directly in the emulator. No fixture
  // assumes an ordinary account creation can fund below the active rent floor.
  v.chain.setAccount({...source,lamports:rent-1n});
  const sb=balance(v,t.seller.publicKey), tb=balance(v,treasury);
  assert.equal(balance(v,vault),0n);
  assert.equal(balance(v,t.source),rent-1n);
  const {r}=fight(v,t.seller,sale(v,t,{maxFee:rent}),[],/RefundTooSmall/);
  assert(r.meta().logs().includes(`Program ${as(ASSOCIATED_TOKEN_PROGRAM_ID)} success`),
    'the temporary ATA actually existed before the check and had to roll back');
  assert.equal(balance(v,vault),0n);
  assert.equal(balance(v,t.source),rent-1n);
  assert.equal(tokenBalance(v,t.source),AMOUNT);
  assert.equal(balance(v,treasury),tb);
  assert.equal(balance(v,t.seller.publicKey),sb-networkFee);
  assert.equal(state(v),0n);
  assert.equal(total(v),0n);
});
test('existing vault rejects a source refund one lamport below flat fee without moving either token balance',()=>{
  const v=env(), m=newMint(v), first=ownerToken(v,m), t=ownerToken(v,m);
  const {vault}=go(v,first,'rent');
  const refund=balance(v,t.source), flat=refund+1n, networkFee=measureSaleNetworkFee(v,t);
  fight(v,v.admin,[ix('set_config',[acct(cfg,true),acct(v.admin.publicKey,false,true)],
    num(PRICE),num(flat),num(RESALE),v.oracle.publicKey.toBuffer())]);
  const sb=balance(v,t.seller.publicKey), tb=balance(v,treasury), vb=balance(v,vault);
  const sequence=state(v), count=total(v);
  fight(v,t.seller,sale(v,t,{maxFee:flat}),[],/RefundTooSmall/);
  assert.equal(balance(v,t.source),refund);
  assert.equal(tokenBalance(v,t.source),AMOUNT);
  assert.equal(balance(v,vault),vb);
  assert.equal(tokenBalance(v,vault),AMOUNT);
  assert.equal(balance(v,treasury),tb);
  assert.equal(balance(v,t.seller.publicKey),sb-networkFee);
  assert.equal(state(v),sequence);
  assert.equal(total(v),count);
});
test('failed low-treasury sale rolls back CPI state and non-admin cannot reconfigure',()=>{
  const v=env(), m=newMint(v), t=ownerToken(v,m);
  const tresBefore=balance(v,treasury);
  const withdraw=(signer,amount)=>ix('withdraw_treasury',[acct(cfg),acct(signer.publicKey,true,true),
    acct(treasury,true),acct(sys)],num(amount));
  fight(v,t.seller,[withdraw(t.seller,tresBefore)],[],/ConstraintHasOne/);
  const payAfterWithdraw=v.chain.minimumBalanceForRentExemption(0n);
  fight(v,v.admin,[withdraw(v.admin,tresBefore-payAfterWithdraw)]);
  const reviewed=sale(v,t);
  fight(v,t.seller,reviewed,[],true);
  assert.equal(state(v),0n);
  assert.equal(total(v),0n);
  assert.equal(tokenBalance(v,t.source),AMOUNT);
  assert.equal(balance(v,treasury),payAfterWithdraw);
  v.chain.airdrop(as(treasury),tresBefore);
  fight(v,t.seller,reviewed);
  assert.equal(total(v),1n);
});

test('three distinct mint approvals exceed the v0 packet without an address table',()=>{
  const v=env(), first=ownerToken(v,newMint(v)), second=ownerToken(v,newMint(v),{seller:first.seller});
  const third=ownerToken(v,newMint(v),{seller:first.seller});
  const instructions=[...sale(v,first),...sale(v,second),...sale(v,third)];
  const msg=new TransactionMessage({payerKey:first.seller.publicKey,recentBlockhash:v.chain.latestBlockhash(),instructions})
    .compileToV0Message();
  assert.throws(()=>new VersionedTransaction(msg).sign([first.seller]),/overruns Uint8Array/);
});

test('immutable static ALT fits two distinct mints in one v0 packet and both settle',()=>{
  const v=env(), first=ownerToken(v,newMint(v)), second=ownerToken(v,newMint(v),{seller:first.seller});
  v.chain.warpToSlot(2n);
  const addresses=[cfg,treasury,va,TOKEN_PROGRAM_ID,TOKEN_2022_PROGRAM_ID,ASSOCIATED_TOKEN_PROGRAM_ID,sys,SYSVAR_INSTRUCTIONS_PUBKEY,ea,ID];
  const data=Buffer.alloc(56+addresses.length*32);
  data.writeUInt32LE(1);data.writeBigUInt64LE((1n<<64n)-1n,4);
  addresses.forEach((key,i)=>key.toBuffer().copy(data,56+32*i));
  const tableKey=Keypair.generate().publicKey;
  v.chain.setAccount({address:as(tableKey),programAddress:as(AddressLookupTableProgram.programId),
    data,lamports:10_000_000n,executable:false,rentEpoch:0n});
  const table=new AddressLookupTableAccount({key:tableKey,state:AddressLookupTableAccount.deserialize(data)});
  const msg=new TransactionMessage({payerKey:first.seller.publicKey,recentBlockhash:v.chain.latestBlockhash(),
    instructions:[...sale(v,first),...sale(v,second)]}).compileToV0Message([table]);
  assert.equal(msg.addressTableLookups.length,1);
  const tx=new VersionedTransaction(msg);
  tx.sign([first.seller]);
  const wire=tx.serialize();
  assert.ok(wire.length<=1232,'v0 packet: '+wire.length+' bytes');
  const result=v.chain.sendTransaction(decoder.decode(wire));
  assert.equal(typeof result.err,'undefined',typeof result.err==='function'?result.meta().logs().join('\n'):'');
  assert.equal(total(v),2n);
  for(const row of [first,second]){
    assert.equal(balance(v,row.source),0n);
    assert.equal(tokenBalance(v,vaultAddress(row.mint,row.tokenProgram)),AMOUNT);
  }
  console.log('Two distinct minted sales in one landed ALT v0 wire: '+wire.length+' bytes');
});

test('the web server builds the exact SBF sale and reads its actual CPI receipt locally',()=>{
  const v=env(), t=ownerToken(v,newMint(v,{tokenProgram:TOKEN_2022_PROGRAM_ID}));
  // Inert explicit test clock, never used as evidence of a public transaction.
  const clock=v.chain.getClock(); clock.unixTimestamp=1796842800n; v.chain.setClock(clock);
  const configFound=webConfig(Buffer.from(v.chain.getAccount(as(cfg)).data));
  assert.equal(configFound.admin.toBase58(),as(v.admin.publicKey));
  assert.equal(configFound.signer.toBase58(),as(v.oracle.publicKey));
  assert.equal(configFound.salesCount,0n);
  assert.equal(configFound.finalizedSales,0n);
  assert.equal(configFound.price,PRICE);
  const ataRent=v.chain.minimumBalanceForRentExemption(170n);
  const sourceRent=balance(v,t.source);
  const evidence={schema:'last-bid-evidence/1',mode:'devnet-fixture',cluster:'devnet',wallet:as(t.seller.publicKey),
    source:as(t.source),mint:as(t.mint),amount:String(AMOUNT),decimals:0};
  const evidenceHash=hash(evidence);
  const walletBefore=balance(v,t.seller.publicKey);
  const wire={program:ID,seller:t.seller.publicKey,source:t.source,mint:t.mint,token:t.tokenProgram,
    amount:AMOUNT,evidenceHash,expiry:v.chain.getClock().unixTimestamp+180n,
    price:configFound.price,feeBound:ataRent,configVersion:configFound.configVersion};
  const pair=webInstructions(wire,v.oracle.secretKey);
  const control=sale(v,t,{hash:Buffer.from(evidenceHash,'hex'),expiry:wire.expiry,maxFee:wire.feeBound});
  assert.equal(pair.length,2);
  assert.deepEqual(pair.map(ix=>ix.data),control.map(ix=>ix.data),'web encodes the same two bytestrings');
  assert.deepEqual(pair.map(ix=>ix.keys.map(m=>[as(m.pubkey),m.isSigner,m.isWritable])),
    control.map(ix=>ix.keys.map(m=>[as(m.pubkey),m.isSigner,m.isWritable])), 'web encodes correct ordered account metas');
  const actual=fight(v,t.seller,pair);
  const actualCpi=actual.r.innerInstructions().flat().map(x=>Buffer.from(x.instruction().data()))
    .find(d=>d.subarray(8,16).equals(discriminator('event:SaleEvent')));
  assert(actualCpi,'program did not emit a receipt');
  const receipt=webEvent(actualCpi);
  assert.deepEqual(receipt,{
    wallet:as(t.seller.publicKey),mint:as(t.mint),source:as(t.source),amount:String(AMOUNT),
    priceLamports:String(PRICE),feeLamports:String(ataRent),rentRefundLamports:String(sourceRent),
    netBeforeNetworkFeeLamports:String(sourceRent+PRICE-ataRent),vaultRentLamports:String(ataRent),
    evidenceHash,slot:String(v.chain.getClock().slot),
    soldAt:new Date(Number(v.chain.getClock().unixTimestamp)*1000).toISOString(),saleId:'0',
  });
  const network=BigInt(receipt.netBeforeNetworkFeeLamports)-(balance(v,t.seller.publicKey)-walletBefore);
  assert.equal(network,10_000n);
  const signature=getBase58Decoder().decode(actual.r.signature());
  const record=createRecord({...receipt,signature,cluster:'devnet',networkFeeLamports:String(network)},evidence,null,'usd');
  assert.equal(record.evidenceStatus,'hash and scope verified');
  assert.equal(record.tokenAmount,'42');
  assert.equal(record.prices.sale,null);
  assert.equal(record.rows[0].grossProceedsMicros,null);
  assert.equal(record.rows[0].costMicros,null);
  const csv=reportCsv({schema:'last-bid-export/1',cluster:'devnet',currency:'usd',records:[record]});
  assert.match(csv,/DEVNET TEST/);
  assert(csv.includes(signature)&&csv.includes(evidenceHash));
  assert(!csv.includes('USD'));
  assert.throws(()=>webEvent(actualCpi.subarray(1)),/Not a Last Bid SaleEvent/);
  assert.equal(tokenBalance(v,vaultAddress(t.mint,t.tokenProgram)),AMOUNT);
  assert.equal(balance(v,t.source),0n);
  assert.equal(state(v),1n);
  assert.equal(total(v),1n);
});

test('web resale creates the buyer ATA and will not silently accept any changed vault amount',()=>{
  const v=env(),m=newMint(v,{tokenProgram:TOKEN_2022_PROGRAM_ID}), t=ownerToken(v,m);
  const {vault}=go(v,t,'rent'),buyer=Keypair.generate();
  v.chain.airdrop(as(buyer.publicKey),1_000_000_000n);
  const packet=amount=>[webBuyerAta(buyer.publicKey,m.mint,m.tokenProgram),
    webResale({program:ID,buyer:buyer.publicKey,mint:m.mint,token:m.tokenProgram,price:RESALE,amount})];
  const buyerAta=getAssociatedTokenAddressSync(m.mint,buyer.publicKey,false,m.tokenProgram);
  // The amount mismatch must revert the ATA creation and every monetary effect.
  const t0=balance(v,treasury);
  fight(v,buyer,packet(AMOUNT-1n),[],/ResaleAmountChanged/);
  advanceClock(v,HOLD);
  assert.equal(balance(v,buyerAta),0n);
  assert.equal(balance(v,treasury),t0);
  assert.equal(tokenBalance(v,vault),AMOUNT);
  const buyerBefore=balance(v,buyer.publicKey);
  fight(v,buyer,packet(AMOUNT));
  const buyerRent=balance(v,buyerAta);
  assert.equal(buyerBefore-balance(v,buyer.publicKey),buyerRent+RESALE+5000n);
  assert.equal(balance(v,treasury),t0+RESALE);
  assert.equal(tokenBalance(v,buyerAta),AMOUNT);
  assert.equal(tokenBalance(v,vault),0n);
});

test('zero resale price keeps sales open and rejects even mature vault purchases until re-enabled',()=>{
  const v=env({init:false});
  initProgram(v,v.admin,undefined,0n);
  const m=newMint(v), t=ownerToken(v,m), buyer=ownerToken(v,m,{amount:0n});
  const {vault}=go(v,t,'rent');
  const setPrice=(resale,price=PRICE,signer=v.oracle.publicKey)=>ix('set_config',
    [acct(cfg,true),acct(v.admin.publicKey,false,true)],num(price),num(FLAT),num(resale),signer.toBuffer());
  const resale=price=>webResale({program:ID,buyer:buyer.seller.publicKey,mint:m.mint,token:m.tokenProgram,price,amount:AMOUNT});
  fight(v,v.admin,[setPrice(0n,0n)],[],/InvalidTerms/);
  fight(v,v.admin,[setPrice(0n,PRICE,sys)],[],/InvalidTerms/);
  fight(v,v.admin,[setPrice(RESALE)]);
  fight(v,buyer.seller,[resale(RESALE)],[],/VaultHoldingPeriod/);
  fight(v,v.admin,[setPrice(0n)]);
  advanceClock(v,HOLD);
  const before=balance(v,treasury);
  for(const price of [0n,RESALE]){
    fight(v,buyer.seller,[resale(price)],[],/ResaleDisabled/);
    assert.equal(balance(v,treasury),before);
    assert.equal(tokenBalance(v,vault),AMOUNT);
    assert.equal(tokenBalance(v,buyer.source),0n);
  }
  fight(v,v.admin,[setPrice(RESALE)]);
  fight(v,buyer.seller,[resale(RESALE)]);
  assert.equal(tokenBalance(v,buyer.source),AMOUNT);
  assert.equal(balance(v,treasury),before+RESALE);
  assert.equal(total(v),1n);
});

test('a vault uses only its own latest sale for the exact resale holding period',()=>{
  const v=env(), m=newMint(v), original=ownerToken(v,m);
  const initial=v.chain.getClock().unixTimestamp;
  fight(v,original.seller,sale(v,original));
  const buyer=Keypair.generate();v.chain.airdrop(as(buyer.publicKey),100_000_000n);
  const packet=()=>[webBuyerAta(buyer.publicKey,m.mint,m.tokenProgram),
    webResale({program:ID,buyer:buyer.publicKey,mint:m.mint,token:m.tokenProgram,price:RESALE,amount:AMOUNT})];
  fight(v,buyer,packet(),[],/VaultHoldingPeriod/);
  advanceClock(v,HOLD/2n);
  const later=ownerToken(v,m);fight(v,later.seller,sale(v,later));
  const other=ownerToken(v,newMint(v));
  advanceClock(v,HOLD/2n);
  fight(v,other.seller,sale(v,other));
  const groupedAmount=2n*AMOUNT;
  const grouped=()=>[webBuyerAta(buyer.publicKey,m.mint,m.tokenProgram),
    webResale({program:ID,buyer:buyer.publicKey,mint:m.mint,token:m.tokenProgram,price:RESALE,amount:groupedAmount})];
  fight(v,buyer,grouped(),[],/VaultHoldingPeriod/);
  const clock=v.chain.getClock();clock.unixTimestamp=initial+HOLD+HOLD/2n-1n;v.chain.setClock(clock);
  v.chain.expireBlockhash();
  fight(v,buyer,grouped(),[],/VaultHoldingPeriod/);
  clock.unixTimestamp+=1n;v.chain.setClock(clock);v.chain.expireBlockhash();
  fight(v,buyer,grouped());
  const activityInfo=v.chain.getAccount(as(activity(m.mint)));
  assert.equal(Buffer.from(activityInfo.data).readBigUInt64LE(16),2n,'resale preserves the lifetime sale count');
  assert.equal(tokenBalance(v,vaultAddress(m.mint,m.tokenProgram)),0n);
});
