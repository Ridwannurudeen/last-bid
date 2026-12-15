# Last Bid - submission answers

Long Tail - Consumer Apps with CoinGecko Data - deadline 15 Dec 2026 23:59:59 UTC

The form fields below follow the listing. Fill the pending owner fields only when each link or fact is verified.

**How to read the claims below.** Each behaviour is marked one of three ways.
- **Live:** runs against real providers when you use the app.
- **Recorded:** a stored, dated observation. It is replayed, not re-run.
- **Fixture-tested:** covered by automated tests with mocks. Not yet done with a real wallet or a real sale.

## Live app or demo link

https://lastbid.gudman.xyz

## 1. Public GitHub repository

https://github.com/Ridwannurudeen/last-bid

## 2. Demo video, up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link

https://youtu.be/iSHzBwUVkbo

## 3. Project name and one-line pitch

**Last Bid.** Before you burn a Solana token, paste any public address and get a fee-aware verdict on the exact balance: sell, burn, or keep it and reclaim the surplus deposit. Simulated, no wallet connected. Older token accounts hold more SOL than today's minimum, and a connected wallet can withdraw that surplus while keeping every token, in batches it signs itself after an unsigned simulation (**fixture-tested and simulated**, no real reclaim yet).

## 4. What role does CoinGecko API play in your project?

CoinGecko's onchain data decides which balances in a wallet are worth investigating before a cleanup, and it turns the answer into dollars. Jupiter supplies the bid. CoinGecko says what the market reports about the same balance, so a missing price, a small pool or a price far from the bid becomes a question the holder can ask.

- **Market questions (live).** Using `/onchain/networks/solana/tokens/multi/{addresses}` (batched up to 30 mints per call, with `/onchain/networks/solana/tokens/{mint}` fallback for price, reserves summed across pools, activity), the app shows inline CoinGecko vs. Jupiter row badges and offers questions above the list: **No reported price**, **Small markets (under $500 in pools)**, **Price differs from offer** (bid at least 2x or at most half of the market estimate) and **Previously bought**. Each is shown only when loaded rows give evidence. Choosing one changes which balances are ticked, their order, the reason on each row and the headline. A failed market read is shown as "market unknown", apart from "no reported price".
- **Dollars (live).** `/simple/price?ids=solana` gives a timestamped SOL/USD rate. It converts the bid and the estimated sale-versus-burn difference. A stale or missing rate leaves dollars unknown and SOL figures stay. A personal minimum ("only show differences of at least $0.10 / $0.50 / $1") uses that rate and hides only clear sells, never uncertain results.
- **Purchase discovery (live, partial).** `/onchain/networks/solana/wallets/{address}/trades` lists the wallet's own SOL/USDC buys over the last 90 days. The button "Look for tokens you bought before" matches them to held mints and returns up to eight accounts. A match means the wallet bought that mint, not that this account received it. History is bounded and can be incomplete, and the app says so. It never claims a token was not bought.
- **Cost-basis context (live).** The same wallet-trades endpoint plus `/coins/{id}/history` price three kinds of cost basis, kept apart and never merged. `/onchain/wallets/{address}/pnl` is a coverage check only.
- **Pool and activity checks (live).** `.../tokens/{mint}/pools`, `.../tokens/{mint}/trades` and `.../pools/{pool}/trades` run only for dust or no-route balances.

Missing data shows as unknown, never as zero. In the bid check and the sell path, CoinGecko values stay out of the exit evidence hash, the memo and the browser recovery record. Receipt exports add settlement-time CoinGecko SOL prices in USD, EUR or GBP via `/coins/solana/market_chart/range` (deduplicated per UTC hour bucket; proceeds, fees and returned deposit separated; confirmed-buy, browser-only user-entered, or export-time CoinGecko wallet-estimate cost basis kept strictly separate). The scan's own evidence record includes CoinGecko-derived checks. The app credits CoinGecko API with a link next to the values it shows and on the result card, and credits GeckoTerminal when that is the keyless source.

**The CoinGecko moment (recorded, 13 Dec 2026).** We loaded 8 of 6,280 accounts in one public wallet. CoinGecko reported no price for seven balances. A rule that burns unpriced balances would discard all seven without checking. We prioritized them instead. Jupiter quoted every one. All seven simulated cleanly. Four were estimated to return 0.011497297 SOL (about $0.66 at the stored $57.35 rate) more by selling than by burning. One balance was 87.6% of that. Three were not ahead. Nothing was sold. The "Small markets" question narrows the same recording to 2 balances and a different headline (1 worth a second look, about $0.05).

