# Last Bid · submission answers

Long Tail · Consumer Apps with CoinGecko Data · deadline 15 Dec 2026 23:59:59 UTC

The form fields below follow the listing. Fill each `<!-- ... -->` placeholder only once that link or fact is verified.

## Live app or demo link

The listing asks for this in "What to submit", not as a numbered question. Put it in the description.

<!-- LIVE-APP-URL -->

## 1. Public GitHub repository

<!-- REPO-URL -->

## 2. Demo video, up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link

<!-- VIDEO-URL -->

## 3. Project name and one-line pitch

**Last Bid.** Last Bid checks whether a Solana balance can cover the cost of selling, and shows what the holder can document.

## 4. What role does CoinGecko API play in your project?

Jupiter gives the bid. CoinGecko tells the holder what the market and their own history say about the same balance.
- **`/simple/price`** turns the full-balance Jupiter bid into dollars. A missing or stale rate leaves the dollar bid unknown. Without a CoinGecko key, the holdings scan leaves dollar values unknown and the detailed comparison can use a fresh public CoinGecko SOL rate.
- **`/onchain/networks/solana/tokens/{mint}`** gives the market mark for the exact balance, shown next to the bid, along with reserves summed across indexed pools, 24-hour volume and last trade. Live scan applies an illustrative rule that flags balances with no reported price or under $500 in indexed reserves. Check routed balances uses unsigned simulations to show how many flagged balances favour selling, their total estimated margin over burning, and how many apparently valuable balances fail simulation. Unavailable checks have their own count.
- **Cost basis** comes in three kinds, kept apart:
  - a wallet estimate from `/onchain/networks/solana/wallets/{address}/trades`;
  - a confirmed buy into the exact account;
  - the remaining lots, reconciled from Solana history and priced with `/coins/{id}/history`.
- **Pool and seven-day trade checks** (`.../tokens/{mint}/pools`, `.../tokens/{mint}/trades`, `.../pools/{pool}/trades`) run only for dust or no-route quotes.

Missing data shows as unknown, never as zero. In the bid check and the sell path, CoinGecko values are shown only. They are kept out of the hashed evidence, the memo, the exit exports and the browser recovery record. The app credits CoinGecko API with a link next to the values it shows, and credits GeckoTerminal when that is the source.

## 5. How does your project use Solana?

- **Reading.** Last Bid reads every token account and raw balance under SPL Token and Token-2022.
- **Bid check.** It asks Jupiter for an order on the exact full balance, with the holder as taker. Then it simulates that unsigned transaction on mainnet. Anyone can run this check on a public address without a wallet. Nothing it returns can be signed.
- **Selling.** In Mainnet sell, the holder signs the Jupiter swap with a Wallet Standard wallet. Then they sign a second transaction that closes the emptied account and writes a Memo program receipt with the evidence hash and the swap signature. The server never signs your Jupiter swap or close.
- **Receipt lookup.** Starting from the close signature, Last Bid rereads both transactions at finalized commitment. It verifies the close and the referenced account's depletion, reports the wallet's SOL change in each transaction, and exports CSV, PDF and JSON. Venue attribution comes from the recorded evidence when available.

<!-- REAL-SALE --> The sell path is built and tested but not yet demonstrated with a real sale.

## 6. Team members' X handles

<!-- X-HANDLES -->

## 7. Any feedback on building with CoinGecko API? (optional)

Wallet trade history and market activity have different coverage, and a builder cannot tell from one response whether it is complete. A per-source completeness flag and a last-indexed time would let apps say "unknown" with confidence instead of guessing. The exact-mint token endpoint was the most useful single call. Its `total_reserve_in_usd` across pools, next to a live bid, makes the gap between a market mark and a quoted bid visible.

## Description (for the listing's free text, if offered)

Wallet cleaners burn tokens they call dead. Last Bid asks Jupiter for the live bid on the exact balance, with the holder as taker, and simulates that sale. It compares selling and closing against burning and closing, including the holder's fees and provisionally counting positive charges with an unknown payer. The answer is sell, burn, tie, "depends on the fill" or "can't say". CoinGecko's on-chain data drives the illustrative market rule and provides cost-basis context. A completed sale can leave a memo receipt, which the fixture-tested reader opens from its close signature.

**Try it without a wallet.** Open the recorded examples:
- **Solana Inu:** +41,544 lamports estimated over the fees.
- **Super Inu Protocol:** −6,663 short.
- **WarHound:** the largest bid of the three, which failed simulation.

Paste a public address into **Live scan** and press **Check routed balances**. The batch checks up to eight loaded SOL routes one at a time and can be stopped. Open a holding for the answer in SOL and the simulation status, with comparison details one click away. The detailed market view uses that holder check's Jupiter quote when available. Devnet and the synthetic portfolio sit under **Developer**.

**Evidence.** On 11 Dec we rechecked 234 balances from four selected wallets. 225 amounts still matched, and 222 of those produced clean unsigned simulations. 40 of them had been quoted under $0.10. Of those, 26 beat Jupiter's reported swap fees and 14 fell short. No trades were sent. Source: `census/EXECUTION.md` and `census/execution-check-2026-12-11.json`. A pre-registered holdout comparison is committed in `docs/proof/comparison.md`. <!-- STUDY-RESULTS --> The study has not run yet, so there are no results to report.

Sol Incinerator, Pristine, TailSweep and SOLTidy already sell some small balances; `docs/BURN_RULES.md` describes their rules. Last Bid's difference is a fee-aware sell-or-burn answer for each exact balance, with a break-even, a simulation and a public receipt reader.

Screenshots: `web/docs/screenshots/01-exit-desk.png`, `02-exit-desk-mobile.png`, `03-fee-question.png`.

Powered by [CoinGecko API](https://www.coingecko.com/en/api). Not tax advice.
