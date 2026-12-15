// Share cards drawn in the browser, only when the user asks. Nothing is uploaded, hosted or saved.
// A card never carries a wallet address, a token account or a transaction signature unless the user opts in to the signature.
import {checkDate,plural,sols} from './model.ts';
import type {Breakdown} from './journey.ts';

export type CardModel={kind:'check'|'receipt';eyebrow:string;headline:string[];figureLabel:string;figure:string;detail:string[];dateLine:string;attribution:string|null;note:string};

const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const day=(at:string|null|undefined)=>{
  const d=at?new Date(at):null;
  return d&&!Number.isNaN(d.getTime())?d.getUTCDate()+' '+MONTHS[d.getUTCMonth()]+' '+d.getUTCFullYear():'date unknown';
};

// A completed read-only check. Counts and one estimated figure only.
export function checkCardModel(x:{unpriced:number;clear:number;uncertain:number;totalText:string;recorded:boolean;at:string}):CardModel{
  const noPrice=plural(x.unpriced,'token had','tokens had')+' no reported price';
  const shown=x.clear===0?'None showed a clear benefit from selling':x.clear+' showed a clear benefit from selling';
  return {kind:'check',eyebrow:x.recorded?'LAST BID \u00b7 RECORDED EXAMPLE':'LAST BID \u00b7 READ-ONLY CHECK',
    headline:[noPrice.charAt(0).toUpperCase()+noPrice.slice(1),shown],
    figureLabel:x.clear===0?'Estimated difference':'Estimated difference (simulated)',figure:x.clear===0?'None':x.totalText,
    detail:[(x.uncertain>0?plural(x.uncertain,'uncertain result','uncertain results')+' \u00b7 ':'')+'No sale made'],
    dateLine:(x.recorded?'Recorded ':'Checked ')+checkDate(x.at),attribution:'Powered by CoinGecko API',
    note:'A simulation is not a sale. Nothing was signed or sent.'};
}
// A finalized receipt. The signature is added only when the user ticks the box, and never the wallet address.
export function receiptCardModel(b:Breakdown,x:{at:string|null;signature?:string|null}):CardModel{
  const saleKnown=b.received!==null;
  const received=b.received!==null?'Received from the sale '+sols(b.received):
    b.saleAndDeposit!==null?'Received from the sale and deposit '+sols(b.saleAndDeposit):'Sale proceeds unknown';
  const detail=[received,'Transaction fees \u2212'+sols(b.fees)];
  if(b.depositReturned!==null)detail.push('Account deposit returned '+(b.depositTo==='other'?'elsewhere':sols(b.depositReturned)));
  else if(b.saleAndDeposit===null)detail.push('Account deposit return unknown');
  if(b.otherRefund!==null&&b.otherRefund>0n)detail.push((b.otherRefundPump?'pump.fun volume account refund ':'Other account refund ')+sols(b.otherRefund));
  if(b.otherDeposit!==null&&b.otherDeposit>0n)detail.push('Deposit paid into another account \u2212'+sols(b.otherDeposit));
  if(b.unattributed!==null&&b.unattributed!==0n)detail.push('Unattributed wallet change '+(b.unattributed>0n?'+':'')+sols(b.unattributed));
  if(x.signature)detail.push('Transaction '+x.signature);
  return {kind:'receipt',eyebrow:'LAST BID \u00b7 RECEIPT',headline:[saleKnown?'A real sale, confirmed on Solana.':'Finalized receipt on Solana.'],figureLabel:'Total wallet change',
    figure:(b.total>0n?'+':'')+sols(b.total),detail,dateLine:'Confirmed '+day(x.at),attribution:null,
    note:'Observed from finalized transactions. No wallet address is shown.'};
}
// Every string the card will draw, so privacy can be checked without a canvas.
export const cardStrings=(m:CardModel)=>[m.eyebrow,...m.headline,m.figureLabel,m.figure,...m.detail,m.dateLine,...(m.attribution?[m.attribution]:[]),m.note];

export type Ctx={canvas?:unknown;fillStyle:unknown;font:string;textBaseline:string;fillRect:(x:number,y:number,w:number,h:number)=>void;fillText:(t:string,x:number,y:number)=>void;measureText:(t:string)=>{width:number}};
export const CARD={width:1200,height:630};
function wrap(ctx:Ctx,text:string,max:number){
  const lines:string[]=[];let line='';
  const pieces=text.split(' ').flatMap(word=>{
    // A word wider than the card (a signature) is cut into pieces that fit.
    if(ctx.measureText(word).width<=max)return [word];
    const out:string[]=[];let part='';
    for(const ch of word){if(part&&ctx.measureText(part+ch).width>max){out.push(part);part='';}part+=ch;}
    return part?[...out,part]:out;
  });
  for(const word of pieces){
    const next=line?line+' '+word:word;
    if(line&&ctx.measureText(next).width>max){lines.push(line);line=word;}else line=next;
  }
  if(line)lines.push(line);
  return lines;
}
const FONT='system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export function drawCard(ctx:Ctx,m:CardModel){
  const {width,height}=CARD,pad=64,inner=width-pad*2;
  ctx.fillStyle='#fbf7ef';ctx.fillRect(0,0,width,height);
  ctx.fillStyle='#1d1b16';ctx.fillRect(0,0,width,14);
  ctx.textBaseline='alphabetic';
  let y=pad+28;
  ctx.fillStyle='#6b6558';ctx.font='600 22px '+FONT;ctx.fillText(m.eyebrow,pad,y);
  y+=58;ctx.fillStyle='#1d1b16';ctx.font='700 38px '+FONT;
  for(const h of m.headline)for(const l of wrap(ctx,h,inner)){ctx.fillText(l,pad,y);y+=48;}
  y+=18;ctx.fillStyle='#6b6558';ctx.font='500 24px '+FONT;ctx.fillText(m.figureLabel,pad,y);
  y+=84;ctx.fillStyle='#1d1b16';ctx.font='800 84px '+FONT;
  let size=84;while(size>40&&(ctx.font='800 '+size+'px '+FONT,ctx.measureText(m.figure).width>inner))size-=4;
  ctx.fillText(m.figure,pad,y);
  y+=46;ctx.fillStyle='#3d392f';
  // The detail block must end above the date line. If it would not, it is drawn smaller; a signature is the usual cause.
  const limit=height-pad-30-34;
  let fontSize=26,step=36,lines:string[]=[];
  for(const [f,s] of [[26,36],[22,30],[18,25]] as const){
    fontSize=f;step=s;ctx.font='500 '+f+'px '+FONT;
    lines=m.detail.flatMap(d=>wrap(ctx,d,inner));
    if(y+step*(lines.length-1)<=limit)break;
  }
  if(y+step*(lines.length-1)>limit){
    step=22;
    y=limit-step*(lines.length-1);
  }
  ctx.font='500 '+fontSize+'px '+FONT;
  for(const l of lines){ctx.fillText(l,pad,y);y+=step;}
  ctx.fillStyle='#6b6558';ctx.font='500 22px '+FONT;
  ctx.fillText(m.dateLine+(m.attribution?' \u00b7 '+m.attribution:''),pad,height-pad-30);
  ctx.font='400 20px '+FONT;ctx.fillText(m.note,pad,height-pad);
}
// Draws the card on a new canvas and returns a PNG. Only called from an explicit user action.
export async function renderCard(m:CardModel):Promise<Blob>{
  const canvas=document.createElement('canvas');canvas.width=CARD.width;canvas.height=CARD.height;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('This browser cannot draw the card.');
  drawCard(ctx as unknown as Ctx,m);
  return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('The card image could not be created.')),'image/png'));
}
