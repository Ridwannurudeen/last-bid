# Last Bid · X thread draft

Owner posts from <!-- X-HANDLES -->. Draft only: nothing here has been posted. Each post is under 280 characters, with every link counted as 23. Replace a `<!-- ... -->` placeholder with its URL before posting.

**1/6**

Last Bid simulates a sale for the exact Solana balance. The five economic outcomes are sell, burn, tie, depends on the fill, or can't say. A failed simulation blocks the sale.

Built for Long Tail with @coingecko_api and @superteam

**2/6**

Two balances were quoted under 1¢ on 10 Dec. On 11 Dec, unsigned simulations passed. Quotes beat reported fees by 41,544 lamports for Solana Inu and fell 6,663 short for Super Inu Protocol. A separate 12 Dec CoinGecko observation showed no price for either.

**3/6**

WarHound had the largest 11 Dec quote of the three. Its unsigned simulation failed that day. A separate 12 Dec CoinGecko observation put indexed reserves at about $3,283.

Last Bid runs this check on a public address. You don't need to connect a wallet.

**4/6**

CoinGecko helps Last Bid check unusual balances first: no reported price, small pools, big price-to-bid gaps, or an apparently valuable balance with no buyer. Results appear as they come in, with estimated dollar differences when the SOL rate is fresh.

**5/6**

On 11 Dec we rechecked 234 balances from four selected wallets. 222 simulated cleanly. We saw 40 clean simulations from 42 quoted under $0.10 on 10 Dec. Of the 40, 26 beat Jupiter's reported fees and 14 fell short.

No trades were sent.

**6/6**

You sign the swap and a receipt. If the swap already closed the account, the receipt is memo-only. Anyone can reopen it.

<!-- REAL-SALE --> The sell path is tested on fixtures. A real wallet journey is pending.

Try it: <!-- LIVE-APP-URL -->
Code: <!-- REPO-URL -->

## Where each number comes from

| Post | Figure | Source |
| --- | --- | --- |
| 2 | +41,544 and −6,663 lamports (11 Dec quote minus reported swap fees, estimated) | `census/execution-check-2026-12-11.json` (Solana Inu `netLamports` 41544, Super Inu Protocol), shown in `web/ui/model.ts` `recorded` |
| 2 | Separate 12 Dec observation had no CoinGecko price for either | `web/ui/model.ts` records this observation. The census has no retained 12 Dec provider response |
| 3 | WarHound: largest bid of the three (225,337 lamports), $3,282.72 reserves observed separately on 12 Dec, failed simulation on 11 Dec | The reserve observation is recorded in `web/ui/model.ts` `recorded[2]`. The quote and simulation are in `census/execution-check-2026-12-11.json` |
| 5 | 234 checked, 222 clean simulations overall, 40 clean simulations from 42 quoted under $0.10, 26 above and 14 below the fees | `census/execution-check-2026-12-11.json` (`summary` and rows joined with `census/historical-gate-2026-12-10.json` bids) · `census/EXECUTION.md` |

No grant ask. If the real sale lands, swap the line after `<!-- REAL-SALE -->` for the sale and its receipt link.
