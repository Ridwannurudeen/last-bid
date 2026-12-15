import Link from 'next/link';
import {CopySignature} from '../ui/chrome';
import {cut,explorer} from '../ui/model';
export const dynamic = 'force-static';
// The landing page is static text. Every figure comes from README.md and docs/proof/pilot-v2-results.md.
const REPO='https://github.com/Ridwannurudeen/last-bid';
const REAL_SALE='kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf';
const REAL_RECEIPT='ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba';
const REAL_RECLAIMS=[
  {label:'Reclaim 1',delta:'+0.024236924 SOL',sig:'5cSQJWya27acUs3bAFAYWrMGxUu6t6B72t3DjMezQsYmJWB2VvJK7JPAM1pLgTMQpnxbdvY18Dsi9HzBudpJrXaw'},
  {label:'Reclaim 2',delta:'+0.024415279 SOL',sig:'2mJNf5F4TqrogftFCgV5rSgpjMQftEN2UZs4eZfi8hX4wtDWWrjBVFWH355MzfjHQ133b9gouP1YdR3DUHkNsoEW'},
  {label:'Reclaim 3',delta:'+0.014971105 SOL',sig:'5er2txicWKYm63gEph5PTF6uBTsi17J3sE4kKn3m7KChXRdd8zvXtgyZa4pfafQ4Xaff7HCF8DizZSoxzLt51Zcx'},
] as const;
const REAL_BURN='2nFm2WMVKJpTfX1hBt5kY3EasxY8aaAkGX5trzCe9xik2hKTuTAYnUzkDVbPPXA26kb3Whnyy6zj4wMFWB85CwEc';
export default function Landing() {
  return <main id="main">
    <section className="hero landing-hero"><div className="shell hero-inner"><div className="hero-copy">
      <h1>Before you throw away a Solana token, see what someone will pay for it<span>.</span></h1>
      <p className="hero-sub">Paste a public wallet address. See whether selling beats burning after fees and what you could get back while keeping your tokens.</p>
      <div className="hero-actions landing-actions"><Link className="primary" href="/check">Launch app</Link><Link className="secondary" href="/check?example=1">Try a real example</Link></div>
      <p className="hero-attrib">Powered by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a> · Live bids by Jupiter</p>
    </div></div></section>

    <section id="how-it-works" className="method" aria-labelledby="how-title">
      <div className="shell landing-method-inner">
        <div className="landing-method-head">
          <p className="micro section-index">HOW IT WORKS</p>
          <h2 id="how-title">From public address to verified verdict</h2>
          <p>Wallet cleaners burn tokens they call dead. Last Bid combines CoinGecko market data, a live Jupiter bid, and an unsigned simulation before your wallet is ever asked to sign.</p>
        </div>
        <div className="steps landing-steps">
          <div>
            <span className="micro">01 / PASTE ADDRESS</span>
            <h3>Scan without connecting</h3>
            <p>Read SPL Token and Token-2022 accounts from any public address (frozen or delegated balances are refused). CoinGecko data highlights unpriced tokens, small markets under $500, price gaps, and prior buys.</p>
          </div>
          <div>
            <span className="micro">02 / JUPITER BID</span>
            <h3>Check the real net offer</h3>
            <p>Up to eight selected balances ask Jupiter Swap v2 for a SOL quote on the full raw balance (excluding JupiterZ). Only holder-paid fees count, and unrelated refunds are stripped out.</p>
          </div>
          <div>
            <span className="micro">03 / SIMULATE BEFORE SIGN</span>
            <h3>Sell, burn, or keep and reclaim</h3>
            <p>Every quoted sale is simulated unsigned first. Read one plain verdict: <strong>Sell</strong> when a bid beats burning after fees, <strong>Burn</strong> when burning wins (with optional <strong>Burn &amp; get record</strong>), or <strong>Keep and reclaim</strong> extra SOL deposit above today&apos;s lower minimum.</p>
          </div>
          <div>
            <span className="micro">04 / ON-CHAIN RECEIPT</span>
            <h3>Sign when ready, keep the record</h3>
            <p>Approve in your Wallet Standard wallet and keep a verifiable on-chain memo receipt (<code>last-bid:exit:v1</code> or <code>last-bid:burn:v1</code>) that anchors the evidence hash for <Link href="/receipts">Receipts</Link> and year-end packets.</p>
          </div>
        </div>
        <div className="hero-actions page-actions landing-method-actions">
          <Link className="primary" href="/check">Launch app</Link>
          <Link className="secondary" href="/how-it-works">Full method &amp; limits</Link>
          <a className="data-attribution" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data: CoinGecko</a>
        </div>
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
          <div><dt>Burn</dt><dd>When a confirmed offer would return less than burning after fees.</dd></div>
          <div><dt>Keep and reclaim the extra deposit</dt><dd>Withdraw the surplus SOL from older accounts while keeping your tokens intact.</dd></div></dl></div>
      </div>
      <p><strong>No confirmed offer</strong> · We couldn't confirm an offer for this balance. You can keep it or check again.</p>
      <p className="fine">Approve the separate receipt after selling. An optional Last Bid burn-and-close records the burn in the same transaction. <Link href="/receipts">Verifiable on-chain records with disposal dates when available.</Link> Share them with your tax adviser. Not tax advice.</p>
    </section>

    <section id="real-sale-title" className="shell landing-section" aria-labelledby="mainnet-proof-heading">
      <p className="micro section-index">REAL MAINNET PROOF · 14–15 DEC 2026</p>
      <h2 id="mainnet-proof-heading">Three live mainnet actions, verified end to end</h2>
      <p>Owner-run on the live site with small amounts. Each path (sale with receipt, surplus deposit reclaim, and burn and close) has public Solana Explorer transactions.</p>
      <div className="mainnet-proof-grid">
        <article className="proof-card">
          <span className="micro">SALE + RECEIPT · 14 DEC 2026</span>
          <h3>+0.007291083 SOL</h3>
          <p>Sold 22.308083 deBridge via Jupiter Swap v2 (DFlow) and closed the emptied account with a <code>last-bid:exit:v1</code> receipt (0.005338698 SOL received, 0.000086895 SOL fees, 0.00203928 SOL deposit returned).</p>
          <div className="proof-signatures">
            <div className="proof-signature"><a href={explorer('tx',REAL_SALE,'mainnet-beta')} target="_blank" rel="noreferrer" aria-label="Sale transaction on Solana Explorer">Sale <code>{cut(REAL_SALE)}</code></a><CopySignature signature={REAL_SALE} label="Copy sale signature"/></div>
            <div className="proof-signature"><a href={explorer('tx',REAL_RECEIPT,'mainnet-beta')} target="_blank" rel="noreferrer" aria-label="Receipt transaction on Solana Explorer">Receipt <code>{cut(REAL_RECEIPT)}</code></a><CopySignature signature={REAL_RECEIPT} label="Copy receipt signature"/></div>
          </div>
          <p className="fine"><Link href={'/receipts?signature='+REAL_RECEIPT}>Open receipt and disposal record</Link></p>
        </article>

        <article className="proof-card">
          <span className="micro">SURPLUS RECLAIM · 15 DEC 2026</span>
          <h3>+0.063623308 SOL</h3>
          <p>Reclaimed surplus deposits across 50 token accounts in three finalized transactions while keeping every token balance unchanged (simulated 0.063690808 SOL after base fees; Phantom priority fees within a 0.001 SOL cap).</p>
          <div className="proof-signatures">
            {REAL_RECLAIMS.map(tx=><div className="proof-signature" key={tx.sig}>
              <a href={explorer('tx',tx.sig,'mainnet-beta')} target="_blank" rel="noreferrer" aria-label={tx.label+' transaction on Solana Explorer'}>{tx.label} ({tx.delta}) <code>{cut(tx.sig)}</code></a>
            </div>)}
          </div>
          <p className="fine"><Link href="/check">Reclaim surplus SOL in the app</Link></p>
        </article>

        <article className="proof-card">
          <span className="micro">BURN &amp; CLOSE · 15 DEC 2026</span>
          <h3>+0.000674475 SOL</h3>
          <p>Burned 1,000 of an unpriced airdropped token with no market and closed its account in one transaction with a <code>last-bid:burn:v1</code> memo (0.000754475 SOL deposit back, 0.00008 SOL total fee).</p>
          <div className="proof-signatures">
            <div className="proof-signature"><a href={explorer('tx',REAL_BURN,'mainnet-beta')} target="_blank" rel="noreferrer" aria-label="Burn transaction on Solana Explorer">Burn <code>{cut(REAL_BURN)}</code></a><CopySignature signature={REAL_BURN} label="Copy burn signature"/></div>
          </div>
          <p className="fine"><Link href={'/receipts?signature='+REAL_BURN}>Open burn receipt record</Link></p>
        </article>
      </div>
    </section>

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

    <section className="shell landing-section" aria-labelledby="explore-title">
      <p className="micro section-index">EXPLORE LAST BID</p>
      <h2 id="explore-title">Every section from one front door</h2>
      <div className="front-door-grid">
        <Link className="proof-card front-door-card" href="/check">
          <span className="micro">APP</span>
          <h3>Check a wallet</h3>
          <p>Paste any public Solana address or connect a wallet to get fee-aware sell, burn, and surplus reclaim checks.</p>
        </Link>
        <Link className="proof-card front-door-card" href="/receipts">
          <span className="micro">RECORDS</span>
          <h3>Receipts &amp; 2026 packet</h3>
          <p>Verify finalized sale or burn signatures, scan a wallet and year, and export CSV, PDF, JSON, or Form 8949-style worksheets.</p>
        </Link>
        <Link className="proof-card front-door-card" href="/how-it-works">
          <span className="micro">DETAILS</span>
          <h3>How it works &amp; limits</h3>
          <p>Read the full comparison rules, CoinGecko API usage, recorded cases, pilot notes, and limits.</p>
        </Link>
      </div>
      <p className="front-door-legal">Documentation and policies: <Link href="/privacy">Privacy policy</Link> · <Link href="/terms">Terms of use</Link></p>
    </section>

    <section className="shell landing-section landing-final">
      <div className="hero-actions landing-actions"><Link className="primary" href="/check">Launch app</Link><Link className="secondary" href="/check?example=1">Try a real example</Link></div>
      <p className="fine">Price data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>. Bids by Jupiter. Verifiable on-chain records with disposal dates when available. Share them with your tax adviser. Not tax advice.</p>
    </section>
  </main>;
}
