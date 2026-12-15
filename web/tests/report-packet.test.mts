import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {PublicKey,TransactionMessage,VersionedTransaction} from '@solana/web3.js';
import {hash,USDC} from '../../src/core.ts';
import {reportHandler} from '../lib/server/report-handler.ts';
import {MarketSources} from '../lib/server/report-sources.ts';
import {boundedBody} from '../lib/server/market.ts';
import type {BurnReceipt,ExitReceipt} from '../../src/report.ts';

const wallet='11111111111111111111111111111111';
const mint='So11111111111111111111111111111111111111112';
const signature=(index:number)=>'2'.repeat(87)+'123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[index];
const signatures=Array.from({length:50},(_,i)=>signature(i));
const at='2026-12-31T23:59:00.000Z';
const ref={at,priceMicros:'100000000',url:'https://pro-api.coingecko.com/api/v3/coins/solana/market_chart/range'};
const maxBasis={micros:'18446744073709551615',currency:'usd',acquiredAt:'2026-12-31'};
const userBasis=Object.fromEntries(signatures.map(s=>[s,maxBasis]));
const specs={cluster:'mainnet-beta',signatures,currency:'usd',useEstimate:true,userBasis};

function receipt(value:string):ExitReceipt{
  return {kind:'jupiter-exit',cluster:'mainnet-beta',signature:value,swapSignature:'3'+value.slice(1),wallet,source:wallet,
    mint,amount:'22308083',decimals:6,evidenceHash:'b'.repeat(64),netSolChangeLamports:'7291083',
    swap:{at,feeLamports:'81895',solChangeLamports:'5256803',proceedsLamports:'5338698',
      otherRefundLamports:'0',otherRefundPump:false,otherDepositLamports:'0'},
    close:{at:'2027-01-01T00:01:00.000Z',feeLamports:'5000',solChangeLamports:'2034280',sourceDepositLamports:'2039280'}};
}

function handler(read=async (s:string)=>receipt(s)){
  return reportHandler({getEvidence:async()=>null,exits:{read,durable:()=>false},
    newMarket:()=>Object.assign(new MarketSources(),{settle:async()=>ref,walletEstimate:async()=>null})});
}
const request=(body:unknown)=>new Request('http://localhost/api/report',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
});
const formats=['json','csv','pdf','8949-csv','8949-pdf'] as const;

function historicalBurns({independent=false,confirmed=false,replacement}: {
  independent?:boolean;confirmed?:boolean;replacement?:'indexed burn'|'unindexed burn';
}={}){
  const purchase={tx_hash:signature(3),tx_from_address:wallet,from_token_address:USDC,to_token_address:mint,
    from_token_amount:'2',to_token_amount:'1',block_timestamp:'2024-01-01T12:00:00.000Z',
    block_number:100,is_anomalous:false,volume_in_usd:'2'};
  const trades=[purchase,
    {...purchase,tx_hash:signature(4),
      from_token_amount:'9',block_timestamp:'2024-12-01T12:00:00.000Z',block_number:200,volume_in_usd:'9'}];
  const burns:BurnReceipt[]=[independent?'2024-01-10':'2024-12-10','2024-12-20'].map((date,i)=>({
    kind:'last-bid-burn',cluster:'mainnet-beta',signature:signatures[i],wallet,mint,source:i===0?wallet:mint,
    amount:'1000',decimals:3,evidenceHash:hash(signatures[i]),depositReturnedLamports:'2039280',netSolChangeLamports:'2034280',
    burn:{at:date+'T12:00:00.000Z',feeLamports:'5000',solChangeLamports:'2034280'},
  }));
  if(replacement){
    trades.push({...purchase,tx_hash:signature(5),block_timestamp:'2024-12-15T12:00:00.000Z',
      block_number:400,from_token_amount:'7',volume_in_usd:'7'});
    if(replacement==='indexed burn')trades.push({...purchase,tx_hash:burns[0].signature,
      from_token_address:mint,to_token_address:USDC,from_token_amount:'1',block_timestamp:burns[0].burn.at!,block_number:300});
  }
  const order={schema:'last-bid-burn/1',mode:'mainnet-readonly',wallet,mint,source:burns[1].source,amount:burns[1].amount,
    costBasis:{confirmedPurchase:{sourceAccount:burns[1].source,amount:burns[1].amount,usdMicros:'9000000',signature:trades[1].tx_hash}}};
  if(confirmed)burns[1].evidenceHash=hash(order);
  return reportHandler({getEvidence:async id=>confirmed&&id===burns[1].evidenceHash?order:null,
    exits:{read:async s=>burns.find(r=>r.signature===s)!,durable:()=>confirmed},
    newMarket:()=>new MarketSources('fixture-key',async url=>{
      const u=new URL(url);
      if(u.pathname.endsWith('/trades')){
        const from=Number(u.searchParams.get('from'))*1000,to=Number(u.searchParams.get('to'))*1000+999;
        const rows=trades.filter(x=>{const at=Date.parse(x.block_timestamp);return at>=from&&at<=to;});
        return Response.json({data:rows.map(attributes=>({attributes})),meta:{next_cursor:null}});
      }
      return Response.json({});
    },async()=>true),
  });
}

