import test from 'node:test';
import assert from 'node:assert/strict';
import {reportHandler} from '../lib/server/report-handler.ts';
import {MarketSources} from '../lib/server/report-sources.ts';
import {boundedBody} from '../lib/server/market.ts';
import type {ExitReceipt} from '../../src/report.ts';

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
    swap:{at,feeLamports:'81895',solChangeLamports:'5256803',otherRefundLamports:'0',otherRefundPump:false},
    close:{at:'2027-01-01T00:01:00.000Z',feeLamports:'5000',solChangeLamports:'2034280'}};
}

function handler(read=async (s:string)=>receipt(s)){
  return reportHandler({getEvidence:async()=>null,exits:{read,durable:()=>false},
    newMarket:()=>Object.assign(new MarketSources(),{settle:async()=>ref,walletEstimate:async()=>null})});
}
const request=(body:unknown)=>new Request('http://localhost/api/report',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
});
const formats=['json','csv','pdf','8949-csv','8949-pdf'] as const;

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