## 5. How does your project use Solana?

**Proof case: The Bull Toad (BUAD), 13 Dec.** A swap-only shortcut subtracts 5,248 lamports in reported fees from a 2,758 bid. It favors selling: −2,490 looks better than a −5,000 burn because it omits the separate sale receipt. The raw wallet change also favors selling (+1,202,085). Last Bid says **burn**: after setting aside a 1,346,200 pump.fun volume-account refund, the sale itself is **−144,115**. The 5,000 receipt and burn fees cancel in the full comparison. An [unsigned 14 Dec simulation](../scripts/verify-proof.mjs) closed that volume account without trading: 1,346,200 gross, 1,341,200 after fees. The refund was not payment for BUAD.

Across the seven [recorded balances](../web/ui/recorded-check.json), the verdict differed from that swap-only shortcut on **1/7** and from the raw wallet change on **3/7**. A strict bid-exceeds-fees rule agreed on **7/7**. These are examples, not a general accuracy claim.

**Why now.** [SIMD-0437](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0437-incremental-rent-reduction.md) reduced the minimum deposit on a new 165-byte token account from 2,039,280 to 754,475 lamports. New accounts return less on closure. Older ones may have surplus. The [14 Dec snapshot](../README.md#verify-the-refund-and-deposits) measured 4.685 SOL above minimum across 6,280 of 6,342 accounts holding 9.549 SOL. This is before fees, not proceeds. Two unsigned withdrawals left the tokens in place. These two proof-script observations are separate from the app's surplus-reclaim batches, which are built and simulated unsigned (**fixture-tested and simulated**, no real reclaim signed yet).

- **Reading (live).** It reads every token account and raw balance under SPL Token and Token-2022, with exact mint and account identity.
- **Bid check (live).** It asks Jupiter for an order on the exact full balance with the holder as taker, then simulates that unsigned transaction on mainnet (`sigVerify:false`, replaced blockhash). It needs no wallet and returns nothing that can be signed. A failed simulation blocks the sale. Charges paid by someone else are left out. A positive charge with no stated payer counts against the holder and marks the answer provisional.
- **Selling (fixture-tested; one real mainnet sale).** **Review this balance** stores the chosen balance and requests nothing. After connecting a Wallet Standard wallet it re-checks owner, account, mint and amount, fetches a fresh order and simulation, and lists any material change before review. The holder then sees burn and sell side by side, signs the swap, then signs a Memo receipt that closes the emptied account or stays memo-only if the swap closed it. Recovery after a reload finishes the receipt without selling twice.
- **Receipt & disposal records (fixture-tested; one real mainnet receipt).** From one receipt signature, the one-click **Load real 2026 mainnet packet** button, a wallet-and-year history scan (capped at 10,000 finalized transactions / 50 records per packet), or up to 50 manually pasted mainnet receipt signatures from the same wallet, Last Bid rereads finalized transactions, verifies the exact balance and closure (for both sales and `last-bid:burn:v1` burn-and-close transactions), and reports what was received, fees, the account deposit and the wallet's total change. CSV, PDF, JSON, and a Form 8949-style worksheet CSV/PDF include settlement-time CoinGecko SOL prices in USD, EUR or GBP (with source and timestamp, and totals across the packet), keep confirmed-buy basis, browser-only user-entered basis (`entered by you`), and CoinGecko wallet estimates (`estimate`) strictly separate, and state "Worksheet for your tax adviser. Not a filed form. Not tax advice." (US-style layout; other countries may differ). Static pages (`/`, `/how-it-works`, `/receipts`) use `force-static` and `Cache-Control: public, s-maxage=300, stale-while-revalidate=3600`. Exports label the venue **Jupiter sale (order evidence matched)** or **Burn and close (pre-burn evidence matched)** only when archived order evidence matches the hash. A result card (PNG) is made in the browser on request and uploaded nowhere.

**One real sale on Solana mainnet (owner-run, small).** On 14 Dec 2026 at 14:25 UTC the builder sold the full balance of deBridge (22.308083, `DBRiDgJAMsM95moTzJs7M9LnkGErpbv9v6CUR1DXnUu5`) from their own wallet on the live site, through Jupiter Swap v2 (routed via DFlow). [Sale transaction](https://explorer.solana.com/tx/kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf). [Receipt transaction](https://explorer.solana.com/tx/ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba) (memo `last-bid:exit:v1:<evidenceHash>:<sale signature>`; it closed the emptied token account and returned the deposit). [Receipt lookup](https://lastbid.gudman.xyz/receipts?signature=ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba). Last Bid estimated selling 0.005331805 SOL ahead of burning (about $0.31) before the sale. Observed: 0.005338698 SOL received, fees -0.000086895 SOL, deposit returned 0.00203928 SOL, total wallet change +0.007291083 SOL. This proves the path from check to sale to on-chain receipt on mainnet. It is one sale of a small amount, not market-wide results. The sale, receipt and result-card flow was otherwise exercised with fixtures and a mock wallet that rejects every signature.

## 6. Team members' X handles

<!-- X-HANDLES -->

## 7. Any feedback on building with CoinGecko API? (optional)

Wallet trade history and market activity have different coverage, and a builder cannot tell from one response whether it is complete. A per-source completeness flag and a last-indexed time would let apps say "unknown" with confidence instead of guessing. The exact-mint token endpoint was the most useful single call. Its `total_reserve_in_usd` across pools, next to a live bid, makes the gap between a market mark and a quoted bid visible.

## Description (for the listing's free text, if offered)

A wallet can gain SOL on a bad sale. For BUAD, a separate account refund hid a loss. Last Bid separates that refund from what the buyer offered. It asks Jupiter for the live bid on the exact balance with the holder as taker, simulates that sale unsigned, and compares selling and closing against burning and closing, including the holder's fees. CoinGecko's onchain data decides which balances to look at first: no reported price, small pools, a price far from the bid, or a token the wallet bought before.

**Try it without a wallet.** Press **Try a real example** to open a recording from 13 December 2026 (**recorded**): seven balances with no reported price, four with a clear estimated benefit from selling, 0.011497297 SOL (about $0.66) in total, from 8 of 6,280 accounts in one public wallet. Nothing was sold. Or paste any public address and press **Check** (**live**): up to eight checks run one at a time within limits, results appear as they arrive, and nothing returned can be signed.

**Evidence.** On 11 Dec we rechecked 234 balances from four selected wallets (**recorded**). 225 amounts still matched, and 222 of those produced clean unsigned simulations. The recheck produced 40 clean simulations from 42 quoted under $0.10 on 10 Dec. Of those, 26 beat Jupiter's reported swap fees and 14 fell short. No trades were sent. Source: `census/EXECUTION.md` and `census/execution-check-2026-12-11.json`. These selected wallets do not show how common a gain is.

**Holder pilot (pre-registered, 14 Dec).** Five Solana holders took part, three of them strangers. Shown two refund-trap tokens where burning was right, they chose burn 1/5 times from the plain bid, fees and simulation, and 4/5 with Last Bid's view (3 improved, none got worse). Before seeing anything, 4/5 said they usually sell leftover tokens. [Results](proof/pilot-v2-results.md)

**Limits.** Five people is a small sample (paired p = 0.25). Both cases had the answer burn, and only Last Bid's view states a verdict. The automated part of the [protocol](proof/comparison.md) gave no numeric comparison: 13 of 19 holder accounts got no Jupiter quote and both bid rows abstained.

**Real sale, with limits.** One owner-run mainnet sale on 14 Dec 2026 (deBridge, full balance, Jupiter Swap v2 routed via DFlow) is documented: [sale](https://explorer.solana.com/tx/kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf), [receipt](https://explorer.solana.com/tx/ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba), [receipt lookup](https://lastbid.gudman.xyz/receipts?signature=ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba). Estimated 0.005331805 SOL ahead of burning; observed 0.005338698 SOL received, fees -0.000086895 SOL, deposit returned 0.00203928 SOL, wallet change +0.007291083 SOL. It is the builder's own wallet and a small amount. It shows the end-to-end path, not market-wide results. The same day surfaced and fixed real issues: Jupiter's new DFlow and OKX routers, and Phantom adjusting receipt transactions.

Other tools already quote sales or recover surplus. See the [pinned rules](BURN_RULES.md) and [current examples](../README.md#others-in-this-space). Last Bid's difference is a fee-aware sell-or-burn answer for each exact balance, CoinGecko market questions that surface balances with no reported price or small pools, a break-even, and a receipt reader (fixture-tested, plus one real mainnet receipt).

Demo address for a live check: press **Try a real example**, or paste any public Solana address. Ownership of the work and the first-commit date: the first commit is dated 9 December 2026, and no earlier project or code was reused.

Screenshots: `web/docs/screenshots/01-landing.jpg`, `02-check-example.jpg`, `03-receipts-2026-packet.jpg`.

Powered by [CoinGecko API](https://www.coingecko.com/en/api). Not tax advice.