for(const reverse of [false,true]){
  test(`a single observed purchase cannot supply two burns (${reverse?'reversed':'original'} order)`,async()=>{
    const selected=signatures.slice(0,2);
    if(reverse)selected.reverse();
    const response=await historicalBurns()(request({cluster:'mainnet-beta',signatures:selected,useEstimate:true,includeDownloads:true}));
    assert.equal(response.status,200);
    const {records,downloads}=await response.json();
    assert.deepEqual(records.map((row:{receipt:{signature:string}})=>row.receipt.signature),selected);
    const early=records[reverse?1:0].fiat,late=records[reverse?0:1].fiat;
    assert.equal(early.basis.valueMicros,'9000000');
    assert.equal(early.basis.acquiredAt,'2024-12-01');
    assert.equal(early.gainLossBeforeFeesMicros,'-9000000');
    assert.equal(late.basis.status,'unknown');
    assert.equal(late.basis.valueMicros,null);
    assert.equal(late.gainLossBeforeFeesMicros,null);
    assert.match(downloads['8949-csv'],/"TOTAL \(2 disposals\)","","","0\.000000","","","",/);
    const pdf=Buffer.from(downloads['8949-pdf'],'base64').toString('ascii');
    assert.match(pdf,/Cost or other basis: incomplete/);
    assert.match(pdf,/Gain or .* before fees: incomplete/);
  });
}

test('distinct purchases from non-overlapping wallet histories retain both estimates',async()=>{
  const response=await historicalBurns({independent:true})(request({cluster:'mainnet-beta',signatures:signatures.slice(0,2),useEstimate:true,includeDownloads:true}));
  assert.equal(response.status,200);
  const {records,downloads}=await response.json();
  assert.equal(records[0].fiat.basis.valueMicros,'2000000');
  assert.equal(records[1].fiat.basis.valueMicros,'9000000');
  assert.match(downloads['8949-csv'],/"TOTAL \(2 disposals\)","","","0\.000000","11\.000000","","-11\.000000",/);
  const pdf=Buffer.from(downloads['8949-pdf'],'base64').toString('ascii');
  assert.match(pdf,/Cost or other basis: 11\.000000 USD/);
  assert.match(pdf,/Gain or .* before fees: -11\.000000 USD/);
});

test('an earlier receipt consumes basis once whether or not the provider saw it',async()=>{
  for(const replacement of ['indexed burn','unindexed burn'] as const){
    const response=await historicalBurns({replacement})(request({
      cluster:'mainnet-beta',signatures:signatures.slice(0,2),useEstimate:true,
    }));
    assert.equal(response.status,200);
    const {records}=await response.json();
    assert.equal(records[0].fiat.basis.valueMicros,'9000000',replacement);
    assert.equal(records[1].fiat.basis.valueMicros,'7000000',replacement);
  }
});

test('entered and confirmed basis keep priority in a packet with overlapping purchase history',async()=>{
  const selected=signatures.slice(0,2);
  const body={cluster:'mainnet-beta',signatures:selected,useEstimate:true};
  const entered={micros:'2000000',currency:'usd',acquiredAt:'2024-01-01'};
  for(const [options,userBasis,expected] of [
    [{},{[selected[0]]:entered},['entered by you','unknown']],
    [{confirmed:true},{[selected[1]]:entered},['unknown','confirmed']],
  ] as const){
    const response=await historicalBurns(options)(request({...body,userBasis}));
    assert.equal(response.status,200);
    const {records}=await response.json();
    assert.deepEqual(records.map((r:{fiat:{basis:{status:string}}})=>r.fiat.basis.status),expected);
  }
  const response=await historicalBurns()(request({...body,useEstimate:false}));
  assert.equal(response.status,200);
  const {records}=await response.json();
  assert.ok(records.every((r:{fiat:{basis:{valueMicros:null}}})=>r.fiat.basis.valueMicros===null));
});

