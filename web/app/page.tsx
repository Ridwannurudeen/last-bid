import Link from 'next/link';
export const dynamic = 'force-static';
// The landing page is static text. Every figure comes from README.md and docs/proof/pilot-v2-results.md.
const REPO='https://github.com/Ridwannurudeen/last-bid';
const REAL_SALE='kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf';
const REAL_RECEIPT='ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba';
export default function Landing() {
  return <main id="main">
    <section className="hero landing-hero"><div className="shell hero-inner"><div className="hero-copy">
      <h1>Before you clean up a Solana wallet, check whether selling beats burning after fees<span>.</span></h1>
      <p className="hero-sub">Paste any public wallet address. Nothing is signed and no wallet is connected to check.</p>
      <div className="hero-actions landing-actions"><Link className="primary" href="/check">Check a wallet</Link><Link className="secondary" href="/check?example=1">Try a real example</Link></div>
      <p className="hero-attrib">Powered by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a></p>
    </div></div></section>

    <section className="shell landing-section" aria-labelledby="stakes-title">
      <p className="micro section-index">WHAT IS AT STAKE</p>
      <h2 id="stakes-title">Three measured numbers from real Solana wallets</h2>
      <div className="pilot-numbers">
        <p><strong>4.685 SOL</strong><span>~$269 at the stored rate across 6,280 surplus accounts in the <Link href="/check?example=1">recorded example wallet</Link>, recoverable without burning.</span></p>
        <p><strong>−0.000144115 SOL</strong><span>(~$0.008 at the stored rate) true sale result on BUAD once the 0.0013462 SOL (~$0.08) unrelated refund is separated (<a href="#buad-title">burn wins</a>).</span></p>
        <p><strong>Up to 50</strong><span>verified mainnet sales and burns per <Link href="/receipts">2026 disposal packet</Link> with Form 8949-style worksheets.</span></p>
      </div>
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
          <div><dt>Burn</dt><dd>When selling would lose SOL after fees, or when no buyer exists.</dd></div>
          <div><dt>Keep and reclaim the extra deposit</dt><dd>Withdraw the surplus SOL from older accounts while keeping your tokens intact.</dd></div></dl></div>
      </div>
      <p className="fine">Every completed sale or optional Last Bid burn-and-close also produces <Link href="/receipts">dated, verifiable on-chain disposal records for your tax adviser. Not tax advice.</Link></p>
    </section>

    <section className="shell landing-section" aria-labelledby="buad-title">
      <p className="micro section-index">PROOF CASE · BUAD (THE BULL TOAD)</p>
      <h2 id="buad-title">A shortcut said sell. Last Bid said burn.</h2>
      <p>From a 13 Dec 2026 check (nothing was sold): another tool saw a positive wallet balance change and told the holder to sell. Most of that SOL came from closing an unrelated reward account, not from the token buyer. Once Last Bid separated that refund and counted the receipt fee, selling actually lost SOL compared with burning.</p>
      <details className="verdict-details"><summary>See the numbers</summary>
        <div className="proof-grid">
          <div className="proof-card"><h3>The shortcuts (lamports)</h3><dl>
            <div><dt>Swap-only rule</dt><dd>2,758 bid − 5,248 fees = −2,490, better than a −5,000 burn. Says sell.</dd></div>
            <div><dt>Whole-wallet change</dt><dd>+1,202,085. Says sell.</dd></div></dl></div>
          <div className="proof-card proof-burn"><h3>Last Bid (lamports)</h3><dl>
            <div><dt>Sale alone</dt><dd><strong>−144,115</strong>. Says burn.</dd></div>
            <div><dt>pump.fun volume-account refund</dt><dd>1,346,200, available without a trade. It was not a bid.</dd></div></dl></div>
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
      <p className="fine"><strong>Small sample, not proof.</strong> Five people, both cases had the answer burn, and the builder ran the calls. Results and limits: docs/proof/pilot-v2-results.md in the <a href={REPO} target="_blank" rel="noreferrer">repository</a>, and <Link href="/how-it-works#limits">How it works</Link>.</p>
    </section>

    <section className="shell landing-section" aria-labelledby="real-sale-title">
      <p className="micro section-index">REAL MAINNET SALE · 14 DEC 2026</p>
      <h2 id="real-sale-title">One small owner-run sale, verified end to end.</h2>
      <p>The builder sold a full balance of deBridge on Solana mainnet and closed the emptied account with a receipt. Total wallet change: <strong>+0.007291083 SOL</strong> (0.005338698 SOL received, 0.000086895 SOL fees, 0.00203928 SOL deposit returned).</p>
      <p className="fine">Sale: <code>{REAL_SALE}</code> · Receipt: <code>{REAL_RECEIPT}</code> · <Link href={'/receipts?signature='+REAL_RECEIPT}>Open receipt and disposal record</Link></p>
    </section>

    <section className="shell landing-section landing-final">
      <div className="hero-actions landing-actions"><Link className="primary" href="/check">Check a wallet</Link><Link className="secondary" href="/check?example=1">Try a real example</Link></div>
      <p className="fine">Price data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>. Bids by Jupiter. Dated, verifiable on-chain disposal records for your tax adviser. Not tax advice.</p>
    </section>
  </main>;
}
