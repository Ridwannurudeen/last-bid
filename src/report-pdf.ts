import {Buffer} from 'node:buffer';
import {decimal} from './report.ts';
import type {Report} from './report.ts';

const ascii=(s:string)=>s.normalize('NFKD').replace(/[^ -~]/g,'?');
const escaped=(s:string)=>ascii(s).replace(/[()\\]/g,'\\$&');
const line=(s:string,x:number,y:number,size=10,bold=false,color='0.10 0.20 0.17')=>
  `BT /${bold?'FB':'FR'} ${size} Tf ${color} rg ${x} ${y} Td (${escaped(s)}) Tj ET\n`;
const wrap=(s:string,width=95)=> {
  const result:string[]=[];
  while(s.length>width){
    const last=s.lastIndexOf(' ',width);
    const at=last>width/2?last:width;
    result.push(s.slice(0,at));s=s.slice(at).trimStart();
  }
  if(s)result.push(s);
  return result;
};
export function reportPdf(report:Report):Buffer {
  let pages:string[]=[];
  let y=0,body='';
  const devnet=report.cluster==='devnet';
  const label=devnet?'DEVNET / TEST SETTLEMENT ONLY':'MAINNET / SALE RECORD';
  const newPage=()=>{
    if(body)pages.push(body);
    body='0.97 0.968 0.94 rg 0 0 612 792 re f\n0.08 0.21 0.17 rg 0 677 612 115 re f\n';
    body+=line('LAST BID   /   '+label,42,750,12,true,'0.79 0.90 0.84');
    body+=line(devnet?'Test settlement receipt':'Token disposal record',42,710,30,true,'1 1 1');
    body+=line('PAGE '+(pages.length+1),42,33,9,true)+line('Powered by CoinGecko API  |  coingecko.com/en/api',284,33,10,true);
    y=640;
  };
  function put(text:string, size=10,bold=false){
    for(const s of wrap(text,size>=14?69:94)){
      if(y<65)newPage();
      body+=line(s,42,y,size,bold);
      y-=size+6;
    }
  }
  const v=(n:string|null)=>n===null?'unknown':decimal(n);
  newPage();
  for(const [i,r] of report.records.entries()){
    if(y<240)newPage();
    const rec=r.receipt;
    put(`SALE ${i+1}   /   SLOT ${rec.slot}`,14,true);
    put('Mint       '+rec.mint);
    put('Wallet    '+rec.wallet);
    put('Raw units sold   '+rec.amount+(r.tokenAmount?'   |   Token units   '+r.tokenAmount:'')+'   |   UTC   '+rec.soldAt);
    put('Sale signature:');
    put(rec.signature,10,true);
    put('Evidence SHA-256: '+rec.evidenceHash);
    put('Evidence status: '+r.evidenceStatus);
    put('Gross price: '+rec.priceLamports+' lamports   |   Vault fee: '+rec.feeLamports+' lamports');
    put('Returned rent: '+rec.rentRefundLamports+' lamports   |   Allocated network fee: '+rec.networkFeeLamports+' lamports');
    if(rec.transactionNetworkFeeLamports)put('Shared packet network fee: '+rec.transactionNetworkFeeLamports+' lamports total.');
    y-=5;
    if(!devnet) {
      const cur=report.currency.toUpperCase();
      if(r.prices.sale)put(`Sale reference: ${v(r.prices.sale.priceMicros)} ${cur}/SOL at ${r.prices.sale.at}`);
      else put('Sale reference: unavailable. Fiat proceeds and gain/loss are unknown.');
      for(const row of r.rows){
        if(y<120)newPage();
        put('FIFO record   /   '+row.amount+' raw units',11,true);
        put('Acquired: '+(row.acquisitionDate??'unknown')+'   |   Holding period: '+(row.holdingPeriod??'unknown')+'   |   Source: '+(row.source??'unknown'));
        put(`Gross: ${v(row.grossProceedsMicros)} ${cur} | Basis: ${v(row.costMicros)} ${cur} | Gain/loss before fees: ${v(row.gainLossBeforeFeesMicros)}`);
        put(`Vault fee: ${v(row.serviceFeeMicros)} | Network fee: ${v(row.networkFeeMicros)} | Rent refund: ${v(row.rentRefundMicros)} ${cur}`);
        y-=3;
      }
      const p=r.marketContext?.pool;
      const observations=r.marketContext?.candles;
      if(typeof p==='string'&&Array.isArray(observations)&&observations.length){
        put('Market context: '+observations.length+' observed daily candles for pool '+p);
        const peak=r.marketContext.highestObserved,last=r.marketContext.lastObserved;
        if(peak&&last){
          put('Highest observed candle: '+peak.at.slice(0,10)+' (UTC), high '+peak.high+' USD.');
          put('Last observed candle: '+last.at.slice(0,10)+' (UTC), close '+last.close+' USD.');
        }
        put('Bounded pool data only. Full market and purchase evidence are in the JSON export.',9);
      }
    }
    for(const note of r.notes)put(note,9);
    y-=22;
  }
  pages.push(body);
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];
  const keys=[];
  for(const p of pages){
    const page=objects.length+1, content=page+1;
    keys.push(page+' 0 R');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /FR 3 0 R /FB 4 0 R >> >> /Contents ${content} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(p,'ascii')} >>\nstream\n${p}endstream`);
  }
  objects[1]=`<< /Type /Pages /Kids [${keys.join(' ')}] /Count ${pages.length} >>`;
  let pdf='%PDF-1.4\n',xref=[0];
  for(const [i,obj] of objects.entries()){xref.push(Buffer.byteLength(pdf,'ascii'));pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';}
  const start=Buffer.byteLength(pdf,'ascii');
  pdf+=`xref\n0 ${xref.length}\n0000000000 65535 f \n`+xref.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+
    `trailer\n<< /Root 1 0 R /Size ${xref.length} >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf,'ascii');
}