test('a full wallet-year packet keeps incomplete search coverage in every download',async()=>{
  const walletHistory={wallet,year:2026,scannedSignatures:10_000,pagesScanned:10,truncated:true,
    truncatedReason:'Stopped at 50 records (the packet limit). Export these or paste remaining signatures manually. 50 receipt candidates could not be verified for this year.',
    unresolvedCandidates:signatures.map(s=>({signature:'4'+s.slice(1),reason:'missing-disposal-time'}))};
  const body={...specs,userBasis:signatures.map(()=>maxBasis),walletHistory,includeDownloads:true};
  assert.ok(Buffer.byteLength(JSON.stringify(body))<=16*1024);
  const handle=handler();
  const response=await handle(request(body));
  assert.equal(response.status,200);
  const {records,downloads,walletHistory:coverage}=await response.json();
  assert.deepEqual(coverage,walletHistory);
  assert.ok(records.every((row:{fiat:{basis:{valueMicros:string}}})=>row.fiat.basis.valueMicros===maxBasis.micros));
  for(const format of formats.filter(f=>f!=='json')){
    const content=format.endsWith('pdf')?Buffer.from(downloads[format],'base64').toString('ascii'):downloads[format];
    assert.match(content,/Wallet history search/);
    assert.match(content,/Stopped at 50 records/);
    for(const {signature} of walletHistory.unresolvedCandidates)assert.ok(content.includes(signature),format);
    assert.match(content,/disposal time unavailable/i);
  }
  for(const format of formats){
    const standalone=await handle(request({...body,includeDownloads:false,format}));
    assert.equal(standalone.status,200,format);
    if(format==='json')assert.deepEqual((await standalone.json()).walletHistory,walletHistory);
    else assert.equal(await standalone.text(),format.endsWith('pdf')?Buffer.from(downloads[format],'base64').toString('ascii'):downloads[format]);
  }
});

test('report builds and downloads 50 distinct valid maximum-length records with entered basis in all formats',async()=>{
  const handle=handler();
  for(const format of formats){
    const body={...specs,format};
    assert.ok(Buffer.byteLength(JSON.stringify(body))>4096);
    const response=await handle(request(body));
    assert.equal(response.status,200,format);
    assert.match(response.headers.get('content-disposition')??'',/^attachment;/);
    const content=await response.text();
    if(format==='json'){
      const data=JSON.parse(content);
      assert.equal(data.totals.records,50);
      assert.equal(data.records[0].fiat.values.proceeds.valueMicros,'533869');
      assert.deepEqual(data.records.map((record:{receipt:{signature:string}})=>record.receipt.signature),signatures);
      assert.ok(data.records.every((row:{fiat:{basis:{status:string;valueMicros:string}}})=>
        row.fiat.basis.status==='entered by you'&&row.fiat.basis.valueMicros===maxBasis.micros));
    }else{
      assert.match(content,/18446744073709\.551615/);
      for(const sig of signatures)assert.ok(content.includes(sig),format+' omits '+sig);
      if(format.endsWith('pdf'))assert.ok(content.startsWith('%PDF-1.'));
    }
  }
});

test('preview and every download are produced from a single verified calculation',async()=>{
  let reads=0;
  const handle=handler(async s=>{reads++;return receipt(s);});
  const body={...specs,signatures:[signatures[0]],userBasis:{[signatures[0]]:maxBasis},format:'json'};
  const response=await handle(request({...body,includeDownloads:true}));
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control')??'',/private, no-store/);
  const {downloads,...preview}=await response.json();
  assert.equal(reads,1);
  assert.equal(preview.records[0].fiat.basis.valueMicros,maxBasis.micros);
  for(const format of formats.filter(f=>f!=='json')){
    const payload=downloads[format];
    assert.equal(typeof payload,'string',format);
    const standalone=await (await handle(request({...body,format}))).text();
    assert.equal(format.endsWith('pdf')?Buffer.from(payload,'base64').toString('utf8'):payload,standalone,format);
  }
});

