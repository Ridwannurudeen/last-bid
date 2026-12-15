# Last Bid

**Before you burn a Solana token, paste any public address and get a fee-aware verdict on the exact balance: sell, burn, or keep it and reclaim the surplus deposit. Simulated, no wallet connected.**

[Live app](https://lastbid.gudman.xyz) · [Demo video](https://youtu.be/iSHzBwUVkbo) · [Repository](https://github.com/Ridwannurudeen/last-bid)

Built for the Long Tail hackathon, Consumer Apps with CoinGecko Data track, where CoinGecko API data is core to the product. It sits in Consumer rather than Trading because the user is a person with a junk-filled wallet, not a trader, built around the track's lens: "could someone new to crypto use it without help".

**Judge route** (about three minutes, no wallet needed)
1. Open the landing page (`/`). Under **Three live mainnet actions, verified end to end**, each card (a sale, a deposit reclaim, a burn) links its finalized transactions on Explorer. Further down, the BUAD proof case has **See the numbers**.
2. Press **Try a real example** (it opens `/check?example=1`). Two small-market balances carry the same CoinGecko signal, no reported price and under $500 in indexed pools, and get opposite answers: selling Stockcat was estimated to beat burning by about $0.05, selling "people out of resources" was not. Each row sets the CoinGecko reading beside the gross Jupiter offer. The **Wallet-wide deposits** box shows `4.685 SOL` (about $269) of surplus deposit across 6,280 accounts, before fees.
3. Under the headline figure, open **Why this result?** and pick **All with a buyer · 7**. Selling four of the seven was estimated to beat burning. Expand **3 results where selling wasn't ahead** for the three where burning wins.
4. On **Check** (`/check`), paste any public Solana address and press **Check** for a live result.
5. On **Receipts** (`/receipts`), press **View a real receipt** to load the [14 Dec 2026 mainnet sale](https://lastbid.gudman.xyz/receipts?signature=ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba). Then open **Tax records and downloads**: press **Build disposal packet**, switch USD/EUR/GBP, tick **Use CoinGecko wallet-estimate basis where available** (`estimate`) or enter your own cost basis (kept in the browser), and export disposal records or a Form 8949-style worksheet as CSV or PDF. **Find records for year** collects up to 50 records for one wallet and year. The worksheet is for your tax adviser. It is not a filed form and not tax advice.
6. **How it works** (`/how-it-works`) holds the method, the recorded evidence and the limits.

**The CoinGecko moment.** CoinGecko data prioritized seven balances with no reported price on 13 Dec. A burn-if-unpriced rule would skip the check. Jupiter quoted all seven.

**Proof case: BUAD** (lamports). A swap-only rule says sell: 2,758 bid − 5,248 fees = −2,490, better than a −5,000 burn. So does the whole-wallet change (+1,202,085).<br>
**Last Bid says burn.** Sale alone: **−144,115**. The 1,346,200 pump.fun volume-account refund was [available without a trade](scripts/verify-proof.mjs) (14 Dec simulation).

**Why now.** [SIMD-0437](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0437-incremental-rent-reduction.md) cut the 165-byte deposit from 2,039,280 to 754,475 lamports. New accounts return less on closure. On 14 Dec this wallet held **9.549 SOL** in deposits across all 6,342 of its token accounts (not just the 8 checked), with **4.685 SOL** (about $269) gross surplus across 6,280 accounts above minimum before fees; so far **0.063623308 SOL** was reclaimed from 50 of those accounts on the live site in three finalized transactions, keeping every token. Each balance now shows the surplus you can withdraw while keeping the token. A connected wallet can reclaim it in batches it signs itself, each simulated first.

**Others.** [Pristine](docs/BURN_RULES.md) and [Last Call](https://github.com/LeonardoRyuta/last-call) also check Jupiter before cleanup. SOLTidy, TailSweep, Raven, Sol Incinerator and SolDuster cover sales, burns or surplus withdrawal. Our focus: a wallet-free verdict on the exact balance after fees.

## Appendix

### Recorded check

[One public wallet, 13 Dec 2026](web/ui/recorded-check.json). The recording loaded **8 of 6,280 accounts**. All seven unpriced balances simulated cleanly. Selling four was estimated to beat burning by **0.011497297 SOL** in total, about **$0.66** at the stored $57.35/SOL. UpsidedownAnsem accounted for 87.6%. Three were not ahead. This is a replay, not a new request, a realized payout or a sample of typical wallets.

| Landing page | Recorded example check | Receipts & 2026 packet |
| --- | --- | --- |
| ![Landing page with hero and What is at stake](web/docs/screenshots/01-landing.jpg) | ![Recorded example check with deposit summary and ranked balances](web/docs/screenshots/02-check-example.jpg) | ![Receipts page with Year-end packet and 2026 disposal record](web/docs/screenshots/03-receipts-2026-packet.jpg) |

### What was built during the hackathon

The first commit is dated 9 December 2026, and no earlier project or code was reused. This repository covers CoinGecko market questions (with batched `/tokens/multi/` lookup and inline CoinGecko/Jupiter row badges) and purchase discovery, the bid check, unsigned simulation and verdicts, sale review and optional **Burn & get record** (`last-bid:burn:v1` memo), receipts, wallet-and-year scan, 50-record year-end packets (with one-click 2026 packet loading, export-time CoinGecko wallet-estimate basis, browser-only user-entered basis, and Form 8949-style CSV/PDF worksheets), cards and exports, static page caching (`force-static` + `s-maxage=300`), the replay and studies.

### How it works

1. Read accounts under both token programs. Refuse frozen, delegated and unsupported balances. Market questions filter and prioritize checks: **No reported price**, **Small markets** (under $500), **Price differs from offer** (at least double or at most half the mark), **Previously bought**. Missing market data is not a zero price.
2. Run up to eight selected checks in sequence. Request a Jupiter Swap v2 order to SOL for the entire raw balance with the holder as taker. Exclude JupiterZ because it needs a market maker's co-signature.
3. Count only holder-paid charges. An unknown payer on a positive fee counts provisionally. Missing amounts or incomplete fees prevent a clear verdict. The unsigned sale must empty or close the exact source. A failed simulation blocks the sale.
4. Compare selling plus a receipt against burning and closing. Each path budgets one 5,000-lamport signature beyond any swap. The original deposit cancels if returned to the holder. Strip unrelated refunds and add back separately refundable deposits the holder funded. When attribution fails, do not count a win.
5. In plain terms, **Sell** means a buyer's offer beats burning after fees, **Burn** means burning returns more than the offer, **Tie** means both come out even, **Depends on the fill** means the lowest quoted fill could wipe out the gain, **Can't say** means fees or data are incomplete, and **Failed sale** means the simulated sale did not go through; in simple form, the app shows **Sell**, **Burn**, **Keep and reclaim**, or **No confirmed offer**.
   Read **Sell**, **Burn**, **Tie**, **Depends on the fill** (the minimum could erase the margin), **Can't say** or **Failed sale**. Selling is still preferred when it beats burning; if you choose to burn instead, **Burn & get record** is an optional one-transaction burn-and-close with a Last Bid memo that returns the account deposit to the holder. Filtering by dollar difference hides only clear sells and needs a fresh rate.

**BUAD (The Bull Toad) arithmetic.** Compare `preview.terms.quote` and `preview.simulation` in the recording. The swap-only shortcut omits the separate sale receipt. The full comparison includes that fee and the equal burn-and-close cost. The independent pump.fun refund is not a bid. The whole-wallet shortcut also misclassifies wifbike and POOR. Disagreements across the seven recorded balances: 1/7 vs swap-only, 3/7 vs whole-wallet, and 0/7 vs strict bid > fees (a strict bid-above-fees rule agreed on all seven). This seven-row illustration is not a holdout study or evidence of superiority.

### Verify the refund and deposits

After [setup](#run-it-locally), run `node scripts/verify-proof.mjs` or add a public wallet as its only argument. It uses public mainnet RPC, no keys, and unsigned simulations (`sigVerify: false`). It reads current state, not historical bids. RPC limits or account changes can affect reruns.

| 14 Dec 2026 reference snapshot | Accounts | With surplus | Surplus (lamports) |
| --- | ---: | ---: | ---: |
| SPL Token | 357 | 354 | 259,823,610 |
| Token-2022 | 5,985 | 5,926 | 4,425,555,945 |
| Total | 6,342 | 6,280 | 4,685,379,555 |

The reference snapshot held 9,549,340,830 lamports. A **02:20 UTC** recheck found one additional classic account at minimum: 6,343 accounts, 9,550,095,305 lamports, unchanged gross surplus. The 6,280 accounts above minimum on 14 Dec are not the 13 Dec inventory count.

- Simulated pump.fun closure alone: **1,346,200 gross, 1,341,200 net** after a 5,000-lamport fee.
- Simulated `WithdrawExcessLamports`: a 165-byte classic account went from 1,488,440 to 754,475 and a 170-byte Token-2022 account from 1,513,840 to 767,350. Both retained their token data. These two examples do not prove every surplus is recoverable or worth a fee.

### How CoinGecko API is used

**Powered by [CoinGecko API](https://www.coingecko.com/en/api).** Jupiter supplies the bid. CoinGecko says what the market and the holder's history show about the same balance.

| Endpoint | What it does in Last Bid |
| --- | --- |
| `/simple/price?ids=solana` | Converts the Jupiter SOL bid and estimated sale-versus-burn difference to dollars using a timestamp-checked rate. A missing or stale rate leaves the dollar values unknown. |
| `/onchain/networks/solana/tokens/multi/{addresses}` | Batches up to 30 mints per request during wallet scans for market mark, summed pool reserves, 24-hour volume and last trade, falling back to single-mint lookups when needed. |
| `/onchain/networks/solana/tokens/{mint}` | Single-mint market mark, reserves summed across indexed pools, 24-hour volume and last trade. Price and reserves drive the batch order, inline row badges and the illustrative rule used in the wallet-wide comparison. |
| `/onchain/networks/solana/tokens/{mint}/pools` | Checks indexed pool reserves, but only after a dust or no-route quote. |
| `/onchain/networks/solana/tokens/{mint}/trades`, `/onchain/networks/solana/pools/{pool}/trades` | Seven-day activity, checked only when pool reserves are low. Missing coverage stays unknown. It never counts as inactive. |
| `/onchain/networks/solana/wallets/{address}/trades` | Wallet trades for the **wallet estimate** (including export-time disposal-packet basis when opted in), and for a **confirmed buy** into the exact account. |
| `/coins/{id}/history` | The SOL or USDC price on the purchase date, which prices **remaining lots** reconciled from Solana history and translates export-time wallet-estimate basis to the report currency. |
| `/onchain/wallets/{address}/pnl?networks=solana` | A coverage check only. It is never used as the cost basis. |
| `/coins/solana/market_chart/range`, `/onchain/networks/solana/pools/{pool}/ohlcv/day` | Settlement-time SOL/USD/EUR/GBP prices (cached per UTC hour bucket) for mainnet disposal records (proceeds, fees, returned deposit separated; confirmed-buy, user-entered or estimate cost basis kept distinct) and dated pool context in Devnet program-sale reports. |

The wallet estimate, exact-account buy and reconciled remaining lots stay separate. Unknown history is not zero.

**Storage.** CoinGecko values stay out of the mainnet exit hash, memo and recovery record; settlement-time CoinGecko SOL prices are added at export time to disposal records. The scan's mint feed retains evidence in memory for up to ten minutes. Recorded examples include dated data. Devnet program evidence includes provider inputs. Without a key, token data falls back to [GeckoTerminal](https://www.geckoterminal.com/).

### How Solana is used

The app checks exact SPL Token and Token-2022 accounts on mainnet. It simulates the holder's unsigned Jupiter order before approval. A check is not a fill. A changed balance, route or price can change the answer.

**Sale and receipt (fixture-tested).** **Review this balance** saves the choice. On connection, Last Bid verifies owner, account, mint and amount, refreshes the order and simulation, and flags changes. A sale against a non-favorable or uncertain result requires **Sell anyway** when offered. The holder signs the swap in a Wallet Standard wallet, then a Memo receipt. The receipt anchors the evidence hash and swap signature, closing the emptied account unless already closed. A saved record supports finishing the receipt after reloading without a second sale.

**Find a completed sale or burn & year-end packet** reads finalized transactions, verifies the balance and closure and reports the wallet change. Burns initiated through Last Bid include a `last-bid:burn:v1:<evidenceHash>:<account>` memo inside the burn-and-close transaction and export with zero proceeds, returned deposit, fees and fiat values. Single receipts, all Last Bid receipts discovered for a wallet and UTC year (capped at 10,000 scanned transactions / 50 records per packet), or up to 50 manually pasted mainnet receipts from the same wallet export as CSV, PDF, JSON, or a Form 8949-style worksheet CSV/PDF in USD, EUR or GBP using settlement-time CoinGecko SOL prices, separating sale proceeds, fees and returned account deposits with a totals row (worksheet for your tax adviser; not a filed form; not tax advice; US-style layout, other countries may differ). Confirmed-buy cost basis wins when recorded; holders can also enter per-record cost basis in the browser (labelled `entered by you`) or opt into CoinGecko wallet estimates where available (labelled `estimate`), never mixing labels. CSV, PDF and JSON identify Jupiter or pre-burn evidence only when archived order evidence matches the hash and scope. Optional share cards are created locally in the browser.

### Others in this space

[Market rules and pinned versions](docs/BURN_RULES.md) describe Pristine, TailSweep, SOLTidy, Sol Incinerator, last-call and sol-cleanup. The older last-call snapshot is distinct from Last Call's current documented Jupiter sale preview. [Raven](https://ravenwallet.pro/blog/sell-or-burn-solana-dust) covers sell-versus-burn economics. [Sol Incinerator](https://sol-incinerator.com/blog/withdraw-excess-lamports-solana) and [SolDuster](https://solduster.com/blog/reclaim-excess-rent-solana) describe withdrawing excess without burning.

### Evidence and limits

- **One real mainnet sale is documented (owner-run, small).** On 14 Dec 2026 at 14:25 UTC the builder sold the full balance of deBridge (22.308083, mint `DBRiDgJAMsM95moTzJs7M9LnkGErpbv9v6CUR1DXnUu5`) from their own wallet, using the live site, through Jupiter Swap v2 (routed via DFlow). [Sale transaction](https://explorer.solana.com/tx/kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf). [Receipt transaction](https://explorer.solana.com/tx/ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba), a memo `last-bid:exit:v1:<evidenceHash>:<sale signature>` that closed the emptied token account and returned the deposit. [Receipt lookup](https://lastbid.gudman.xyz/receipts?signature=ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba). Before the sale Last Bid estimated selling 0.005331805 SOL ahead of burning (about $0.31). Observed: 0.005338698 SOL received, fees -0.000086895 SOL, deposit returned 0.00203928 SOL, total wallet change +0.007291083 SOL. This is one sale of a small amount. It shows the end-to-end path (check, sell, on-chain receipt) on mainnet, not market-wide results. Other than this sale, receipt lookup, recovery and cards were tested with fixtures and a mock wallet. The same day surfaced and fixed real issues: Jupiter's new DFlow and OKX routers, and Phantom adjusting receipt transactions.
- **One real surplus reclaim is documented (owner-run).** On 15 Dec 2026 the builder reclaimed surplus deposits from 50 of their own token accounts on the live site, keeping every token. The review simulated 0.063690808 SOL after base fees. Phantom added a priority fee when signing, which Last Bid accepts only within a 0.001 SOL cap. Observed: three finalized transactions, total wallet change +0.063623308 SOL, token balances unchanged in each. [1](https://explorer.solana.com/tx/5cSQJWya27acUs3bAFAYWrMGxUu6t6B72t3DjMezQsYmJWB2VvJK7JPAM1pLgTMQpnxbdvY18Dsi9HzBudpJrXaw) (+0.024236924), [2](https://explorer.solana.com/tx/2mJNf5F4TqrogftFCgV5rSgpjMQftEN2UZs4eZfi8hX4wtDWWrjBVFWH355MzfjHQ133b9gouP1YdR3DUHkNsoEW) (+0.024415279), [3](https://explorer.solana.com/tx/5er2txicWKYm63gEph5PTF6uBTsi17J3sE4kKn3m7KChXRdd8zvXtgyZa4pfafQ4Xaff7HCF8DizZSoxzLt51Zcx) (+0.014971105). This first attempt surfaced and fixed three real issues: a relay crash, the reclaim sharing a rate limit with token checks, and Phantom adding a priority fee.
- **One real burn and close is documented (owner-run).** On 15 Dec 2026 the builder burned the full balance (1000) of an unpriced airdropped token with no market (mint `AdehkZm6uMeCFuKyL7HNGfXh3oN3BQ1VuwF3B4A6f2Rg`) and closed its account on the live site. [Burn transaction](https://explorer.solana.com/tx/2nFm2WMVKJpTfX1hBt5kY3EasxY8aaAkGX5trzCe9xik2hKTuTAYnUzkDVbPPXA26kb3Whnyy6zj4wMFWB85CwEc) with a `last-bid:burn:v1` memo receipt. [Receipt lookup](https://lastbid.gudman.xyz/receipts?signature=2nFm2WMVKJpTfX1hBt5kY3EasxY8aaAkGX5trzCe9xik2hKTuTAYnUzkDVbPPXA26kb3Whnyy6zj4wMFWB85CwEc). Reviewed: 0.000754475 SOL deposit back, 0.000005 SOL base fee. Observed: Phantom added priority fee and Lighthouse checks (total fee 0.00008 SOL), wallet change +0.000674475 SOL. Two earlier attempts were rejected by Solana before execution and sent nothing.
- **Holder pilot (pre-registered, 14 Dec).** Five Solana holders took part, three of them strangers. Shown two refund-trap tokens where burning was right, they chose burn **1/5** times from the plain bid, fees and simulation, and **4/5** with Last Bid's view (3 improved, none got worse). A small sample, not proof. [Results and limits](docs/proof/pilot-v2-results.md)
- [11 Dec execution study](census/EXECUTION.md) · [Rows](census/execution-check-2026-12-11.json). Of 234 balances from four selected wallets, 225 still matched and 222 simulated cleanly. Of 42 quoted under $0.10 the previous day, 40 simulated cleanly: 26 above reported swap fees (+10,306,615 lamports), 14 below (−645,679). These are quote margins, not full sell-versus-burn comparisons. The earlier study did not check signer count or source end state.
- **Earlier recorded checks:** Solana Inu +41,544 lamports and Super Inu Protocol −6,663 use the 11 Dec quote margins. WarHound had the largest bid of the three and failed simulation. The [CoinGecko observations](web/ui/model.ts) are from 12 Dec.
- The [holder pilot](docs/proof/pilot-v2-results.md) ran under [protocol v2](docs/proof/comparison.md) after v1 closed with zero enrolment. Its automated part gave no numeric comparison: 13 of 19 accounts got no Jupiter quote, 4 were unsupported, and both bid rows abstained on an unreadable burn simulation. The walkthrough result is five people on two burn cases. The earlier [five-wallet gate](census/REPORT.md) was inconclusive. Neither these selected wallets nor the recording establish prevalence.
- Census JSON now replaces wallet addresses with `h:` plus the first 16 hex digits of SHA-256 of the address text. Links containing those labels are historical references, not working provider URLs. The original cohort pin applies to the unredacted input required by `scripts/census.ts`, not the public redacted copy. Historical commits and token-account data can still identify holders.
- Purchase discovery covers at most four pages per 30-day window over 90 days, up to eight accounts. A wallet-level buy does not identify which account received it. An absent record does not prove no purchase.

### Run it locally

Use Node 24.10 or later and npm. From the repository root:

```sh
npm run setup
npm run dev:web
```

In Windows PowerShell, use `npm.cmd run setup` and `npm.cmd run dev:web` if execution policy blocks the npm shim. Open [localhost:3000](http://localhost:3000).

- **`dev:web` strips provider keys.** Example and the wallet-free check are available. Keyless inventory dollar values stay unknown. Token market data uses GeckoTerminal, and the detailed comparison and holder check can convert a bid with a fresh public CoinGecko SOL/USD rate.
- **For CoinGecko data and cost basis**, copy [`.env.example`](.env.example) to `web/.env.local` and set `COINGECKO_API_KEY` (a Pro or Analyst key). `JUPITER_API_KEY` and `MAINNET_RPC_URL` are optional. Then run `npm --prefix web run dev`.

Never commit keys. The template holds names only.

### Tests

```sh
git config --local core.hooksPath .githooks
python scripts/check-secrets.py --cached
npm test
npm --prefix web test
npm --prefix web run typecheck
npm run test:ci
```

The CI command also builds the app and runs a loopback HTTP smoke test. The [browser smoke](web/tests/browser-smoke.cjs) covers cold entry, keyboard and phone layouts, provider failures, ranked checks, filters, sale review and blocked simulations.

### Devnet program

An earlier design used an Anchor vault program. It sits outside the judged flow:
- It is deployed on Devnet only, at [`8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB`](https://explorer.solana.com/address/8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB?cluster=devnet), for test fixtures.
- It uses a server evidence signer.
- It is not deployed on mainnet.

[On-chain build and tests](onchain/README.md) · [Local validator stack](docs/local-stack.md) · [Windows and WSL](docs/windows-local.md) · [Architecture](docs/architecture.md) · [Evidence specification](docs/EVIDENCE_SPEC.md) · [Report method](docs/reporting.md)

Not tax advice. Records are documentation only.
