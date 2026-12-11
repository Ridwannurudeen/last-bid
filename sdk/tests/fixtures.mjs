import assert from 'node:assert/strict';
import {AddressLookupTableAccount,AddressLookupTableProgram,Keypair,Transaction,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {createLastBidClient} from '@last-bid/sdk';
import {CONFIG_SIZE,CONFIG_VERSION_OFFSET} from '../../src/chain-layout.ts';
import {hash,TOKEN} from '../../src/core.ts';
import {instructions,pda} from '../../web/lib/server/abi.ts';
import {staticSaleAddresses} from '../../web/lib/static-lookup.ts';

const origin='http://127.0.0.1:3000';
const genesis={devnet:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG','mainnet-beta':'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'};
export const address=()=>Keypair.generate().publicKey;
const check={kind:'unknown'};
export const holding=(address,mint)=>({address:address.toBase58(),mint:mint.toBase58(),amount:'42',decimals:4,
  status:'eligible',transfer:{kind:'ok'},quote:check,pools:check,trades:check,purchase:check,costMicros:null,evidenceHash:null});

export function withApi(handle){
  return createLastBidClient({baseUrl:origin,fetch:async(url,init)=>{
    assert.equal(url.origin,origin);
    assert.equal(init.redirect,'error');
    assert.equal(init.credentials,'omit');
    assert.equal(init.cache,'no-store');
    return handle(url,init);
  }});
}

export function seedReview({network='devnet',grouped=false,changeEvidence,changeWire,fee='5000',seconds=120}={}){
  const payer=address(),program=address(),mint=address(),oracle=Keypair.generate(),lookup=address(),blockhash=address().toBase58();
  const wallet=payer.toBase58(),programId=program.toBase58(),sources=[address(),address(),address()];
  const assets=sources.map(s=>holding(s,mint)),expiresAt=String(Math.floor(Date.now()/1000)+seconds),configVersion='5';
  const totalFee=grouped?10001:Number(fee),included=assets.slice(0,grouped?2:1),archive=new Map();
  const token=staticSaleAddresses(program)[3];
  const pairs=included.map((row,i)=>{
    const identity={wallet,mint:row.mint,source:row.address,amount:row.amount};
    const summary={priceLamports:'25000',feeLamports:'1200',rentRefundLamports:'1488440',networkFeeLamports:grouped?(i===0?'5001':'5000'):fee};
    const mainnet=network==='mainnet-beta';
    const evidence={schema:'last-bid-evidence/1',mode:mainnet?'mainnet-readonly':'devnet-fixture',cluster:network,
      programId,stage:'approved-unsigned',...identity,decimals:4,tokenProgram:TOKEN,...summary,configVersion,expiresAt,
      marketChecked:mainnet,purchaseChecked:mainnet};
    changeEvidence?.(evidence);
    const evidenceHash=hash(evidence);
    archive.set(evidenceHash,evidence);
    return {offer:{base64:'',blockhash,lastValidBlockHeight:200,source:identity.source,mint:identity.mint,
      amount:identity.amount,evidenceHash,summary,configVersion},ix:instructions({program,seller:payer,source:sources[i],mint,token,
      amount:42n,expiry:BigInt(expiresAt),price:25000n,feeBound:1200n,configVersion:5n,evidenceHash},oracle.secretKey)};
  });
  const lutAddresses=staticSaleAddresses(program);
  const state={deactivationSlot:(1n<<64n)-1n,lastExtendedSlot:1,lastExtendedSlotStartIndex:0,addresses:lutAddresses};
  const table=new AddressLookupTableAccount({key:lookup,state});
  const lut=Buffer.alloc(56+lutAddresses.length*32);
  lut.writeUInt32LE(1);lut.writeBigUInt64LE(state.deactivationSlot,4);lut.writeBigUInt64LE(1n,12);
  lutAddresses.forEach((key,i)=>key.toBuffer().copy(lut,56+32*i));
  const ix=pairs.flatMap(pair=>pair.ix);
  changeWire?.(ix);
  const tx=grouped?new VersionedTransaction(new TransactionMessage({payerKey:payer,recentBlockhash:blockhash,instructions:ix}).compileToV0Message([table])):
    new Transaction({feePayer:payer,blockhash,lastValidBlockHeight:200}).add(...ix);
  const base64=Buffer.from(tx.serialize({requireAllSignatures:false,verifySignatures:false})).toString('base64');
  const wire={cluster:network,programId,wallet,transactions:grouped?[]:[{...pairs[0].offer,base64}],
    remaining:assets.slice(included.length).map(row=>({mint:row.mint,source:row.address})),...(grouped?{packet:{base64,blockhash,lastValidBlockHeight:200,
      lookupTable:lookup.toBase58(),networkFeeLamports:String(totalFee),items:pairs.map(pair=>pair.offer)}}:{})};
  const config=Buffer.alloc(CONFIG_SIZE);
  config.writeBigUInt64LE(5n,CONFIG_VERSION_OFFSET);
  const account=Buffer.alloc(165);
  mint.toBuffer().copy(account,0);payer.toBuffer().copy(account,32);account.writeBigUInt64LE(42n,64);account[108]=1;
  const connection={
    getGenesisHash:async()=>genesis[network],
    isBlockhashValid:async()=>({value:true}),
    getFeeForMessage:async()=>({value:totalFee}),
    getAccountInfoAndContext:async key=>{
      assert.equal(key.toBase58(),lookup.toBase58());
      return {context:{slot:2},value:{owner:AddressLookupTableProgram.programId,data:lut}};
    },
    getAccountInfo:async key=>key.toBase58()===pda(program,'config').toBase58()?{owner:program,data:config}:
      {owner:token,data:account,lamports:1488440},
    simulateTransaction:async()=>({value:{err:null}}),
  };
  const request={wallet,cluster:network,programId,rpc:connection,assets,versioned:grouped};
  return {request,wire,archive,connection,base64};
}

export function seededClient(fixture,reviewResponse){
  return withApi((url,init)=>{
    if(url.pathname==='/api/sell-tx'){
      const {cluster,wallet,versioned,assets}=fixture.request;
      assert.equal(init.method,'POST');
      assert.deepEqual(JSON.parse(init.body),{cluster,wallet,versioned,assets:assets.map(a=>({mint:a.mint,source:a.address}))});
      return reviewResponse?.()??Response.json(fixture.wire);
    }
    const prefix='/api/evidence/';
    assert.equal(init.method,'GET');
    assert(url.pathname.startsWith(prefix),url.pathname);
    return Response.json(fixture.archive.get(url.pathname.slice(prefix.length)));
  });
}

export function finalizedRows(offers,query){
  return offers.map(({mint,source,amount,evidenceHash,summary},i)=>{
    const fee=BigInt(summary.feeLamports)-1n;
    const before=BigInt(summary.priceLamports)+BigInt(summary.rentRefundLamports)-fee;
    return {wallet:query.wallet,cluster:query.cluster,signature:query.signature,mint,source,amount,evidenceHash,...summary,
      feeLamports:String(fee),netBeforeNetworkFeeLamports:String(before),netLamports:String(before-BigInt(summary.networkFeeLamports)),
      soldAt:'2026-12-10T00:00:00.000Z',slot:'123',saleId:String(5+i),vaultRentLamports:'0',
      ...(offers.length===2?{transactionNetworkFeeLamports:query.transactionNetworkFeeLamports}:{})};
  });
}
