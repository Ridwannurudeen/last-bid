# Last Bid | X thread draft

For <!-- X-HANDLES -->. Draft only. Numbers below are part of the posts. Keep every post under 280 characters after inserting links (23 characters per link).

**1/6**

1/6 Selling BUAD looked like a win: the simulated wallet gained 1,202,085 lamports. But 1,346,200 came from a pump.fun account refund. The sale itself was -144,115. Burning came out ahead. No sale took place.

**2/6**

2/6 Why now? Solana cut the deposit on a new 165-byte account from 2,039,280 to 754,475 lamports. Old accounts can hold extra SOL. On 14 Dec, one wallet had 4.685 SOL above minimum in 9.549 SOL of deposits. That's gross surplus, not a payout.

**3/6**

3/6 CoinGecko data told us which balances to check first. On 13 Dec we loaded 8 of 6,280 accounts in that wallet. Seven had no reported price. Jupiter quoted all seven. Four looked better to sell than burn, by about $0.66 in total. One token made up 87.6%.

**4/6**

4/6 BUAD's 2,758 bid minus 5,248 fees beats a 5,000 burn cost if you ignore the sale receipt. Last Bid counts it. We also simulated the pump.fun refund alone: 1,341,200 lamports after fees, without trading. Different from the token account deposit.

**5/6**

5/6 Across those seven balances, Last Bid disagreed with that swap-only comparison once and the raw wallet change three times. A strict "bid exceeds fees" rule agreed all seven times. Inspect the evidence and rerun the unsigned refund checks:

https://github.com/Ridwannurudeen/last-bid

**6/6**

6/6 Before you burn, paste a Solana address, no wallet needed. Last Bid compares selling the exact balance with burning after fees, and shows the surplus deposit you can reclaim and keep the token.

Built for Long Tail with @coingecko_api and @superteam

https://lastbid.gudman.xyz

## Evidence and owner checks

- **1, 3, 4, 5:** [13 Dec recording](../web/ui/recorded-check.json), [arithmetic and limits](../README.md#how-it-works). The 13 Dec data is one wallet, not a prevalence sample. The stored conversion rate was $57.35/SOL.
- **2, 4:** [SIMD-0437](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0437-incremental-rent-reduction.md), [14 Dec reference snapshot and recheck](../README.md#verify-the-refund-and-deposits), [unsigned proof script](../scripts/verify-proof.mjs). The 5,000-lamport fee reduced the separate 1,346,200 refund to 1,341,200.
- **6:** [Live app](https://lastbid.gudman.xyz). <!-- REAL-SALE --> The sale and receipt path is fixture-tested. Do not present it as a completed sale without a verified receipt. Verify handles and links before posting.
