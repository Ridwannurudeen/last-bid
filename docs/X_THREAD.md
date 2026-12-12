# Last Bid · X thread draft

Owner posts from <!-- X-HANDLES -->. Draft only: nothing here has been posted. Each post is under 280 characters, with every link counted as 23. Replace a `<!-- ... -->` placeholder with its URL before posting.

**1/6**

Wallet cleaners burn Solana tokens they call dead. Some still have a bid that covers the fees.

Last Bid checks the live bid on your exact balance, simulates the sale and says sell, burn, tie or can't say.

Built for Long Tail with @coingecko_api and @superteam

**2/6**

Two balances, one wallet, both under a cent.

Solana Inu: the quote beat Jupiter's reported swap fees by 41,544 lamports.
Super Inu Protocol: 6,663 short.

Same question, opposite answers. Neither had a CoinGecko price on 12 Dec, so a no-price burn rule would burn both.

**3/6**

A big bid isn't a sale either. WarHound had the largest bid of the three and $3,282 of reserves (CoinGecko, 12 Dec). Its 11 Dec sale failed simulation.

So Last Bid simulates the holder's own unsigned transaction before it answers. No wallet needed to run the check.

**4/6**

It counts only the fees you pay and compares sell-and-close with burn-and-close. It also shows the break-even: how much unstated cost would flip the answer.

CoinGecko on-chain data sits beside the bid: the market mark, reserves and three kinds of cost basis.

**5/6**

On 11 Dec we rechecked 234 balances from four selected wallets. 222 simulated cleanly. Of 40 quoted under $0.10, 26 beat Jupiter's reported swap fees and 14 fell short.

No trades were sent.

**6/6**

If you sell, you sign the swap, then a close that writes a memo receipt. Anyone can reopen it from the signature.

<!-- REAL-SALE --> The sell path is built and tested but not yet demonstrated with a real sale.

Try it: <!-- LIVE-APP-URL -->
Code: <!-- REPO-URL -->

## Where each number comes from

| Post | Figure | Source |
| --- | --- | --- |
| 2 | +41,544 and −6,663 lamports (11 Dec quote minus reported swap fees, estimated) | `census/execution-check-2026-12-11.json` (Solana Inu `netLamports` 41544, Super Inu Protocol), shown in `web/ui/model.ts` `recorded` |
| 2 | Both had no CoinGecko price on 12 Dec | `web/ui/model.ts` `recorded[].market.priceUsd` is null for both |
| 3 | WarHound: largest bid of the three (225,337 lamports), $3,282.72 reserves read 12 Dec, failed simulation | `web/ui/model.ts` `recorded[2]` · `census/execution-check-2026-12-11.json` |
| 5 | 234 checked, 222 clean simulations, 40 under $0.10, 26 above and 14 below the fees | `census/execution-check-2026-12-11.json` (`summary` and rows joined with `census/historical-gate-2026-12-10.json` bids) · `census/EXECUTION.md` |

No grant ask. If the real sale lands, swap the line after `<!-- REAL-SALE -->` for the sale and its receipt link.
