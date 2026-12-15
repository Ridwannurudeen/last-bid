import type {Metadata} from 'next';
import Link from 'next/link';
import {MarketGraphic} from '../../ui/icons';
import {RecordedCases} from '../../ui/recorded-cases';
export const dynamic = 'force-static';
export const metadata: Metadata = {title: 'How it works', description: 'How Last Bid compares selling with burning: the method, the recorded evidence and the limits.'};
export default function HowItWorks() {
  return <main id="main">
    <section className="about"><div className="shell about-inner">
      <div className="about-copy"><p className="micro section-index">ABOUT</p><h1 className="page-title">Why check before you burn</h1>
        <p>Wallet cleaners burn tokens they call dead. Last Bid asks Jupiter for a live bid on the exact balance first, simulates the sale, and shows what selling returns compared with burning. Selling is still preferred when it beats burning, and if you sell, you can get an on-chain receipt for the sale and the account closure; if you choose to burn instead, an optional burn-and-close transaction burns the balance, closes the account, returns the deposit to the holder, and writes a Last Bid memo receipt.</p>
        <div className="hero-actions"><Link className="primary" href="/check">Check a wallet</Link></div></div>
      <div className="graphic-wrap"><MarketGraphic/><p className="micro">ILLUSTRATION ONLY</p></div>
    </div></section>

    <section id="method" className="method"><div className="shell method-inner"><div><p className="micro section-index">METHOD</p><h2>Show your work.</h2><p>Three independent records, one clear decision.</p></div><div className="steps"><div><span className="micro">01 / ROUTE</span><h3>Is there a live bid?</h3><p>Jupiter quotes the exact full balance with your wallet as the taker. The sale is simulated before your wallet is asked to sign.</p></div><div><span className="micro">02 / MARKET</span><h3>Is there recent activity?</h3><p>CoinGecko shows trading pool sizes and recent trades. Missing evidence is shown as unknown, not as a zero price.</p></div><div><span className="micro">03 / RECEIPT</span><h3>What changed hands?</h3><p>The receipt anchors the evidence hash. It closes the emptied account if the sale itself left it open. It shows what moved in each transaction.</p></div></div></div></section>

    <section className="shell page-section" aria-labelledby="steps-title">
      <p className="micro section-index">THE COMPARISON, STEP BY STEP</p>
      <h2 id="steps-title">How a verdict is reached</h2>
      <ol className="plain-steps">
        <li><strong>Read the accounts.</strong> Token accounts under both token programs are read. Frozen, delegated and unsupported balances are refused. Market questions only filter and prioritize which balances get checked: no reported price, small markets (under $500), price differs from the offer, and previously bought.</li>
        <li><strong>Ask for a bid.</strong> Up to eight selected balances are checked one at a time. Each asks Jupiter Swap v2 for an order to SOL for the entire raw balance with the holder as taker. JupiterZ is excluded because it needs a market maker&apos;s co-signature.</li>
        <li><strong>Count the fees.</strong> Only holder-paid charges count. An unknown payer on a positive fee counts provisionally. Missing amounts or incomplete fees prevent a clear verdict. The unsigned sale must empty or close the exact source account, and a failed simulation blocks the sale.</li>
        <li><strong>Compare with burning.</strong> Selling plus a receipt is compared with burning and closing. Each path budgets one 5,000-lamport signature beyond any swap, and the original account deposit cancels if it returns to the holder. Unrelated refunds are stripped out. When attribution fails, no win is counted.</li>
        <li><strong>Read the verdict.</strong> Sell, Burn, Tie, Depends on the fill (the minimum could erase the margin), Can&apos;t say, or Failed sale. Selling is still preferred when it beats burning. If you choose to burn, use Review burn and close to prepare an optional single transaction (burn, close, and Last Bid memo) that returns the deposit to the holder.</li>
      </ol>
    </section>

    <section id="evidence" className="shell page-section" aria-labelledby="evidence-title">
      <p className="micro section-index">EVIDENCE</p>
      <h2 id="evidence-title">What the recorded checks showed</h2>
      <p className="data-attribution"><a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data: CoinGecko</a></p>
      <RecordedCases/>
      <div className="notice-plain"><h3>BUAD (The Bull Toad), in lamports</h3>
        <p>A shortcut using the wallet balance alone would have suggested selling. The simulation included a separate refund. Once it was removed, burning was estimated to cost less.</p>
        <p>A swap-only rule would also have suggested selling: 2,758 bid − 5,248 fees = −2,490, better than a −5,000 burn. The whole-wallet change was +1,202,085, including a 1,346,200 pump.fun volume-account refund available without a trade. The swap lost 144,115 lamports after removing the separate refund. Including the receipt, selling cost 149,115 lamports. Burning cost 5,000 lamports, leaving burning ahead by 144,115. Disagreements across seven recorded balances: 1 of 7 against swap-only, 3 of 7 against whole-wallet, 0 of 7 against strict bid above fees.</p></div>
      <div className="notice-plain"><h3>Holder pilot, pre-registered, 14 Dec 2026</h3>
        <p>Five Solana holders, three of them strangers to the builder, were shown two refund-trap tokens where burning was right. With the plain bid, fees and simulation, <strong>1 of 5</strong> chose burn. With the Last Bid view, <strong>4 of 5</strong> did. Three improved and none got worse.</p>
        <p className="fine">Part 1 of the pilot read the holders&apos; own wallets, read-only: 19 token accounts, 13 with no Jupiter quote, 4 unsupported, 2 with a bid, and none with a numeric comparison. Full results: docs/proof/pilot-v2-results.md in the <a href="https://github.com/Ridwannurudeen/last-bid" target="_blank" rel="noreferrer">repository</a>.</p></div>
    </section>

    <section id="year-end-records" className="shell page-section" aria-labelledby="records-title">
      <p className="micro section-index">YEAR-END RECORDS</p>
      <h2 id="records-title">Year-end records</h2>
      <p>Verifiable on-chain records with disposal dates when available. Share them with your tax adviser. Not tax advice.</p>
      <p>After a Jupiter sale, approve the separate on-chain receipt. A Last Bid burn-and-close has zero sale proceeds and includes a <code>last-bid:burn:v1</code> memo that commits to an evidence hash. An archived copy of the pre-burn evidence may be available. On <Link href="/receipts">Receipts</Link>, you can look up a single receipt, scan a wallet&apos;s finalized history for a calendar year (up to 10,000 transactions), or paste mainnet receipt signatures from the same wallet. The packet form has a limit of 50 signatures.</p>
      <p>You can export CSV, PDF, JSON, or a Form 8949-style worksheet CSV/PDF in USD, EUR, or GBP using CoinGecko API historical SOL reference prices at or before settlement, up to 90 minutes old. Sale proceeds, transaction fees, and returned account deposits are listed separately. For USD reports, a confirmed purchase takes priority when it is recorded in qualifying evidence. You can enter your own basis (labelled &ldquo;entered by you&rdquo;) or opt into CoinGecko wallet estimates where available (labelled &ldquo;estimate&rdquo;). See the <Link href="/privacy">privacy policy</Link> for how basis entries are handled. The Form 8949-style worksheet uses a US-style layout (other countries may differ) and is not a filed form or tax advice.</p>
    </section>

    <section id="limits" className="shell page-section" aria-labelledby="limits-title">
      <p className="micro section-index">LIMITS</p>
      <h2 id="limits-title">What this does not show</h2>
      <ul className="plain-steps bullets">
        <li><strong>A simulation is not a fill.</strong> The price can move before a real sale, so a clear result is an estimate, not a promise.</li>
        <li><strong>Five holders is a small sample.</strong> The paired result (3 improved, 0 got worse) has an exact McNemar p of 0.25. It is directional, not statistically significant. Both cases had the answer burn, and the builder ran the calls.</li>
        <li><strong>The recorded checks are replays.</strong> The recorded wallet check loaded 8 of 6,280 accounts. It is not a new request, a realized payout or a sample of typical wallets.</li>
        <li><strong>Market data can be missing.</strong> Missing data is shown as unknown. The checks cover the observed providers, not every possible market, and a fresh check is required before any sale.</li>
        <li><strong>A sale sells the whole balance.</strong> Last Bid never sells part of a token account.</li>
        <li><strong>Sales need two wallet approvals.</strong> One approves the sale, a second records the receipt. If you decline the receipt, the sale still stands and you can approve the receipt later.</li>
        <li><strong>Not tax advice.</strong> Records are documentation only. Tax treatment depends on your jurisdiction and circumstances.</li>
      </ul>
      <div className="hero-actions page-actions"><Link className="primary" href="/check">Check a wallet</Link><Link className="secondary" href="/receipts">Find a receipt</Link></div>
      <p className="fine">Token data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>. Bids by Jupiter.</p>
    </section>
  </main>;
}