test('request limits reject 51 records and keep other routes at 4096 bytes',async()=>{
  let reads=0;
  const handle=handler(async s=>{reads++;return receipt(s);});
  assert.equal((await handle(request({...specs,signatures:[...signatures,signature(50)]}))).status,400);
  assert.equal(reads,0);
  assert.equal(await boundedBody(request({...specs,format:'json'})),null);
  assert.equal((await handle(request({...specs,padding:'x'.repeat(16384)}))).status,400);
  assert.equal(reads,0);
});

test('a repeated observation of the same disposal is rejected before pricing even for different sources',async()=>{
  const handle=handler(async s=>({...receipt(s),source:s===signatures[0]?wallet:mint,swapSignature:'4'.repeat(88)}));
  const response=await handle(request({...specs,signatures:signatures.slice(0,2),userBasis:{}}));
  assert.equal(response.status,409);
  assert.match((await response.json()).error,/same disposal/i);
});

test('GET does not accept entered basis in a query string',async()=>{
  const url=new URL('http://localhost/api/report');
  url.search=new URLSearchParams({cluster:'mainnet-beta',signature:signatures[0],basis:JSON.stringify(userBasis)});
  const response=await handler()(new Request(url));
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/POST/);
});

test('HTTP rejects impossible and later entered dates and ignores entries outside the selected packet',async()=>{
  const handle=handler();
  for(const acquiredAt of ['2026-02-30','2027-01-01','yesterday']){
    const response=await handle(request({...specs,signatures:signatures.slice(0,1),
      userBasis:{[signatures[0]]:{...maxBasis,acquiredAt}}}));
    assert.equal(response.status,400,acquiredAt);
    assert.match((await response.json()).error,/acquisition date/i);
  }
  const response=await handle(request({...specs,signatures:signatures.slice(0,1),
    userBasis:{[signatures[1]]:{...maxBasis,acquiredAt:'2027-01-01'}}}));
  assert.equal(response.status,200);
  const data=await response.json();
  assert.equal(data.records[0].fiat.basis.status,'unknown');
});

test('comprehensive CSV credits CoinGecko even if both reference prices are unknown',async()=>{
  const handle=handler(async s=>{
    const record=receipt(s);
    return {...record,swap:{...record.swap,at:null},close:{...record.close,at:null}};
  });
  const response=await handle(request({...specs,signatures:[signatures[0]],userBasis:{},format:'csv'}));
  assert.equal(response.status,200);
  assert.match(await response.text(),/Price data by CoinGecko API[^\r\n]*https:\/\/www\.coingecko\.com\/en\/api/);
});

test('reports distinguish a matching archive from finalized Jupiter message evidence and sale proceeds',async()=>{
  const message=(recentBlockhash:string)=>new TransactionMessage({
    payerKey:new PublicKey(wallet),recentBlockhash,instructions:[],
  }).compileToV0Message();
  const expected=message(wallet),different=message(mint);
  const messageHash=createHash('sha256').update(expected.serialize()).digest('hex');
  const order={schema:'last-bid-exit/1',mode:'mainnet-readonly',wallet,source:wallet,mint,
    amount:'22308083',quote:{venue:'jupiter',messageHash}};
  const record=receipt(signatures[0]);
  for(const [binding,proceedsLamports] of [
    ['different','5338698'],['unbound','5338698'],['matched','5338698'],['matched',null],['matched',undefined],
    ['unavailable','5338698'],
  ] as const){
    const archive=binding==='unbound'?{...order,quote:{venue:'jupiter'}}:order;
    let comparisons=0;
    const handle=reportHandler({
      getEvidence:async()=>archive,
      exits:{
        read:async()=>({...record,evidenceHash:hash(archive),swap:{...record.swap,proceedsLamports,
          otherDepositLamports:'0'},close:{...record.close,sourceDepositLamports:'2039280'}}),
        durable:()=>true,
        rpc:async(method:string,params:unknown[],signal:AbortSignal)=>{
          comparisons++;
          assert.equal(method,'getTransaction');
          assert.deepEqual(params,[record.swapSignature,{commitment:'finalized',maxSupportedTransactionVersion:0,encoding:'base64'}]);
          assert.ok(signal instanceof AbortSignal);
          if(binding==='unavailable')return null;
          const bytes=new VersionedTransaction(binding==='different'?different:expected).serialize();
          return {meta:{err:null},transaction:[Buffer.from(bytes).toString('base64'),'base64']};
        },
      },
      newMarket:()=>Object.assign(new MarketSources(),{settle:async()=>ref}),
    });
    const response=await handle(request({cluster:'mainnet-beta',signatures:[record.signature],includeDownloads:true}));
    assert.equal(response.status,200,binding);
    const {records:[row],downloads}=await response.json();
    assert.equal(row.evidenceState,'matched',binding);
    assert.deepEqual(row.evidence,archive,binding);
    assert.equal(row.orderMessageState,binding);
    assert.equal(comparisons,binding==='unbound'?0:1);
    const supported=typeof proceedsLamports==='string';
    assert.equal(row.fiat.values.proceeds.lamports,supported?proceedsLamports:null);
    assert.equal(row.fiat.values.proceeds.valueMicros,supported?'533869':null);
    assert.equal(row.label==='Jupiter sale (order evidence matched)',binding==='matched'&&supported);
    assert.match(downloads.csv,/Finalized order message/);
    assert.match(downloads.csv,new RegExp('"'+binding+'"'));
    assert.match(Buffer.from(downloads.pdf,'base64').toString(),new RegExp('Finalized order message: '+binding));
    assert.ok(downloads['8949-csv'].includes(supported?' (sale)':' (swap receipt)'));
    assert.ok(Buffer.from(downloads['8949-pdf'],'base64').toString().includes(supported?' \\(sale\\)':' \\(swap receipt\\)'));
  }
});

