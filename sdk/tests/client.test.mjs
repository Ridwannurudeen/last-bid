import assert from 'node:assert/strict';
import test from 'node:test';
import {SystemProgram} from '@solana/web3.js';
import {createLastBidClient,LastBidError} from '@last-bid/sdk';
import {hash} from '../../src/core.ts';
import {address,finalizedRows,holding,seedReview,seededClient,withApi} from './fixtures.mjs';

const failure=(code,status)=>error=>error instanceof LastBidError&&error.code===code&&error.status===status;
const sig='2'.repeat(88);

test('mainnet pagination preserves unknown and exact raw amounts, with no sale review request',async()=>{
  const wallet=address().toBase58(),mint=address(),sources=[address(),address()].sort((a,b)=>a.toBase58()<b.toBase58()?-1:1);
  const [first,second]=sources.map(source=>({...holding(source,mint),status:'unknown',amount:'18446744073709551615',evidenceHash:'ab'.repeat(32)}));
  const client=withApi((url,init)=>{
    assert.equal(url.pathname,'/api/scan');
    assert.equal(init.method,'GET');
    assert.equal(url.searchParams.get('wallet'),wallet);
    const cursor=url.searchParams.get('cursor');
    assert(cursor===null||cursor===first.address);
    return Response.json({wallet,mode:'mainnet-readonly',tokenAccounts:2,scanned:1,complete:false,
      rows:cursor?[second]:[first],notes:[],nextCursor:cursor?null:first.address});
  });
  const page=await client.scanWallet({wallet});
  assert.equal(page.rows[0].status,'unknown');
  assert.equal(page.rows[0].amount,'18446744073709551615');
  assert.deepEqual((await client.scanWallet({wallet,cursor:page.nextCursor})).rows,[second]);
});

test('devnet reads fixture mode and refuses a cursor, cross-cluster response, or novel status',async()=>{
  const {request}=seedReview();
  const {wallet,assets}=request;
  const body={wallet,mode:'devnet',rows:assets,notes:['Test fixtures only'],tokenAccounts:3,scanned:3};
  const client=withApi(url=>{
    assert.equal(url.pathname,'/api/devnet');
    return Response.json(body);
  });
  assert.deepEqual(await client.scanWallet({wallet,cluster:'devnet'}),body);
  await assert.rejects(client.scanWallet({wallet,cluster:'devnet',cursor:assets[0].address}),TypeError);
  body.rows[0].status='maybe';
  await assert.rejects(client.scanWallet({wallet,cluster:'devnet'}),failure('invalid-response',200));
  body.rows[0].status='eligible';
  body.mode='mainnet-readonly';
  await assert.rejects(client.scanWallet({wallet,cluster:'devnet'}),failure('invalid-response',200));
});

test('evidence uses the server canonical hash with nested order, UTF-8, numeric keys, and arrays',async()=>{
  const preserved={schema:'last-bid-evidence/1',mode:'devnet-fixture',wallet:'So11111111111111111111111111111111111111112',
    mint:'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',source:'11111111111111111111111111111111',amount:'42',
    extras:{'10':0,'2':9,a:[true,null,{z:'e',a:1e-8}],Z:'a\nb'}};
  const originalHash='2e54332e7eb821927eec4212b9541ac44c0df121c50690aecd54d9a109557519';
  assert.equal(hash(preserved),originalHash);
  assert.deepEqual(await withApi(()=>Response.json(preserved)).getEvidence(originalHash),preserved);
  const nonFinite=JSON.stringify({...preserved,number:'replaceable'}).replace('"replaceable"','1e309');
  await assert.rejects(withApi(()=>new Response(nonFinite)).getEvidence(originalHash),failure('invalid-response',200));
  const fixture=seedReview();
  const approved=[...fixture.archive.values()][0];
  const proof={...approved,extras:{'10':0,'2':9,a:[true,null,{z:'é 🪙',a:1e-8}],Z:'a\nb'}};
  const canonicalHash=hash(proof);
  const reordered=Object.fromEntries(Object.entries(proof).reverse());
  const client=withApi(url=>{
    assert.equal(url.pathname,'/api/evidence/'+canonicalHash);
    return new Response(JSON.stringify(reordered,null,2));
  });
  assert.deepEqual(await client.getEvidence(canonicalHash),proof);
  reordered.extras.Z='tampered';
  await assert.rejects(client.getEvidence(canonicalHash),failure('invalid-response',200));
  await assert.rejects(client.getEvidence(canonicalHash.toUpperCase()),TypeError);
});

test('legacy review pins a program, verifies archived scope, retains the exact remainder and leaves payer unsigned',async()=>{
  const fixture=seedReview();
  const result=await seededClient(fixture).reviewSale(fixture.request);
  assert.equal(result.kind,'legacy');
  assert.equal(result.transaction.signature,null);
  assert.equal(result.transaction.serialize({requireAllSignatures:false,verifySignatures:false}).toString('base64'),fixture.base64);
  assert.equal(result.items[0].source,fixture.request.assets[0].address);
  assert.equal(result.items[0].evidence.marketChecked,false);
  assert.deepEqual(result.remaining,fixture.request.assets.slice(1));
});

test('v0 review independently verifies the frozen table and shares the network fee across exact ordered sources',async()=>{
  const fixture=seedReview({grouped:true,network:'mainnet-beta'});
  const result=await seededClient(fixture).reviewSale(fixture.request);
  assert.equal(result.kind,'v0');
  assert.equal(result.transaction.version,0);
  assert.deepEqual(result.transaction.signatures,[new Uint8Array(64)]);
  assert.equal(Buffer.from(result.transaction.serialize()).toString('base64'),fixture.base64);
  assert.deepEqual(result.items.map(item=>item.summary.networkFeeLamports),['5001','5000']);
  assert.deepEqual(result.items.map(item=>item.source),fixture.request.assets.slice(0,2).map(asset=>asset.address));
  assert.equal(result.items[1].evidence.purchaseChecked,true);
  assert.deepEqual(result.remaining,fixture.request.assets.slice(2));
});

