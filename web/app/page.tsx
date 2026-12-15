import Link from 'next/link';
import {CopySignature} from '../ui/chrome';
import {cut,explorer} from '../ui/model';
export const dynamic = 'force-static';
// The landing page is static text. Every figure comes from README.md and docs/proof/pilot-v2-results.md.
const REPO='https://github.com/Ridwannurudeen/last-bid';
const REAL_SALE='kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf';
const REAL_RECEIPT='ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba';
export default function Landing() {
  return <main id="main">
    <section className="hero landing-hero"><div className="shell hero-inner"><div className="hero-copy">
      <h1>Before you throw away a Solana token, see what someone will pay for it<span>.</span></h1>
      <p className="hero-sub">Paste a public wallet address. See whether selling beats burning after fees and what you could get back while keeping your tokens.</p>
      <div className="hero-actions landing-actions"><Link className="primary" href="/check">Check a wallet</Link><Link className="secondary" href="/check?example=1">Try a real example</Link></div>
      <p className="hero-attrib">Powered by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a></p>
    </div></div></section>

    <section className="shell landing-section" aria-labelledby="stakes-title">
      <p className="micro section-index">WHAT IS AT STAKE</p>
      <h2 id="stakes-title">Recorded checks and a completed sale</h2>
      <div className="pilot-numbers stakes-evidence">
        <p><strong>Seven balances without prices</strong><span>Four had an estimated advantage from selling.</span></p>
        <p><strong>Two small markets</strong><span>One favored selling. One favored burning.</span></p>
        <p><strong>Real transaction</strong><span>One completed sale with a public receipt.</span></p>
      </div>
      <p className="fine"><Link href="/check?example=1">See the recorded comparisons</Link> · <a href="#real-sale-title">See the completed sale</a></p>
      <p><strong>4.685 SOL</strong> · Gross surplus measured in one example wallet before fees. About $269 at the stored rate across 6,280 surplus accounts in the <Link href="/check?example=1">recorded example wallet</Link>. <a href={REPO+'/blob/main/README.md#verify-the-refund-and-deposits'} target="_blank" rel="noreferrer">See the deposit measurement</a>.</p>
      <p><strong>Recorded BUAD simulation</strong> · The swap lost 144,115 lamports after removing the separate refund. Including the receipt, selling cost 149,115 lamports. Burning cost 5,000 lamports, leaving burning ahead by 144,115. <a href="#buad-title">See why burning was estimated to cost less</a>.</p>
      <p className="fine"><a className="data-attribution" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data: CoinGecko</a></p>
      <p><strong>50 signatures</strong> · The <Link href="/receipts">2026 disposal packet form</Link> accepts up to 50 signatures for verified mainnet sale and burn records, with Form 8949-style worksheets.</p>
    </section>

    <section className="shell landing-section" aria-labelledby="mistakes-title">
      <p className="micro section-index">WHY CHECK FIRST</p>
      <h2 id="mistakes-title">Three ways to lose money cleaning a wallet</h2>
      <div className="proof-grid">
        <div className="proof-card"><h3>Three common traps</h3><dl>
          <div><dt>Burning tokens that still have buyers</dt><dd>Some leftover tokens still have a real buyer on the market, even when a price tracker shows nothing.</dd></div>
          <div><dt>Taking sales that lose after fees</dt><dd>A tiny offer can cost more in transaction fees than it pays, or look positive only because an unrelated account refund landed in the same swap.</dd></div>
          <div><dt>Burning just to get the deposit back</dt><dd>Older token accounts often hold extra SOL above today&apos;s minimum. You do not always need to destroy the token to recover it.</dd></div></dl></div>
        <div className="proof-card"><h3>The three answers</h3><dl>
          <div><dt>Sell</dt><dd>When a live buyer&apos;s offer beats burning after every transaction fee.</dd></div>
          <div><dt>Burn</dt><dd>When a confirmed offer would return less than burning after fees.</dd></div>
          <div><dt>Keep and reclaim the extra deposit</dt><dd>Withdraw the surplus SOL from older accounts while keeping your tokens intact.</dd></div></dl></div>
      </div>
      <p><strong>No confirmed offer</strong> · We couldn't confirm an offer for this balance. You can keep it or check again.</p>
      <p className="fine">Approve the separate receipt after selling. An optional Last Bid burn-and-close records the burn in the same transaction. <Link href="/receipts">Verifiable on-chain records with disposal dates when available.</Link> Share them with your tax adviser. Not tax advice.</p>
    </section>

    <section className="shell landing-section" aria-labelledby="buad-title">
      <p className="micro section-index">PROOF CASE · BUAD (THE BULL TOAD)</p>
      <h2 id="buad-title">A separate refund made the sale look better</h2>
      <p>A shortcut using the wallet balance alone would have suggested selling. The simulation included a separate refund. Once it was removed, burning was estimated to cost less.</p>
      <p className="fine">Recorded check · 13 Dec 2026 · Nothing sold</p>
      <details className="verdict-details"><summary>See the numbers</summary>
        <div className="proof-grid">
          <div className="proof-card"><h3>The shortcuts (lamports)</h3><dl>
            <div><dt>Swap-only rule</dt><dd>2,758 bid − 5,248 fees = −2,490, better than a −5,000 burn. Says sell.</dd></div>
            <div><dt>Whole-wallet change</dt><dd>+1,202,085. Says sell.</dd></div></dl></div>
          <div className="proof-card proof-burn"><h3>Last Bid (lamports)</h3><dl>
            <div><dt>Sale and burn comparison</dt><dd>The swap lost 144,115 lamports after removing the separate refund. Including the receipt, selling cost 149,115 lamports. Burning cost 5,000 lamports, leaving burning ahead by 144,115.</dd></div>
            <div><dt>pump.fun volume-account refund</dt><dd>1,346,200 (0.0013462 SOL, about $0.08 at the stored rate), available without a trade. It was not a bid.</dd></div></dl></div>
        </div>
        <p className="fine">Disagreements across the seven recorded balances: 1 of 7 against the swap-only rule, 3 of 7 against the whole-wallet change, 0 of 7 against a strict bid-above-fees rule. This is a seven-row illustration, not a study of typical wallets.</p>
      </details>
    </section>

    <section className="shell landing-section" aria-labelledby="pilot-title">
      <p className="micro section-index">HOLDER PILOT · PRE-REGISTERED, 14 DEC 2026</p>
      <h2 id="pilot-title">Holders chose correctly more often with the Last Bid view.</h2>
      <div className="pilot-numbers">
        <p><strong>4 of 5</strong><span>correct with the Last Bid view</span></p>
        <p><strong>1 of 5</strong><span>correct with the plain bid, fees and simulation</span></p>
      </div>
      <p>Five Solana holders were shown two refund-trap tokens where burning was the right answer. Three improved with the Last Bid view and none got worse.</p>
      <p className="fine"><strong>Small sample, not proof.</strong> Five people, both cases had the answer burn, and the builder ran the calls. See the <a href={REPO+'/blob/main/docs/proof/pilot-v2-results.md'} target="_blank" rel="noreferrer">pilot results and limits</a> and <Link href="/how-it-works#limits">How it works</Link>.</p>
    </section>

    <section className="shell landing-section" aria-labelledby="real-sale-title">
      <p className="micro section-index">REAL MAINNET SALE · 14 DEC 2026</p>
      <h2 id="real-sale-title">One small owner-run sale, verified end to end.</h2>
      <p>The builder sold a full balance of deBridge on Solana mainnet and closed the emptied account with a receipt. Total wallet change: <strong>+0.007291083 SOL</strong> (0.005338698 SOL received, 0.000086895 SOL fees, 0.00203928 SOL deposit returned).</p>
      <div className="proof-signatures">
        <div className="proof-signature"><a href={explorer('tx',REAL_SALE,'mainnet-beta')} target="_blank" rel="noreferrer" aria-label="Sale transaction on Solana Explorer">Sale <code>{cut(REAL_SALE)}</code></a><CopySignature signature={REAL_SALE} label="Copy sale signature"/></div>
        <div className="proof-signature"><a href={explorer('tx',REAL_RECEIPT,'mainnet-beta')} target="_blank" rel="noreferrer" aria-label="Receipt transaction on Solana Explorer">Receipt <code>{cut(REAL_RECEIPT)}</code></a><CopySignature signature={REAL_RECEIPT} label="Copy receipt signature"/></div>
      </div>
      <p className="fine"><Link href={'/receipts?signature='+REAL_RECEIPT}>Open receipt and disposal record</Link></p>
    </section>

    <section className="shell landing-section landing-final">
      <div className="hero-actions landing-actions"><Link className="primary" href="/check">Check a wallet</Link><Link className="secondary" href="/check?example=1">Try a real example</Link></div>
      <p className="fine">Price data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>. Bids by Jupiter. Verifiable on-chain records with disposal dates when available. Share them with your tax adviser. Not tax advice.</p>
    </section>
  </main>;
}
