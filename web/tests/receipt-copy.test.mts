import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
import type {EvidenceState} from '../../src/report.ts';
import {receiptBreakdown,receiptLines,type ExitRecordData} from '../ui/journey.ts';
import {CARD,cardStrings,drawCard,receiptCardModel} from '../ui/share-card.ts';

const record:ExitRecordData={kind:'jupiter-exit',signature:'4'.repeat(88),swapSignature:'5'.repeat(88),wallet:'6'.repeat(44),
  source:'7'.repeat(44),mint:'8'.repeat(44),amount:'1000',evidenceHash:'ab'.repeat(32),
  swap:{feeLamports:'5029',solChangeLamports:'34971',at:'2025-12-11T11:59:50.000Z',
    proceedsLamports:null,otherRefundLamports:'0',otherRefundPump:false,otherDepositLamports:'0'},
  close:{feeLamports:'5000',solChangeLamports:'2034280',at:'2025-12-11T12:00:00.000Z',sourceDepositLamports:null},
  netSolChangeLamports:'2069251'};

test('unknown sale proceeds do not imply unverified refunds or a deposit returned inside the swap',()=>{
  const b=receiptBreakdown(record);
  assert.equal(b.closedBySwap,false);
  assert.equal(b.received,null);
  assert.equal(b.saleAndDeposit,null);
  assert.equal(b.otherRefund,0n);
  assert.equal(b.depositReturned,null);
  const text=cardStrings(receiptCardModel(b,{at:record.swap.at})).join('\n');
  assert.match(text,/Sale proceeds unknown/);
  assert.doesNotMatch(text,/other refunds could not be verified|inside the swap|sale confirmed/i);
  assert.match(text,/Account deposit return unknown/);
  assert.match(text,/Finalized receipt/i);
  assert.deepEqual(receiptLines(b).find(l=>l.label==='Account deposit returned'),{label:'Account deposit returned',value:'Unknown'});
});

test('the finalized receipt and its exact records keep the sale heading neutral while proceeds are unknown',async()=>{
  const imports=new Map([['./icons','./icons.tsx'],['./model','./model.ts'],['./journey','./journey.ts'],['./share-card','./share-card.ts']]);
  const hook=registerHooks({resolve(source,context,next){
    return next(imports.get(source)??source,context);
  },load(url,context,next){
    if(!url.endsWith('.tsx'))return next(url,context);
    const source=ts.transpileModule(readFileSync(new URL(url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText;
    return {format:'module',source,shortCircuit:true};
  }});
  const {ReceiptView}=await import('../ui/common.tsx').finally(()=>hook.deregister());
  const view=(r:ExitRecordData,evidenceState:EvidenceState='not-archived')=>renderToStaticMarkup(createElement(ReceiptView,{r:{...r,evidence:null,evidenceState},evidenceOk:null,href:()=>'/api/report'}));
  const unknown=view(record);
  assert.match(unknown,/<strong>Finalized receipt<\/strong>/);
  assert.doesNotMatch(unknown,/Sale confirmed|sold on|Sold and closed|The returned SOL is mostly/);
  assert.match(unknown,/<dt>Sale proceeds<\/dt><dd>Unknown<\/dd>/);
  assert.match(unknown,/<dt>Account deposit returned<\/dt><dd>Unknown<\/dd>/);
  const legacy=view({...record,swap:{...record.swap,proceedsLamports:undefined}});
  assert.match(legacy,/<strong>Finalized receipt<\/strong>/);
  assert.match(legacy,/<dt>Sale proceeds<\/dt><dd>Unknown<\/dd>/);
  assert.match(view({...record,swap:{...record.swap,proceedsLamports:'40000'}}),/<strong>Sale confirmed<\/strong>/);
  assert.match(view(record,'unavailable'),/The stored evidence could not be checked\./);
  assert.match(view(record,'not-found'),/No stored copy was found\. Compare/);
});

test('the share image draws the separate deposit and unattributed movement with room for an opted-in signature',()=>{
  const b=receiptBreakdown({...record,swap:{...record.swap,proceedsLamports:'40000',solChangeLamports:'-10979',
    otherRefundLamports:'14000',otherDepositLamports:'60000'},close:{...record.close,sourceDepositLamports:'2039280'},netSolChangeLamports:'2023301'});
  assert.equal(b.otherDeposit,60_000n);
  assert.equal(b.unattributed,50n);
  const model=receiptCardModel(b,{at:record.swap.at,signature:record.swapSignature});
  const rows:{text:string;y:number}[]=[];
  drawCard({fillStyle:'',font:'',textBaseline:'',fillRect:()=>{},fillText:(text,_x,y)=>{rows.push({text,y});},measureText:text=>({width:text.length*14})},model);
  assert.ok(rows.some(l=>/Deposit paid into another account .*0\.00006 SOL/.test(l.text)));
  assert.ok(rows.some(l=>/Unattributed wallet change \+0\.00000005 SOL/.test(l.text)));
  for(const line of rows.slice(rows.findIndex(l=>l.text===model.figure)+1,-2))assert.ok(line.y<=CARD.height-64-30-34,line.text);
});
