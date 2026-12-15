import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exitFiat,exitReport,exitReportPdf,exitReportRecord,exitWorksheetCsv,exitWorksheetPdf} from '../src/report.ts';
import type {DisposalReceipt,ExitFiatInput} from '../src/report.ts';
import {SOL,USDC} from '../src/core.ts';

const receipt:DisposalReceipt={kind:'jupiter-exit',cluster:'mainnet-beta',signature:'3'.repeat(88),swapSignature:'4'.repeat(88),
  wallet:'11111111111111111111111111111111',source:SOL,mint:USDC,amount:'1000',evidenceHash:'a'.repeat(64),
  swap:{feeLamports:'5000',solChangeLamports:'95000',at:'2026-12-31T23:59:00Z'},
  close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2027-01-01T00:01:00Z'},netSolChangeLamports:'2129280'};
const fiat:ExitFiatInput={currency:'usd',amounts:{proceeds:'100000',proceedsWithDeposit:null,otherRefund:'0',otherDeposit:'0',unattributed:'0',saleFee:'5000',receiptFee:'5000',deposit:'2039280',depositAt:'receipt'},
  saleRef:{at:'2026-12-31T23:00:00Z',priceMicros:'200000000',url:'https://pro-api.coingecko.com/api/v3/coins/solana/market_chart/range'},
  receiptRef:null,basis:null,userBasis:{micros:'10000',currency:'usd',acquiredAt:'2026-01-01'}};
const record=(r=receipt,input=fiat)=>exitReportRecord(r,null,'not-archived',input);
const csvRows=(csv:string)=>csv.trimEnd().split('\r\n').map(row=>[...row.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m=>m[1].replaceAll('""','"')));
const csvRecord=(r=receipt)=>{
  const [head,row]=csvRows(exitWorksheetCsv(exitReport([record(r)],'usd')));
  return Object.fromEntries(head.map((h,i)=>[h,row[i]]));
};

test('worksheet keeps the December disposal date and actual sale identity with January receipt separate',()=>{
  const row=csvRecord();
  assert.equal(row['Date sold or disposed'],'2026-12-31');
  assert.equal(row['Disposal transaction'],receipt.swapSignature);
  assert.equal(row['Receipt transaction'],receipt.signature);
  const pdf=exitWorksheetPdf(exitReport([record()],'usd')).toString('ascii');
  assert.ok(pdf.includes('Disposal transaction: '+receipt.swapSignature));
  assert.ok(pdf.includes('Receipt transaction: '+receipt.signature));
});

test('worksheet preserves an unknown disposal timestamp even when receipt date is known',()=>{
  const r={...receipt,swap:{...receipt.swap,at:null}};
  assert.equal(csvRecord(r)['Date sold or disposed'],'unknown');
  assert.match(exitWorksheetPdf(exitReport([record(r)],'usd')).toString('ascii'),/Disposed: unknown/);
});

test('burn worksheet identifies the combined burn and close transaction',()=>{
  const r:DisposalReceipt={kind:'last-bid-burn',cluster:'mainnet-beta',signature:receipt.signature,wallet:receipt.wallet,source:receipt.source,mint:receipt.mint,
    amount:'1000',evidenceHash:receipt.evidenceHash,depositReturnedLamports:'2039280',burn:receipt.close,netSolChangeLamports:receipt.close.solChangeLamports};
  const input:ExitFiatInput={...fiat,amounts:{...fiat.amounts,proceeds:'0',saleFee:'0'}};
  const [head,row]=csvRows(exitWorksheetCsv(exitReport([record(r,input)],'usd')));
  assert.equal(row[head.indexOf('Disposal transaction')],r.signature);
  assert.equal(row[head.indexOf('Receipt transaction')],r.signature);
});

test('the comprehensive PDF labels raw units disposed for a burn and a swap with unverified proceeds',()=>{
  const burn:DisposalReceipt={kind:'last-bid-burn',cluster:'mainnet-beta',signature:receipt.signature,wallet:receipt.wallet,
    source:receipt.source,mint:receipt.mint,amount:receipt.amount,evidenceHash:receipt.evidenceHash,
    depositReturnedLamports:'2039280',burn:receipt.close,netSolChangeLamports:receipt.close.solChangeLamports};
  const burnRecord=record(burn,{...fiat,amounts:{...fiat.amounts,proceeds:'0',saleFee:'0'}});
  const swapRecord=record(receipt,{...fiat,amounts:{...fiat.amounts,proceeds:null}});
  for(const row of [burnRecord,swapRecord]){
    const pdf=exitReportPdf(exitReport([row],'usd')).toString('ascii');
    assert.match(pdf,/Raw units disposed: 1000/,row.label);
    assert.doesNotMatch(pdf,/Raw units sold/,row.label);
  }
});

test('duplicate disposal observations cannot inflate packet totals',()=>{
  const r=record();
  const packet=exitReport([r,structuredClone(r)],'usd');
  assert.equal(packet.records.length,1);
  assert.equal(packet.totals.records,1);
  assert.equal(packet.totals.proceeds.valueMicros,'20000');
  assert.throws(()=>exitReport([r,{...r,amount:'2000'}],'usd'),/Conflicting disposal/);
  assert.throws(()=>exitReport([r,{...r,kind:'last-bid-burn'}],'usd'),/Conflicting disposal/);
  assert.throws(()=>exitReport([r,{...r,source:USDC}],'usd'),/Conflicting disposal/);
});

test('entered acquisition dates reject nonexistent calendar days and dates after the disposal',()=>{
  for(const acquiredAt of ['2026-02-30','2027-01-01','2026-13-01','2026-12-31T00:00:00Z']){
    assert.throws(()=>exitFiat(receipt,{...fiat,userBasis:{micros:'10000',currency:'usd',acquiredAt}}),/acquisition date/);
  }
  assert.equal(exitFiat(receipt,{...fiat,userBasis:{micros:'0',currency:'usd',acquiredAt:null}}).basis.valueMicros,'0');
});

test('estimated acquisition dates cannot describe a later purchase',()=>{
  assert.throws(()=>exitFiat(receipt,{...fiat,userBasis:null,estimateBasis:{usdMicros:'10000',acquiredAt:'2027-01-01'}}),/acquisition date/);
  assert.equal(exitFiat(receipt,{...fiat,userBasis:null,estimateBasis:{usdMicros:'10000',acquiredAt:'2026-12-31'}}).basis.status,'estimate');
});

test('worksheets visibly credit CoinGecko with source URL, reference age and before-fee gain',()=>{
  const report=exitReport([record()],'usd');
  const row=csvRecord();
  assert.equal(row['Price data'],'Price data by CoinGecko API');
  assert.equal(row['CoinGecko reference'],'https://www.coingecko.com/en/api');
  assert.equal(row['Gain or loss before fees (USD)'],'0.010000');
  assert.match(row.Note,/Historical CoinGecko reference price at or before the transaction, up to 90 minutes old\./);
  assert.match(row.Note,/comprehensive disposal export/);
  const pdf=exitWorksheetPdf(report).toString('ascii');
  assert.match(pdf,/https:\/\/www.coingecko.com\/en\/api/);
  assert.match(pdf,/up to 90 minutes old/);
  assert.match(pdf,/comprehensive disposal export/);
});