test('50 delayed archive reads use bounded parallelism and optional archive outages preserve receipts',async()=>{
  const evidenceIds=signatures.map((_,i)=>i.toString(16).padStart(64,'0'));
  let active=0,peak=0,reads=0;
  const transactionSignals:AbortSignal[]=[];
  const evidenceSignals:AbortSignal[]=[];
  const handle=reportHandler({
    exits:{
      read:async(s,signal:AbortSignal)=>{
        transactionSignals.push(signal);
        return {...receipt(s),evidenceHash:evidenceIds[signatures.indexOf(s)]};
      },
      durable:()=>true,
    },
    getEvidence:async(id,signal:AbortSignal)=>{
      reads++;
      evidenceSignals.push(signal);
      peak=Math.max(peak,++active);
      try{
        await delay(5);
        if(id===evidenceIds[0])throw Error('Archive unavailable.');
        return null;
      }finally{active--;}
    },
    newMarket:()=>Object.assign(new MarketSources(),{settle:async()=>null}),
  });
  const response=await handle(request({...specs,userBasis:{}}));
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(reads,50);
  assert.ok(peak>1&&peak<=8,`Maximum archive concurrency was ${peak}.`);
  assert.equal(new Set(transactionSignals).size,1);
  assert.ok(transactionSignals[0] instanceof AbortSignal);
  assert.equal(new Set(evidenceSignals).size,1);
  assert.ok(evidenceSignals[0] instanceof AbortSignal);
  assert.deepEqual(body.records.map((row:{receipt:{signature:string}})=>row.receipt.signature),signatures);
  assert.deepEqual(body.records.map((row:{evidenceState:string})=>row.evidenceState),
    ['unavailable',...evidenceIds.slice(1).map(()=> 'not-found')]);
});

test('the request budget cancels optional archive reads and leaves the verified record downloadable',async t=>{
  const timeout=AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal,'timeout',(ms:number)=>timeout(ms===14_000?20:ms));
  const signature=signatures[0];
  let cancelled=false;
  const handle=reportHandler({
    exits:{read:async s=>receipt(s),durable:()=>true},
    getEvidence:async(_id,signal:AbortSignal)=>{
      try { await delay(200,undefined,{signal}); }
      finally { cancelled=signal?.aborted===true; }
      return null;
    },
    newMarket:()=>Object.assign(new MarketSources(),{settle:async()=>null}),
  });
  const response=await handle(request({cluster:'mainnet-beta',signatures:[signature],includeDownloads:true}));
  assert.equal(response.status,200);
  assert.equal(cancelled,true);
  const body=await response.json();
  assert.equal(body.records[0].receipt.signature,signature);
  assert.equal(body.records[0].evidenceState,'unavailable');
  assert.ok(body.downloads.csv.includes(signature));
  assert.match(body.downloads.csv,/"Stored evidence copy",/);
  assert.match(body.downloads.csv,/"unavailable","unbound"/);
  assert.match(Buffer.from(body.downloads.pdf,'base64').toString('ascii'),/Stored evidence copy: unavailable/);
});

