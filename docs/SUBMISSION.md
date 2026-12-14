# Last Bid - submission answers

Long Tail - Consumer Apps with CoinGecko Data - deadline 15 Dec 2026 23:59:59 UTC

The form fields below follow the listing. Fill each `<!-- ... -->` placeholder only once that link or fact is verified.

**How to read the claims below.** Each behaviour is marked one of three ways.
- **Live:** runs against real providers when you use the app.
- **Recorded:** a stored, dated observation. It is replayed, not re-run.
- **Fixture-tested:** covered by automated tests with mocks. Not yet done with a real wallet or a real sale.

## Live app or demo link

https://lastbid.gudman.xyz

## 1. Public GitHub repository

https://github.com/Ridwannurudeen/last-bid

## 2. Demo video, up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link

<!-- VIDEO-URL -->

## 3. Project name and one-line pitch

**Last Bid.** Before you burn a Solana token, Last Bid checks what someone will still pay for it and whether selling would leave you better off.

## 4. What role does CoinGecko API play in your project?

CoinGecko's onchain data decides which balances in a wallet are worth investigating before a cleanup, and it turns the answer into dollars. Jupiter supplies the bid. CoinGecko says what the market reports about the same balance, so a missing price, a small pool or a price far from the bid becomes a question the holder can ask.

- **Market questions (live).** Using `/onchain/networks/solana/tokens/{mint}` (price, reserves summed across pools, activity), the app offers questions above the list: **No reported price**, **Small markets (under $500 in pools)**, **Price differs from offer** (bid at least 2x or at most half of the market estimate) and **Previously bought**. Each is shown only when loaded rows give evidence. Choosing one changes which balances are ticked, their order, the reason on each row and the headline. A failed market read is shown as "market unknown", apart from "no reported price".
- **Dollars (live).** `/simple/price?ids=solana` gives a timestamped SOL/USD rate. It converts the bid and the estimated sale-versus-burn difference. A stale or missing rate leaves dollars unknown and SOL figures stay. A personal minimum ("only show differences of at least $0.10 / $0.50 / $1") uses that rate and hides only clear sells, never uncertain results.
- **Purchase discovery (live, partial).** `/onchain/networks/solana/wallets/{address}/trades` lists the wallet's own SOL/USDC buys over the last 90 days. The button "Look for tokens you bought before" matches them to held mints and returns up to eight accounts. A match means the wallet bought that mint, not that this account received it. History is bounded and can be incomplete, and the app says so. It never claims a token was not bought.
- **Cost-basis context (live).** The same wallet-trades endpoint plus `/coins/{id}/history` price three kinds of cost basis, kept apart and never merged. `/onchain/wallets/{address}/pnl` is a coverage check only.
- **Pool and activity checks (live).** `.../tokens/{mint}/pools`, `.../tokens/{mint}/trades` and `.../pools/{pool}/trades` run only for dust or no-route balances.

Missing data shows as unknown, never as zero. In the bid check and the sell path, CoinGecko values are display-only: they stay out of the exit evidence hash, the memo, the exports and the browser recovery record. The scan's own evidence record does include CoinGecko-derived checks. The app credits CoinGecko API with a link next to the values it shows and on the result card, and credits GeckoTerminal when that is the keyless source.

**What we saw (recorded, 13 Dec 2026).** In one read-only check of one public wallet, 8 of its 6,280 token accounts were loaded. Seven had no reported CoinGecko price and all seven had a buyer. All seven simulated cleanly. Four were estimated to return 0.011497297 SOL (about $0.66 at the stored $57.35 rate) more by selling than by burning. One balance was 87.6% of that. Three were not ahead. Nothing was sold. The "Small markets" question narrows the same recording to 2 balances and a different headline (1 worth a second look, about $0.05).

## 5. How does your project use Solana?

