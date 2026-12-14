import Link from 'next/link';
// The landing page is static text. Every figure comes from README.md and docs/proof/pilot-v2-results.md.
const REPO='https://github.com/Ridwannurudeen/last-bid';
export default function Landing() {
  return <main id="main">
    <section className="hero landing-hero"><div className="shell hero-inner"><div className="hero-copy">
      <h1>Before you burn a Solana token, see what someone will still pay for it, and whether selling beats burning after fees<span>.</span></h1>
      <p className="hero-sub">Paste any public wallet address. Nothing is signed and no wallet is connected to check.</p>
      <div className="hero-actions landing-actions"><Link className="primary" href="/check">Check a wallet</Link><Link className="secondary" href="/check?example=1">Try a real example</Link></div>
      <p className="hero-attrib">Powered by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a></p>
    </div></div></section>

    <section className="shell landing-section" aria-labelledby="buad-title">
      <p className="micro section-index">PROOF CASE · BUAD (THE BULL TOAD)</p>
      <h2 id="buad-title">A shortcut said sell. Last Bid said burn.</h2>
      <p>Amounts are in lamports, from a 14 Dec 2026 simulation. Nothing was sold.</p>
      <div className="proof-grid">
        <div className="proof-card"><h3>The shortcuts</h3><dl>
          <div><dt>Swap-only rule</dt><dd>2,758 bid − 5,248 fees = −2,490, better than a −5,000 burn. Says sell.</dd></div>
          <div><dt>Whole-wallet change</dt><dd>+1,202,085. Says sell.</dd></div></dl></div>
        <div className="proof-card proof-burn"><h3>Last Bid</h3><dl>
          <div><dt>Sale alone</dt><dd><strong>−144,115</strong>. Says burn.</dd></div>
          <div><dt>pump.fun volume-account refund</dt><dd>1,346,200, available without a trade. It was not a bid.</dd></div></dl></div>
      </div>
      <p className="fine">Disagreements across the seven recorded balances: 1 of 7 against the swap-only rule, 3 of 7 against the whole-wallet change, 0 of 7 against a strict bid-above-fees rule. This is a seven-row illustration, not a study of typical wallets.</p>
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

    <section className="shell landing-section landing-final">
      <div className="hero-actions landing-actions"><Link className="primary" href="/check">Check a wallet</Link><Link className="secondary" href="/check?example=1">Try a real example</Link></div>
      <p className="fine">Token data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>. Bids by Jupiter. Documentation only, not tax advice.</p>
    </section>
  </main>;
}
