# Last Bid - X thread draft

Owner posts from <!-- X-HANDLES -->. Draft only: nothing here has been posted. Each post is under 280 characters, with every link counted as 23. Replace a `<!-- ... -->` placeholder with its URL before posting.

**1/6**

Before you burn a Solana token, Last Bid checks what someone will still pay for it and whether selling would leave you better off. No wallet needed to check.

Built for Long Tail with @coingecko_api and @superteam

**2/6**

A recorded check on 13 Dec: in one public wallet, 7 balances had no reported CoinGecko price. All 7 had a buyer. 4 were estimated to return more by selling than burning, about $0.66 in total. 8 of 6,280 accounts loaded. Nothing was sold.

**3/6**

One balance made up 87.6% of that. Its pools held about $1,462, over $500, so a filter for small markets would have missed it. CoinGecko data lets you ask different questions: no reported price, pools under $500, price far from the bid, or a token the wallet bought.

**4/6**

Each result simulates the sale unsigned on Solana for the exact balance, with the holder as taker. Results where selling isn't ahead stay out of the total. Dollar figures need a fresh SOL/USD rate, otherwise they show unknown.

**5/6**

On 11 Dec we rechecked 234 balances from four selected wallets. 222 simulated cleanly. 40 clean simulations from 42 quoted under $0.10 on 10 Dec: 26 beat Jupiter's reported fees, 14 fell short. No trades sent. Selected wallets, not a prevalence sample.

**6/6**

If you choose to sell, you sign the swap and a receipt that anyone can reopen. <!-- REAL-SALE --> That flow is tested on fixtures. A real wallet sale is still pending.

Try it: https://lastbid.gudman.xyz
Code: https://github.com/Ridwannurudeen/last-bid

## Where each number comes from

| Post | Figure | Source |
| --- | --- | --- |
| 2 | 7 balances, no reported price, all with a buyer. 4 clear benefit, 3 not ahead. 0.011497297 SOL, about $0.66 at $57.35 per SOL. 8 of 6,280 accounts | `web/ui/recorded-check.json`, scanned 13 Dec 2026, shown by **Try a real example** |
| 3 | Leader is 87.6% of the total (0.010070373 of 0.011497297 SOL). Its pools were above $500 (about $1,462 in reserves), outside the "Small markets" question, which has 2 balances | Same file, and `web/ui/model.ts` market questions |
| 3 | Market questions: no reported price, pools under $500, price differs from offer, previously bought | Shipped in the app. "Previously bought" appears only when a purchase read returns evidence, and the recording has none |
| 4 | Unsigned simulation, exact balance, holder as taker. Not-ahead results excluded from the total | `web/ui/model.ts`, README "How it works" |
| 5 | 234 checked, 222 clean simulations overall, 40 clean simulations from 42 quoted under $0.10, 26 above and 14 below the fees | `census/execution-check-2026-12-11.json` (`summary` and rows joined with `census/historical-gate-2026-12-10.json` bids), `census/EXECUTION.md` |
| 6 | Sale and receipt flow is fixture-tested only | `web/tests/journey.test.mts`, `web/tests/browser-smoke.cjs` (mock wallet) |

No grant ask. If a real sale lands, swap the line after `<!-- REAL-SALE -->` for the sale and its receipt link.
