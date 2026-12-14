'use client';
import {Icon} from './icons';
import {recorded,recordedMargin,breakEven,breakEvenText,cut,sols,money,fineMoney} from './model';
import type {Recorded} from './model';
import {VerdictLines,dollars,signedSols} from './common';
// The recorded sale-versus-burn comparisons. Stored data only: no request, wallet or transaction.
function RecordedCase({r,control}:{r:Recorded;control?:boolean}){
  const margin=recordedMargin(r),b=margin===null?null:breakEven(margin);
  return <article className={'recorded-case'+(control?' control':'')}><p className="micro">{control?'Control · ':''}{r.symbol} · {cut(r.mint)}</p><h4>{r.name}</h4>
    <VerdictLines tone={b?.side??'none'} headline={b===null?'This sale failed simulation.':b.side==='sell'?'Selling was estimated to return more.':b.side==='burn'?'Burning was estimated to return more.':'Selling and burning were estimated to cost the same.'}
      amount={b===null?'The difference is unknown.':sols(b.lamports)+(b.side==='sell'?' ahead of burning.':b.side==='burn'?' ahead of selling.':' difference.')}
      certainty={r.simulated==='ok'?'The unsigned simulation passed. No sale was made.':'The unsigned attempt failed. No sale was made.'}/>
    <details className="verdict-details"><summary>Show comparison details</summary><dl><div><dt>Recorded purchase cost</dt><dd>{r.costMicros?money(r.costMicros)+' · '+r.costSource:'Cost unknown'}</dd></div>
      <div><dt>Jupiter bid, 10 Dec</dt><dd>{fineMoney(r.bidMicros)}</dd></div>
      <div><dt>11 Dec quote and unsigned simulation</dt><dd>{sols(r.outLamports)} quoted · {r.simulated==='ok'?'simulation passed':'simulation failed'}</dd></div>
      <div><dt>Jupiter&apos;s reported swap fees</dt><dd>{r.feeLamports?sols(r.feeLamports):'Fees not recorded'}</dd></div>
      <div><dt>Receipt close fee and burn fee</dt><dd>Not recorded · assumed equal</dd></div>
      <div className="net"><dt>Estimated margin over burning</dt><dd>{margin===null?'This attempt failed':signedSols(margin)+' ('+margin.toLocaleString('en-US')+' lamports)'}</dd></div>
      <div><dt>CoinGecko observation, 12 Dec, after the simulation</dt><dd>{r.market.priceUsd?'$'+r.market.priceUsd+' price':'No price'} · {dollars(r.market.reserveUsd)} reserves · {dollars(r.market.volume24hUsd)} 24h volume</dd></div></dl>
    {b&&<p className="break-even"><strong>Break-even.</strong> {breakEvenText(b)}</p>}
    <p className="lesson">{r.lesson}</p><a href={'https://www.geckoterminal.com/solana/tokens/'+r.mint} target="_blank" rel="noreferrer">Market source <Icon name="external" size={12}/></a></details></article>;
}
export function RecordedCases(){
  return <section className="recorded table-card" aria-labelledby="recorded-title"><div className="table-head"><div><p className="micro section-index">Recorded 10–11 Dec · unsigned</p><h3 id="recorded-title">Would this bid cover the fees?</h3>
    <p>Two balances from one public wallet, each worth under a cent. Jupiter quoted both on 10 and 11 December and each sale was simulated, unsigned. Same question, opposite answers. Nothing was sold.</p></div></div>
    <div className="recorded-pair">{recorded.slice(0,2).map(r=><RecordedCase key={r.mint} r={r}/>)}</div>
    <div className="recorded-control">{recorded.slice(2).map(r=><RecordedCase key={r.mint} r={r} control/>)}</div>
    <p className="evidence-note recorded-note">The estimated margin is the 11 Dec quoted output minus Jupiter&apos;s reported swap fees. It is not a measured payout. The receipt and a burn are each assumed to cost one 5,000-lamport signature, and the account deposit comes back either way, so both cancel. The break-even line says how much unstated cost would change the answer. All three balances come from one public wallet (census/execution-check-2026-12-11.json). Market data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>.</p>
  </section>;
}