- **Reading (live).** It reads every token account and raw balance under SPL Token and Token-2022, with exact mint and account identity.
- **Bid check (live).** It asks Jupiter for an order on the exact full balance with the holder as taker, then simulates that unsigned transaction on mainnet (`sigVerify:false`, replaced blockhash). It needs no wallet and returns nothing that can be signed. A failed simulation blocks the sale. Charges paid by someone else are left out. A positive charge with no stated payer counts against the holder and marks the answer provisional.
- **Selling (fixture-tested).** **Review this balance** stores the chosen balance and requests nothing. After connecting a Wallet Standard wallet it re-checks owner, account, mint and amount, fetches a fresh order and simulation, and lists any material change before review. The holder then sees burn and sell side by side, signs the swap, then signs a Memo receipt that closes the emptied account or stays memo-only if the swap closed it. Recovery after a reload finishes the receipt without selling twice.
- **Receipt (fixture-tested).** From the receipt signature, Last Bid rereads both finalized transactions, verifies the exact balance and closure, and reports what was received, fees, the account deposit and the wallet's total change. CSV, PDF and JSON label the venue **Jupiter sale (order evidence matched)** only when archived order evidence matches the hash, otherwise **Swap (venue not verified)**. A result card (PNG) is made in the browser on request and uploaded nowhere.

<!-- REAL-SALE --> **No real sale has been completed.** The sale, receipt and result-card flow was exercised with fixtures and a mock wallet that rejects every signature. The complete-receipt screen was reached from a saved-sale fixture. A real wallet journey is pending.

## 6. Team members' X handles

<!-- X-HANDLES -->

## 7. Any feedback on building with CoinGecko API? (optional)

Wallet trade history and market activity have different coverage, and a builder cannot tell from one response whether it is complete. A per-source completeness flag and a last-indexed time would let apps say "unknown" with confidence instead of guessing. The exact-mint token endpoint was the most useful single call. Its `total_reserve_in_usd` across pools, next to a live bid, makes the gap between a market mark and a quoted bid visible.

## Description (for the listing's free text, if offered)

Wallet cleaners burn tokens they call dead. Last Bid asks whether anyone would still pay for them. It asks Jupiter for the live bid on the exact balance with the holder as taker, simulates that sale unsigned, and compares selling and closing against burning and closing, including the holder's fees. CoinGecko's onchain data decides which balances to look at first: no reported price, small pools, a price far from the bid, or a token the wallet bought before.

**Try it without a wallet.** Press **Try a real example** to open a recording from 13 December 2026 (**recorded**): seven balances with no reported price, four with a clear estimated benefit from selling, 0.011497297 SOL (about $0.66) in total, from 8 of 6,280 accounts in one public wallet. Nothing was sold. Or paste any public address and press **Check** (**live**): up to eight checks run one at a time within limits, results appear as they arrive, and nothing returned can be signed.

**Evidence.** On 11 Dec we rechecked 234 balances from four selected wallets (**recorded**). 225 amounts still matched, and 222 of those produced clean unsigned simulations. The recheck produced 40 clean simulations from 42 quoted under $0.10 on 10 Dec. Of those, 26 beat Jupiter's reported swap fees and 14 fell short. No trades were sent. Source: `census/EXECUTION.md` and `census/execution-check-2026-12-11.json`. These wallets were selected, so neither result says how common a gain is. A pre-registered holdout comparison is committed in `docs/proof/comparison.md`. <!-- STUDY-RESULTS --> It has not run, so there are no results to report.

**Not yet shown.** <!-- REAL-SALE --> The sale and receipt flow is fixture-tested. A real wallet sale has not been completed.

Sol Incinerator, Pristine, TailSweep and SOLTidy already sell some small balances; `docs/BURN_RULES.md` describes their rules. Last Bid's difference is a fee-aware sell-or-burn answer for each exact balance, CoinGecko market questions that surface balances with no reported price or small pools, a break-even, and a receipt reader (fixture-tested).

Demo address for a live check: <!-- DEMO-ADDRESS -->. Ownership of the work and the first-commit date: <!-- OWNER-CONFIRM: no earlier project or code was reused -->

Screenshots: `web/docs/screenshots/01-first-screen.png`, `02-first-screen-375.png`, `03-recorded-result.png`, `04-market-questions.png`.

Powered by [CoinGecko API](https://www.coingecko.com/en/api). Not tax advice.