test('review rejects mutated instructions, expiry, altered source amount, other program or cluster, and failed simulation',async()=>{
  const fixture=seedReview();
  const client=seededClient(fixture);
  await assert.rejects(client.reviewSale({...fixture.request,programId:address().toBase58()}),failure('review-failed',undefined));
  fixture.request.assets[0].amount='41';
  await assert.rejects(client.reviewSale(fixture.request),failure('review-failed',undefined));
  fixture.request.assets[0].amount='42';
  fixture.connection.getGenesisHash=async()=> 'wrong cluster';
  await assert.rejects(client.reviewSale(fixture.request),failure('review-failed',undefined));
  const failed=seedReview();
  failed.connection.simulateTransaction=async()=>({value:{err:'simulated failure'}});
  await assert.rejects(seededClient(failed).reviewSale(failed.request),failure('review-failed',undefined));
  const expired=seedReview({seconds:-15});
  await assert.rejects(seededClient(expired).reviewSale(expired.request),failure('review-failed',undefined));
  const mutated=seedReview({changeWire:ix=>ix.push(SystemProgram.transfer({fromPubkey:address(),toPubkey:address(),lamports:1}))});
  await assert.rejects(seededClient(mutated).reviewSale(mutated.request),failure('review-failed',undefined));
});

test('a valid hash does not excuse a different archived sale or testnet market flags',async()=>{
  for(const changeEvidence of [proof=>{proof.amount='41';},proof=>{proof.purchaseChecked=false;}]){
    const fixture=seedReview({network:'mainnet-beta',changeEvidence});
    await assert.rejects(seededClient(fixture).reviewSale(fixture.request),failure('invalid-response',undefined));
  }
});

test('receipt queries distinguish pending, exact finalized, and malformed or conflicting responses',async()=>{
  const fixture=seedReview({grouped:true});
  const review=await seededClient(fixture).reviewSale(fixture.request);
  const query={signature:sig,cluster:'devnet',wallet:review.wallet,transactionNetworkFeeLamports:review.transactionNetworkFeeLamports};
  const entries=finalizedRows(review.items,query);
  let response=()=>Response.json({status:'pending'},{status:202});
  const client=withApi((url,init)=>{
    assert.equal(url.pathname,'/api/receipt');
    assert.equal(url.searchParams.get('cluster'),'devnet');
    assert.equal(url.searchParams.get('signature'),sig);
    assert.equal(init.method,'GET');
    return response(url);
  });
  const input={signature:sig,cluster:'devnet',review};
  assert.deepEqual(await client.getReceipt(input),{status:'pending'});
  response=()=>Response.json({signature:sig,cluster:'devnet',receipts:entries});
  assert.deepEqual(await client.getReceipt(input),{status:'finalized',receipts:entries});
  response=url=>Response.json(entries.find(entry=>entry.source===url.searchParams.get('source')));
  assert.deepEqual(await client.getReceipt({...input,source:entries[1].source}),{status:'finalized',receipts:[entries[1]]});
  response=()=>Response.json({status:'pending',receipts:entries},{status:202});
  await assert.rejects(client.getReceipt(input),failure('invalid-response',202));
  response=()=>Response.json({status:'pending'});
  await assert.rejects(client.getReceipt(input),failure('invalid-response',200));
  response=()=>Response.json({signature:sig,cluster:'devnet',receipts:[entries[0],{...entries[1],transactionNetworkFeeLamports:'10002'}]});
  await assert.rejects(client.getReceipt(input),failure('invalid-response',200));
  response=()=>Response.json({signature:sig,cluster:'devnet',receipts:[entries[0],{...entries[1],amount:'43'}]});
  await assert.rejects(client.getReceipt(input),failure('invalid-response',200));
  response=()=>Response.json({error:'No sale for this source in the finalized packet.'},{status:404});
  await assert.rejects(client.getReceipt(input),failure('http',404));
  response=()=>Response.json({receipt:entries[0]},{status:206});
  await assert.rejects(client.getReceipt(input),failure('invalid-response',206));
  await assert.rejects(client.getReceipt({...input,signature:'2'.repeat(64)}),TypeError);
});

test('HTTP refusal is surfaced exactly once, with abort reason and non-JSON success kept distinct',async()=>{
  const fixture=seedReview();
  let calls=0;
  const client=seededClient(fixture,()=>{
    calls++;
    return Response.json({error:'Sales unavailable.'},{status:503});
  });
  await assert.rejects(client.reviewSale(fixture.request),failure('http',503));
  assert.equal(calls,1);
  const aborted=AbortSignal.abort(new Error('caller cancelled'));
  await assert.rejects(client.reviewSale({...fixture.request,signal:aborted}),{message:'caller cancelled'});
  assert.equal(calls,1);
  await assert.rejects(withApi(()=>new Response('not-json')).scanWallet({wallet:fixture.request.wallet}),failure('invalid-response',200));
  await assert.rejects(withApi(()=>{throw Error('network failed');}).scanWallet({wallet:fixture.request.wallet}),failure('transport',undefined));
  assert.throws(()=>createLastBidClient({baseUrl:'https://example.test/other'}),TypeError);
  assert.throws(()=>createLastBidClient({baseUrl:'http://example.test'}),TypeError);
});