test('the optional deadline returns a packet even when an archive read ignores cancellation',{timeout:1000},async t=>{
  const timeout=AbortSignal.timeout.bind(AbortSignal);
  const deadline=new AbortController();
  t.mock.method(AbortSignal,'timeout',(ms:number)=>ms===14_000?deadline.signal:timeout(ms));
  const selected=signatures.slice(0,9);
  let reads=0;
  const handle=reportHandler({
    exits:{read:async s=>({...receipt(s),evidenceHash:hash(s)}),durable:()=>true},
    getEvidence:async()=>{
      if(++reads===1)return null;
      if(reads===8)setImmediate(()=>deadline.abort());
      return new Promise<never>(()=>{});
    },
    newMarket:()=>Object.assign(new MarketSources(),{settle:async()=>null}),
  });
  const guard=new AbortController();
  const response=await Promise.race([
    handle(request({cluster:'mainnet-beta',signatures:selected})),
    delay(500,null,{signal:guard.signal}),
  ]).finally(()=>guard.abort());
  assert.ok(response,'The report waited for a reader that ignored the deadline.');
  assert.equal(response.status,200);
  const {records}=await response.json();
  assert.equal(records.length,selected.length);
  assert.equal(records[0].evidenceState,'not-found');
  assert.ok(records.slice(1).every((row:{evidenceState:string})=>row.evidenceState==='unavailable'));
});

test('a program receipt exports an archive failure distinctly from a successful empty lookup',async()=>{
  const [signature,otherSignature]=signatures;
  const chain=(value:string)=>({signature:value,cluster:'devnet' as const,wallet,mint,source:wallet,amount:'1000',
    priceLamports:'10000',feeLamports:'0',rentRefundLamports:'0',networkFeeLamports:'5000',
    evidenceHash:hash(value),soldAt:at,slot:'100'});
  const handle=reportHandler({
    confirmedReceipt:async s=>chain(s),
    getEvidence:async id=>{
      if(id===hash(signature))throw Error('Evidence store unavailable.');
      return null;
    },
  });
  const body={cluster:'devnet',signatures:[signature,otherSignature]};
  const json=await handle(request(body));
  assert.equal(json.status,200);
  assert.deepEqual((await json.json()).records.map((row:{evidenceStatus:string})=>row.evidenceStatus),
    ['unavailable','missing or not verified']);
  const csv=await handle(request({...body,format:'csv'}));
  assert.equal(csv.status,200);
  assert.match(await csv.text(),/"Evidence status".*\r\n[^\r\n]*"unavailable"[^\r\n]*\r\n[^\r\n]*"missing or not verified"/);
  const pdf=await handle(request({...body,format:'pdf'}));
  assert.equal(pdf.status,200);
  assert.match(await pdf.text(),/Evidence status: unavailable[\s\S]*Evidence status: missing or not verified/);
});

test('unknown disposal times constrain acquisitions by the receipt date, then by today',async()=>{
  const signature=signatures[0],knownReceipt='2025-12-11T12:00:00.000Z';
  for(const receiptAt of [knownReceipt,null]){
    const handle=handler(async s=>{
      const record=receipt(s);
      return {...record,swap:{...record.swap,at:null},close:{...record.close,at:receiptAt}};
    });
    const acceptedDate=receiptAt?.slice(0,10)??new Date().toISOString().slice(0,10);
    for(const [acquiredAt,status] of [['2099-01-01',400],...(receiptAt?[['2025-12-12',400]] as const:[]),[acceptedDate,200]] as const){
      const response=await handle(request({cluster:'mainnet-beta',signatures:[signature],
        userBasis:{[signature]:{micros:'1000',currency:'usd',acquiredAt}}}));
      assert.equal(response.status,status,`${receiptAt}: ${acquiredAt}`);
      const data=await response.json();
      if(status===400)assert.equal(data.code,'invalid-acquisition-date');
      else{
        assert.equal(data.records[0].sale.at,null);
        assert.equal(data.records[0].receipt.at,receiptAt);
        assert.equal(data.records[0].fiat.basis.acquiredAt,acquiredAt);
        assert.match(data.statement,/disposal dates when available/i);
      }
    }
  }
});
