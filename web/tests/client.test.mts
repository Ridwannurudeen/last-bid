import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Ed25519Program,PublicKey,SystemProgram,SYSVAR_INSTRUCTIONS_PUBKEY,Transaction,TransactionInstruction} from '@solana/web3.js';
import {inspect,inspectBatch,inspectResale,validAddress,verifyNetwork} from '../ui/wallet.ts';
import {csvCell,money,units,net,receiptCsv} from '../ui/model.ts';
import type {Draft,ResaleOffer,Row} from '../ui/model.ts';

// Addresses and zero-signature instruction below are structural fixtures; no signing keys or wallet involved.
const pk=(s:string)=>new PublicKey(createHash('sha256').update('synthetic '+s).digest());
const ASSOCIATED=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const TOKEN=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const program=pk('program'), seller=pk('seller'), source=pk('source'), mint=pk('mint'), blockhash=pk('blockhash').toBase58();
const pda=(seed:string)=>PublicKey.findProgramAddressSync([Buffer.from(seed)],program)[0];
const evidenceHash='17'.repeat(32);
const summary={priceLamports:'10000',feeLamports:'1488440',rentRefundLamports:'1488440',networkFeeLamports:'5000'};
const row:Row={mint:mint.toBase58(),address:source.toBase58(),amount:'123',decimals:4,status:'eligible',transfer:{kind:'ok'},quote:{kind:'unknown'},pools:{kind:'unknown'},trades:{kind:'unknown'},purchase:{kind:'unknown'},costMicros:null};
function build(mutate?:(tx:Transaction)=>void,index=1n,testRow:Row=row){
  const mint=new PublicKey(testRow.mint),source=new PublicKey(testRow.address);
  const payload=Buffer.alloc(80);
  createHash('sha256').update('global:sell').digest().copy(payload,0,0,8);
  payload.writeBigUInt64LE(123n,8);Buffer.from(evidenceHash,'hex').copy(payload,16);
  payload.writeBigInt64LE(BigInt(Math.floor(Date.now()/1000))+180n,48);
  payload.writeBigUInt64LE(BigInt(summary.priceLamports),56);
  payload.writeBigUInt64LE(BigInt(summary.feeLamports),64);
  payload.writeBigUInt64LE(index,72);
  const domain=Buffer.concat([Buffer.from('LAST_BID_SALE_V2'),program.toBuffer(),seller.toBuffer(),source.toBuffer(),mint.toBuffer(),payload.subarray(8)]);
  const signature=Ed25519Program.createInstructionWithPublicKey({publicKey:pk('authority').toBytes(),message:domain,signature:new Uint8Array(64)});
  const vault=pda('vault');
  const vaultATA=PublicKey.findProgramAddressSync([vault.toBuffer(),TOKEN.toBuffer(),mint.toBuffer()],ASSOCIATED)[0];
  const keys=[pda('config'),pda('treasury'),vault,seller,source,mint,vaultATA,TOKEN,ASSOCIATED,SystemProgram.programId,SYSVAR_INSTRUCTIONS_PUBKEY,pda('__event_authority'),program];
  const sale=new TransactionInstruction({programId:program,data:payload,keys:keys.map((pubkey,i)=>({pubkey,isSigner:i===3,isWritable:[0,1,3,4,6].includes(i)}))});
  const tx=new Transaction({feePayer:seller,blockhash,lastValidBlockHeight:555}).add(signature,sale);
  mutate?.(tx);
  return {cluster:'devnet',wallet:seller.toBase58(),programId:program.toBase58(),transactions:[{base64:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64'),blockhash,lastValidBlockHeight:555,source:testRow.address,mint:testRow.mint,amount:testRow.amount,summary:{...summary},evidenceHash,configVersion:String(index)}]} satisfies Draft;
}
const verify=(d:Draft,r=row)=>inspect(d,r,seller.toBase58(),program.toBase58());
test('formatting distinguishes unknown, zero and dust; retains raw precision',()=>{
  assert.equal(money(null),'Unknown');assert.equal(money('0'),'$0.00');assert.equal(money('1'),'<$0.01');
  assert.equal(money('482000000'),'$482.00');assert.equal(units('18446744073709551615',9),'18446744073.709551615');assert.equal(net(summary),5000n);assert.equal(validAddress(seller.toBase58()),true);assert.equal(validAddress('not a wallet'),false);
});
test('unsigned exact structural offer matches browser review',async()=>{
  const actual=await verify(build());assert.equal(actual.evidenceHash,evidenceHash);assert.equal(actual.tx.instructions.length,2);
});
test('wrong network, source, fee, evidence, and unknown program are rejected',async()=>{
  const cluster=build();(cluster as any).cluster='mainnet'; await assert.rejects(verify(cluster));
  await assert.rejects(verify(build(),{...row,address:pk('wrong-source').toBase58()}));
  const terms=build();terms.transactions[0].summary.feeLamports='5000';await assert.rejects(verify(terms));
  const evidence=build();evidence.transactions[0].evidenceHash='28'.repeat(32);await assert.rejects(verify(evidence));
  await assert.rejects(inspect(build(),row,seller.toBase58(),pk('wrong-program').toBase58()));
});
test('rejects extra instructions and altered transfer accounts',async()=>{
  await assert.rejects(verify(build(tx=>{tx.add(SystemProgram.transfer({fromPubkey:seller,toPubkey:pk('extra'),lamports:1}));})));
  await assert.rejects(verify(build(tx=>{tx.instructions[1].keys[6].pubkey=pk('wrong vault')})));
  await assert.rejects(verify(build(tx=>{tx.instructions[0].data[115]^=1})));
});
test('review does not proceed against mainnet, stale blockhash or changed network fee',async()=>{
  const {tx,offered}=await verify(build());
  const rpc={getGenesisHash:async()=> 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',isBlockhashValid:async()=>({value:true}),getFeeForMessage:async()=>({value:5000})};
  await verifyNetwork(rpc as any,tx,offered);
  await assert.rejects(verifyNetwork({...rpc,getGenesisHash:async()=> 'mainnet'} as any,tx,offered));
  await assert.rejects(verifyNetwork({...rpc,isBlockhashValid:async()=>({value:false})} as any,tx,offered));
  await assert.rejects(verifyNetwork({...rpc,getFeeForMessage:async()=>({value:10000})} as any,tx,offered));
});
test('mainnet batch pins program, binds one shared terms version and prevents duplicated source accounts',async()=>{
  const row2={...row,address:pk('second source').toBase58(),mint:pk('second mint').toBase58()};
  const first=build(),second=build(undefined,1n,row2);
  const valid={...first,cluster:'mainnet-beta' as const,transactions:[first.transactions[0],second.transactions[0]]};
  assert.equal((await inspectBatch(valid,[row,row2],seller.toBase58(),'mainnet-beta',program.toBase58())).length,2);
  await assert.rejects(inspectBatch(valid,[row,row2],seller.toBase58(),'devnet',program.toBase58()));
  await assert.rejects(inspectBatch(valid,[row,row2],seller.toBase58(),'mainnet-beta',pk('different program').toBase58()));
  const outOfOrder={...valid,transactions:[first.transactions[0],build(undefined,3n,row2).transactions[0]]};
  await assert.rejects(inspectBatch(outOfOrder,[row,row2],seller.toBase58(),'mainnet-beta',program.toBase58()));
  await assert.rejects(inspectBatch(valid,[row,row],seller.toBase58(),'mainnet-beta',program.toBase58()));
});
test('vault purchase binds exact amount, price and buyer ATAs; permits no arbitrary instructions',async()=>{
  const vaultAuth=pda('vault');
  const ata=(owner:PublicKey)=>PublicKey.findProgramAddressSync([owner.toBuffer(),TOKEN.toBuffer(),mint.toBuffer()],ASSOCIATED)[0];
  const vault=ata(vaultAuth),buyer=ata(seller);
  const vaultRow={mint:mint.toBase58(),address:vault.toBase58(),tokenProgram:TOKEN.toBase58(),amount:'700'};
  function makeResale(ataSetup=false,adjust?: (instruction:TransactionInstruction)=>void):ResaleOffer {
    const data=Buffer.alloc(24);
    createHash('sha256').update('global:resale').digest().copy(data,0,0,8);
    data.writeBigUInt64LE(1_000n,8);data.writeBigUInt64LE(700n,16);
    const keys=[pda('config'),pda('treasury'),vaultAuth,seller,mint,vault,buyer,TOKEN,SystemProgram.programId];
    const sale=new TransactionInstruction({programId:program,data,keys:keys.map((pubkey,i)=>({pubkey,isSigner:i===3,isWritable:[1,3,5,6].includes(i)}))});
    adjust?.(sale);
    const tx=new Transaction({feePayer:seller,blockhash,lastValidBlockHeight:555});
    if(ataSetup){
      const keys=[seller,buyer,seller,mint,SystemProgram.programId,TOKEN];
      tx.add(new TransactionInstruction({programId:ASSOCIATED,data:Buffer.from([1]),keys:keys.map((pubkey,i)=>({pubkey,isSigner:i===0,isWritable:i<2}))}));
    }
    tx.add(sale);
    return {cluster:'mainnet-beta',wallet:seller.toBase58(),programId:program.toBase58(),base64:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64'),blockhash,lastValidBlockHeight:555,mint:vaultRow.mint,source:vaultRow.address,amount:'700',summary:{priceLamports:'1000',networkFeeLamports:'5000',buyerAtaRentLamports:ataSetup?'1488440':'0'}};
  }
  const verify=(offer:ResaleOffer)=>inspectResale(offer,vaultRow,seller.toBase58(),'mainnet-beta',program.toBase58());
  assert.equal((await verify(makeResale())).instructions.length,1);
  assert.equal((await verify(makeResale(true))).instructions.length,2);
  await assert.rejects(verify(makeResale(false,i=>i.data.writeBigUInt64LE(701n,16))));
  await assert.rejects(verify(makeResale(false,i=>i.data.writeBigUInt64LE(2000n,8))));
  await assert.rejects(verify(makeResale(false,i=>{i.keys[6].pubkey=pk('unrelated recipient')})));
  await assert.rejects(verify({...makeResale(),cluster:'devnet'}));
});
test('receipt CSV quotes formulas and never invents receipt rows',()=>{
  assert.equal(csvCell('=2+2'),"\"'=2+2\"");
  assert.equal(receiptCsv([]).split('\r\n').length,2);
});

test('Wallet Standard selection stays on the requested network and clears on account change',async()=>{
  const {adaptRegistered,chainFor}=await import('../ui/wallet-standard.ts');
  assert.equal(chainFor('mainnet-beta'),'solana:mainnet');
  let active:any[]=[];
  const selected={address:seller.toBase58(),publicKey:seller.toBytes(),chains:['solana:devnet'],features:['solana:signTransaction']};
  let listener=(_change:unknown)=>{},released=0,sign=0;
  const mocked={
    name:'Phantom',chains:['solana:devnet'],
    get accounts(){return active;},
    features:{
      'standard:connect':{connect:async()=>({accounts:active=[selected]})},
      'standard:events':{on:(_event:unknown,f:typeof listener)=>{listener=f;return ()=>released++;}},
      'solana:signTransaction':{supportedTransactionVersions:['legacy'],signTransaction:async(...items:any[])=>{
        sign++;
        assert.ok(items.every(i=>i.chain==='solana:devnet'&&i.account.address===selected.address&&i.transaction instanceof Uint8Array));
        return items.map(i=>({signedTransaction:i.transaction}));
      }},
    }
  };
  assert.equal(adaptRegistered(mocked as any,'mainnet-beta'),undefined);
  const adapter=adaptRegistered(mocked as any,'devnet')!;
  assert.equal(adapter.publicKey,null);
  await adapter.connect();
  assert.equal(adapter.publicKey?.toString(),selected.address);
  const {tx}=await verify(build());
  const outputs=await adapter.signAllTransactions!([tx,tx]);
  assert.equal(sign,1);
  assert.equal(outputs[0].signatures[0].signature,null); // fake adapter did not sign
  let cleared=0;const change=()=>cleared++;
  adapter.on!('disconnect',change);adapter.on!('accountChanged',change);
  active=[];listener({accounts:[]});
  assert.equal(cleared,1);assert.equal(adapter.publicKey,null);
  await assert.rejects(adapter.signTransaction(tx));assert.equal(sign,1);
  adapter.off!('disconnect',change);adapter.off!('accountChanged',change);assert.equal(released,1);
});

test('31 December countdown uses UTC calendar days',async()=>{
  const {daysUntilYearEnd}=await import('../ui/model.ts');
  assert.equal(daysUntilYearEnd(new Date('2026-12-10T23:59:59Z')),21);
  assert.equal(daysUntilYearEnd(new Date('2026-12-30T00:00:00Z')),1);
  assert.equal(daysUntilYearEnd(new Date('2026-12-31T23:59:59Z')),0);
});
