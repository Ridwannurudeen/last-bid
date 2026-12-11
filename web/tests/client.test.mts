import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {AddressLookupTableAccount,AddressLookupTableProgram,Ed25519Program,PublicKey,SystemProgram,SYSVAR_INSTRUCTIONS_PUBKEY,Transaction,TransactionInstruction,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {inspect,inspectSaleDraft,inspectResale,checkSignedV0,validAddress,verifyNetwork,connectChain,sendReviewed} from '../ui/wallet.ts';
import {staticSaleAddresses} from '../lib/static-lookup.ts';
import {APPROVAL_DOMAIN} from '../../src/chain-layout.ts';
import {csvCell,money,units,net,receiptCsv} from '../ui/model.ts';
import type {Draft,ResaleOffer,Row} from '../ui/model.ts';

// Addresses and zero-signature instruction below are structural fixtures; no signing keys or wallet involved.
const pk=(s:string)=>new PublicKey(createHash('sha256').update('synthetic '+s).digest());
const ASSOCIATED=new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const TOKEN=new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const program=pk('program'), seller=pk('seller'), source=pk('source'), mint=pk('mint'), blockhash=pk('blockhash').toBase58();
const pda=(seed:string)=>PublicKey.findProgramAddressSync([Buffer.from(seed)],program)[0];
const activity=(mint:PublicKey)=>PublicKey.findProgramAddressSync([Buffer.from('activity'),mint.toBuffer()],program)[0];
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
  const hash=Buffer.from(testRow.evidenceHash??evidenceHash,'hex');
  hash.copy(payload,16);
  const domain=Buffer.concat([Buffer.from(APPROVAL_DOMAIN),program.toBuffer(),seller.toBuffer(),source.toBuffer(),mint.toBuffer(),payload.subarray(8)]);
  const signature=Ed25519Program.createInstructionWithPublicKey({publicKey:pk('authority').toBytes(),message:createHash('sha256').update(domain).digest(),signature:new Uint8Array(64)});
  const vault=pda('vault');
  const vaultATA=PublicKey.findProgramAddressSync([vault.toBuffer(),TOKEN.toBuffer(),mint.toBuffer()],ASSOCIATED)[0];
  const keys=[pda('config'),pda('treasury'),vault,seller,source,mint,vaultATA,TOKEN,ASSOCIATED,SystemProgram.programId,SYSVAR_INSTRUCTIONS_PUBKEY,activity(mint),pda('__event_authority'),program];
  const sale=new TransactionInstruction({programId:program,data:payload,keys:keys.map((pubkey,i)=>({pubkey,isSigner:i===3,isWritable:[0,1,3,4,6,11].includes(i)}))});
  const tx=new Transaction({feePayer:seller,blockhash,lastValidBlockHeight:555}).add(signature,sale);
  mutate?.(tx);
  return {cluster:'devnet',wallet:seller.toBase58(),programId:program.toBase58(),transactions:[{base64:tx.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64'),blockhash,lastValidBlockHeight:555,source:testRow.address,mint:testRow.mint,amount:testRow.amount,summary:{...summary},evidenceHash:hash.toString('hex'),configVersion:String(index)}]} satisfies Draft;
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
  await assert.rejects(verify(build(tx=>{tx.instructions[1].keys[11].pubkey=activity(pk('unrelated mint'));})));
});
test('review does not proceed against mainnet, stale blockhash or changed network fee',async()=>{
  const {tx,offered}=await verify(build());
  const rpc={getGenesisHash:async()=> 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',isBlockhashValid:async()=>({value:true}),getFeeForMessage:async()=>({value:5000})};
  await verifyNetwork(rpc as any,tx,offered);
  await assert.rejects(verifyNetwork({...rpc,getGenesisHash:async()=> 'mainnet'} as any,tx,offered));
  await assert.rejects(verifyNetwork({...rpc,isBlockhashValid:async()=>({value:false})} as any,tx,offered));
  await assert.rejects(verifyNetwork({...rpc,getFeeForMessage:async()=>({value:10000})} as any,tx,offered));
});
const row2={...row,address:pk('second source').toBase58(),mint:pk('second mint').toBase58(),evidenceHash:'29'.repeat(32)};
const row3={...row,address:pk('third source').toBase58(),mint:pk('third mint').toBase58()};
const noRpc={} as any;
test('a rate-limited wallet submission stops after one HTTP request',async()=>{
  const encoded=Buffer.from(build().transactions[0].base64,'base64');
  let requests=0;
  const rpc=connectChain('devnet',async()=>{
    requests++;
    return new Response('Rate limited',{status:requests===1?429:503});
  });
  await assert.rejects(sendReviewed(rpc,encoded,'1'.repeat(64)),/429/);
  assert.equal(requests,1);
});

test('wallet transport preserves the reviewed bytes, preflight and RPC forwarding for legacy and v0 packets',async()=>{
  const signature='1'.repeat(64);
  for(const encoded of [Buffer.from(build().transactions[0].base64,'base64'),groupedFixture().tx.serialize()]){
    let requests=0;
    const rpc=connectChain('devnet',async(_url,init)=>{
      requests++;
      const {id,method,params}=JSON.parse(String(init?.body));
      assert.equal(method,'sendTransaction');
      assert.equal(params[0],Buffer.from(encoded).toString('base64'));
      assert.equal(params[1].encoding,'base64');
      assert.equal(params[1].preflightCommitment,'confirmed');
      assert.notEqual(params[1].skipPreflight,true);
      assert.ok(!('maxRetries' in params[1]));
      return Response.json({jsonrpc:'2.0',id,result:signature});
    });
    await sendReviewed(rpc,encoded,signature);
    assert.equal(requests,1);
    await assert.rejects(sendReviewed(rpc,encoded,'2'.repeat(88)),/unexpected signature/);
    assert.equal(requests,2);
  }
});

test('legacy prepares a single source and does not authorize or modify its remainder',async()=>{
  const legacy={...build(),remaining:[{mint:row2.mint,source:row2.address}]};
  const check=(d:Draft,rows=[row,row2])=>inspectSaleDraft(d,rows,seller.toBase58(),'devnet',noRpc,false,program.toBase58());
  const got=await check(legacy);
  assert.equal(got.kind,'legacy');assert.deepEqual(got.included,[row]);assert.deepEqual(got.remaining,[row2]);
  await assert.rejects(check({...legacy,remaining:[]}));
  await assert.rejects(check({...legacy,remaining:[{mint:row2.mint,source:row3.address}]}));
  await assert.rejects(check({...legacy,transactions:[build().transactions[0],build(undefined,1n,row2).transactions[0]],remaining:[]}));
  await assert.rejects(check(legacy,[row,row]));
});
function groupedFixture(opts:{sameMint?:boolean;config?:bigint;extra?:boolean}={}){
  const rs=opts.sameMint?{...row2,mint:row.mint}:row2;
  const first=build().transactions[0],second=build(undefined,opts.config??1n,rs).transactions[0];
  const items=[first,second].map((x,i)=>({...x,base64:'',summary:{...x.summary,networkFeeLamports:String(i===0?5001:5000)}}));
  const table=new AddressLookupTableAccount({key:pk('lookup'),state:{deactivationSlot:18446744073709551615n,lastExtendedSlot:100,lastExtendedSlotStartIndex:0,addresses:staticSaleAddresses(program)}});
  const instructions=[first,second].flatMap(x=>Transaction.from(Buffer.from(x.base64,'base64')).instructions);
  if(opts.extra)instructions.push(SystemProgram.transfer({fromPubkey:seller,toPubkey:pk('extra'),lamports:1}));
  const message=new TransactionMessage({payerKey:seller,recentBlockhash:blockhash,instructions}).compileToV0Message([table]);
  const tx=new VersionedTransaction(message);
  const buffer=Buffer.alloc(56+32*table.state.addresses.length);
  buffer.writeUInt32LE(1,0);buffer.writeBigUInt64LE(table.state.deactivationSlot,4);buffer.writeBigUInt64LE(BigInt(table.state.lastExtendedSlot),12);
  table.state.addresses.forEach((v,i)=>v.toBuffer().copy(buffer,56+32*i));
  const rpc={getGenesisHash:async()=> 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',getAccountInfoAndContext:async()=>({context:{slot:101},value:{owner:AddressLookupTableProgram.programId,data:buffer}})} as any;
  const draft={cluster:'devnet' as const,wallet:seller.toBase58(),programId:program.toBase58(),transactions:[],
    packet:{base64:Buffer.from(tx.serialize()).toString('base64'),blockhash,lastValidBlockHeight:555,lookupTable:table.key.toBase58(),networkFeeLamports:'10001',items},
    remaining:[{mint:row3.mint,source:row3.address}]};
  return {draft,tx,buffer,rpc,rows:[row,rs,row3]};
}
test('grouped v0 binds both sales to the frozen table and preserves exact unsent remainder',async()=>{
  function check(f:ReturnType<typeof groupedFixture>,cap=true){
    return inspectSaleDraft(f.draft,f.rows,seller.toBase58(),'devnet',f.rpc,cap,program.toBase58());
  }
  for(const sample of [groupedFixture(),groupedFixture({sameMint:true})]){
    const verified=await check(sample);
    assert.equal(verified.kind,'v0');assert.equal(verified.pairs.length,2);
    assert.equal(verified.terms.summary.networkFeeLamports,'10001');assert.deepEqual(verified.remaining,[row3]);
    assert.ok(verified.tx.serialize().length<=1232);
  }
  await assert.rejects(check(groupedFixture(),false));
  const reordered=groupedFixture();[reordered.draft.packet.items[0],reordered.draft.packet.items[1]]=[reordered.draft.packet.items[1],reordered.draft.packet.items[0]];
  await assert.rejects(check(reordered));
  const invalidTable=groupedFixture();invalidTable.buffer[56]^=1;await assert.rejects(check(invalidTable));
  const alteredCharges=groupedFixture();alteredCharges.draft.packet.items[0].summary.networkFeeLamports='5000';alteredCharges.draft.packet.items[1].summary.networkFeeLamports='5001';await assert.rejects(check(alteredCharges));
  await assert.rejects(check(groupedFixture({config:3n})));
  await assert.rejects(check(groupedFixture({extra:true})));
});
test('v0 signed bytes require cryptographic payer authentication and the identical reviewed message',async()=>{
  const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
  const payer=new PublicKey(new Uint8Array(await crypto.subtle.exportKey('raw',keys.publicKey)));
  const tx=new VersionedTransaction(new TransactionMessage({payerKey:payer,recentBlockhash:blockhash,instructions:[
    SystemProgram.transfer({fromPubkey:payer,toPubkey:pk('synthetic target'),lamports:1})
  ]}).compileToV0Message());
  const msg=tx.message.serialize();
  tx.signatures[0]=new Uint8Array(await crypto.subtle.sign('Ed25519',keys.privateKey,Uint8Array.from(msg)));
  await checkSignedV0(msg,tx,payer.toBase58());
  const fake=VersionedTransaction.deserialize(tx.serialize());fake.signatures[0][0]^=1;
  await assert.rejects(checkSignedV0(msg,fake,payer.toBase58()));
  const digest=new Uint8Array(msg);digest[10]^=1;
  await assert.rejects(checkSignedV0(digest,tx,payer.toBase58()));
});

test('vault purchase binds exact amount, price and buyer ATAs; permits no arbitrary instructions',async()=>{
  const vaultAuth=pda('vault');
  const ata=(owner:PublicKey)=>PublicKey.findProgramAddressSync([owner.toBuffer(),TOKEN.toBuffer(),mint.toBuffer()],ASSOCIATED)[0];
  const vault=ata(vaultAuth),buyer=ata(seller);
  const vaultRow={mint:mint.toBase58(),address:vault.toBase58(),tokenProgram:TOKEN.toBase58(),amount:'700',resaleAvailableAt:null};
  function makeResale(ataSetup=false,adjust?: (instruction:TransactionInstruction)=>void):ResaleOffer {
    const data=Buffer.alloc(24);
    createHash('sha256').update('global:resale').digest().copy(data,0,0,8);
    data.writeBigUInt64LE(1_000n,8);data.writeBigUInt64LE(700n,16);
    const keys=[pda('config'),pda('treasury'),vaultAuth,seller,mint,vault,buyer,TOKEN,SystemProgram.programId,activity(mint)];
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
  await assert.rejects(verify(makeResale(false,i=>{i.keys[9].pubkey=activity(pk('unrelated mint'));})));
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
      'solana:signTransaction':{supportedTransactionVersions:['legacy',0],signTransaction:async(...items:any[])=>{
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
  assert.equal(adapter.supportsV0,true);
  const v0=await adapter.signVersionedTransaction!(groupedFixture().tx);
  assert.equal(v0.version,0);assert.equal(sign,2);
  let cleared=0;const change=()=>cleared++;
  adapter.on!('disconnect',change);adapter.on!('accountChanged',change);
  active=[];listener({accounts:[]});
  assert.equal(cleared,1);assert.equal(adapter.publicKey,null);
  await assert.rejects(adapter.signTransaction(tx));assert.equal(sign,2);
  adapter.off!('disconnect',change);adapter.off!('accountChanged',change);assert.equal(released,1);
});

test('31 December countdown uses UTC calendar days',async()=>{
  const {daysUntilYearEnd}=await import('../ui/model.ts');
  assert.equal(daysUntilYearEnd(new Date('2026-12-10T23:59:59Z')),21);
  assert.equal(daysUntilYearEnd(new Date('2026-12-30T00:00:00Z')),1);
  assert.equal(daysUntilYearEnd(new Date('2026-12-31T23:59:59Z')),0);
});
