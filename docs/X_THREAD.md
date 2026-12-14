# Last Bid | X thread draft

For <!-- X-HANDLES -->. Draft only. Numbers below are part of the posts. Keep every post under 280 characters after inserting links (23 characters per link).

**1/7**

1/7 Selling BUAD looked like a win: the simulated wallet gained 1,202,085 lamports. But 1,346,200 came from a pump.fun account refund. The sale itself was -144,115. Burning came out ahead. No sale took place.

**2/7**

2/7 Why now? Solana cut the deposit on a new 165-byte account from 2,039,280 to 754,475 lamports. Old accounts can hold extra SOL. On 14 Dec, one wallet had 4.685 SOL above minimum in 9.549 SOL of deposits. That's gross surplus, not a payout.

**3/7**

3/7 CoinGecko data told us which balances to check first. On 13 Dec we loaded 8 of 6,280 accounts in that wallet. Seven had no reported price. Jupiter quoted all seven. Four looked better to sell than burn, by about $0.66 in total. One token made up 87.6%.

**4/7**

4/7 BUAD's 2,758 bid minus 5,248 fees beats a 5,000 burn cost if you ignore the sale receipt. Last Bid counts it. We also simulated the pump.fun refund alone: 1,341,200 lamports after fees, without trading. Different from the token account deposit.

**5/7**

5/7 Across those seven balances, Last Bid disagreed with that swap-only comparison once and the raw wallet change three times. A strict "bid exceeds fees" rule agreed all seven times. Inspect the evidence and rerun the unsigned refund checks:

https://github.com/Ridwannurudeen/last-bid

**6/7**

6/7 One owner-run sale: 22.308083 deBridge sold on mainnet, 14 Dec. Estimated +0.005331805 SOL vs burning. Received 0.005338698, fees -0.000086895, deposit back 0.00203928, net +0.007291083 SOL. Small, one sale.

https://explorer.solana.com/tx/kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf

https://lastbid.gudman.xyz/receipts?signature=ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba

**7/7**

7/7 Before you burn, paste a Solana address, no wallet needed. Last Bid compares selling the exact balance with burning after fees, and shows the surplus deposit you can reclaim and keep the token.

Built for Long Tail with @coingecko_api and @superteam

https://lastbid.gudman.xyz

## Evidence and owner checks

- **1, 3, 4, 5:** [13 Dec recording](../web/ui/recorded-check.json), [arithmetic and limits](../README.md#how-it-works). The 13 Dec data is one wallet, not a prevalence sample. The stored conversion rate was $57.35/SOL.
- **2, 4:** [SIMD-0437](https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0437-incremental-rent-reduction.md), [14 Dec reference snapshot and recheck](../README.md#verify-the-refund-and-deposits), [unsigned proof script](../scripts/verify-proof.mjs). The 5,000-lamport fee reduced the separate 1,346,200 refund to 1,341,200.
- **6:** [Sale](https://explorer.solana.com/tx/kZJXCZHw9ggUb7Zzt26eN34Jnuk1NtpRezvcdDK1AU6oiTHdfBLrmQF4Xjnx5ZTCrnqniWwC5rJ5ZifUHuFYSSf), [receipt](https://explorer.solana.com/tx/ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba), [receipt lookup](https://lastbid.gudman.xyz/receipts?signature=ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba). One owner-run sale (the builder's own wallet), small amount, finalized on Solana mainnet on 14 Dec 2026. It shows the check-sell-receipt path, not market-wide results. Do not present it as more.
- **7:** [Live app](https://lastbid.gudman.xyz). Verify handles and links before posting.
