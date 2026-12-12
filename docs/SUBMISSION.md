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
- **`/simple/price`** adds the dollar equivalent of the Jupiter bid and the estimated sale-versus-burn difference when the SOL/USD rate is fresh. A valid SOL route remains available to check and sell when dollar conversion is unavailable.
- **`/onchain/networks/solana/tokens/{mint}`** supplies the token price and trading pool size, along with activity data. Live scan ranks balances using data already loaded. It prioritizes values of at least $0.10 with no buyer, missing prices, a twofold gap or more between market value and bid, and pools under $500. The summary shows how many balances flagged by the illustrative missing-price or small-pool rule favour selling, their estimated advantage over burning, and how many apparently valuable balances have no buyer or failed simulation.
- **Cost basis** comes in three kinds, kept apart:
  - a wallet estimate from `/onchain/networks/solana/wallets/{address}/trades`;
  - a confirmed buy into the exact account;
  - the remaining lots, reconciled from Solana history and priced with `/coins/{id}/history`.
- **Pool and seven-day trade checks** (`.../tokens/{mint}/pools`, `.../tokens/{mint}/trades`, `.../pools/{pool}/trades`) run only for dust or no-route quotes.

Missing data shows as unknown, never as zero. In the bid check and the sell path, CoinGecko values are shown only. They are kept out of the hashed evidence, the memo, the exit exports and the browser recovery record. The app credits CoinGecko API with a link next to the values it shows, and credits GeckoTerminal when that is the source.

## 5. How does your project use Solana?

- **Reading.** Last Bid reads every token account and raw balance under SPL Token and Token-2022.
- **Bid check.** It asks Jupiter for an order on the exact full balance, with the holder as taker. Then it simulates that unsigned transaction on mainnet. Anyone can run this check on a public address without a wallet. Nothing it returns can be signed.
- **Selling.** In **Sell for SOL**, a failed simulation blocks the sale. Burn, Depends on the fill and Can't say require the holder to choose **Sell anyway** after reading the reason. The holder signs the swap and then the receipt with a Wallet Standard wallet. The receipt closes an emptied account or stays memo-only when the swap already closed it. Both versions anchor the evidence hash and swap signature.
- **Receipt lookup.** Starting from the receipt signature, Last Bid rereads both finalized transactions. It verifies the exact balance and closure, shows where closure happened, and reports the wallet's observed SOL change in each transaction. CSV, PDF and JSON show **Jupiter sale (order evidence matched)** when the archived order evidence matches the hash and scope, and **Swap (venue not verified)** otherwise.

<!-- REAL-SALE --> The sell path is tested on fixtures. A complete journey with a real wallet is still pending.

## 6. Team members' X handles

<!-- X-HANDLES -->

## 7. Any feedback on building with CoinGecko API? (optional)

Wallet trade history and market activity have different coverage, and a builder cannot tell from one response whether it is complete. A per-source completeness flag and a last-indexed time would let apps say "unknown" with confidence instead of guessing. The exact-mint token endpoint was the most useful single call. Its `total_reserve_in_usd` across pools, next to a live bid, makes the gap between a market mark and a quoted bid visible.

## Description (for the listing's free text, if offered)

Wallet cleaners burn tokens they call dead. Last Bid asks Jupiter for the live bid on the exact balance, with the holder as taker, and simulates that sale. It compares selling and closing against burning and closing, including the holder's fees and provisionally counting positive charges with an unknown payer. The five economic outcomes are sell, burn, tie, depends on the fill, or can't say. A failed simulation has its own state and blocks selling. CoinGecko's on-chain data prioritizes the checks and provides cost-basis context. The fixture-tested reader opens a completed sale from its receipt signature.

**Try it without a wallet.** Open the recorded examples:
- **Solana Inu:** +41,544 lamports estimated over the fees.
- **Super Inu Protocol:** −6,663 short.
- **WarHound:** the largest bid of the three, which failed simulation.

Paste a public address into **Live scan** and press **Check these balances**. Up to eight checks run one at a time within per-wallet and per-IP limits, with results shown as they arrive and a stop button. Open a holding for the estimated difference in SOL and the simulation status. A fresh SOL/USD rate adds the estimated dollar equivalent. The recorded examples use SOL for the difference because their dated rate is unavailable. **Compare the market price and what you paid** uses the holder check's Jupiter quote when available. Devnet and the synthetic portfolio sit under **Developer**.

**Evidence.** On 11 Dec we rechecked 234 balances from four selected wallets. 225 amounts still matched, and 222 of those produced clean unsigned simulations. The recheck produced 40 clean simulations from 42 quoted under $0.10 on 10 Dec. Of those, 26 beat Jupiter's reported swap fees and 14 fell short. No trades were sent. Source: `census/EXECUTION.md` and `census/execution-check-2026-12-11.json`. A pre-registered holdout comparison is committed in `docs/proof/comparison.md`. <!-- STUDY-RESULTS --> The study has not run yet, so there are no results to report.

Sol Incinerator, Pristine, TailSweep and SOLTidy already sell some small balances; `docs/BURN_RULES.md` describes their rules. Last Bid's difference is a fee-aware sell-or-burn answer for each exact balance, with a break-even, a simulation and a public receipt reader.

Screenshots: `web/docs/screenshots/01-exit-desk.png`, `02-exit-desk-mobile.png`, `03-fee-question.png`.

Powered by [CoinGecko API](https://www.coingecko.com/en/api). Not tax advice.
