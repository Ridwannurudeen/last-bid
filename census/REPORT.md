# Last Bid Loss Census

## Formal five-wallet gate

**INCONCLUSIVE.** The existing authenticated December 10 probe covered five wallets, including the owner, and all 30 of its bounded indexed trade windows. We replayed the saved evidence, checked all 354 source-record hashes and recalculated the original gate. Zero wallets met the threshold of 20% of known-cost downside in Jupiter no-route or sub-cent positions. Four wallets had unresolved quotes, so the five-wallet result could support neither PASS nor FAIL. Zero balances qualified for a sale under every check.

| Balance outcome | December 10 balances |
| --- | ---: |
| Sellable at one cent or more | 212 |
| Positive route below one cent | 38 |
| Corroborated true no-route | 0 |
| Transfer or account-policy block | 66 |
| Unknown | 38 |
| Total | 354 |

The 81 balances with known basis contributed **$46,148.46** in estimated downside. Sub-cent routes accounted for **$885.62**, or **1.92%** of that total across the five wallets. Corroborated true no-route contributed **$0**. A sub-cent route still has a positive quoted output. For a known-cost balance without a usable quote, the estimate counts the full known cost as unpriced exposure. Unknown basis remains outside the dollar denominator. These are screening estimates. Not tax advice.

Observations span **09:51:49–10:28:41 UTC on December 10, 2026**. Each quote applies to the specific account's full raw balance and Jupiter's SOL route at observation time. The activity check covers seven days of indexed CoinGecko token and pool trades, and the pool test is bounded by the scanner's pagination and reserve thresholds. The five-wallet set was deliberately selected and does not estimate Solana-wide prevalence. Unsupported accounts, unpriced assets and incomplete provider coverage constrain what the report can say about them. [Hash-anchored historical replay](historical-gate-2026-12-10.json) · [Gate method](../docs/market-probe.md)

## December expansion

The December 11 pre-quote screen recorded outcomes for **1,620 public candidates**. Only **30** qualified toward the 50-wallet expansion. Twenty-one matched the indexed retained quantity exactly and nine met the separate inventory-capped estimate. Every qualifying marker had a verified positive raw quantity from the public inventory index. The earlier comparison group and the owner are outside these counts. Selection estimates never contribute to the census's known-cost denominator.

There were 659 candidates with no qualifying trade-profile marker, 439 with insufficient indexed history, 346 without a reconciled qualifying balance, 133 with unavailable trade-profile coverage, and 13 whose inventory lookup returned HTTP 422. The run stopped near the published keyless wallet lookup allowance, accounting for successful, repeated and unsuccessful requests. The provider did not return HTTP 429 as the reason for stopping. These are selection outcomes and give no evidence about route availability. [Selection rule](SELECTION.md) · [Partial selection record](selection-attempt-2026-12-11.json) · [Provider rate limits](https://pumpdata.fun/pump-fun-api)

The 50-wallet cohort did not freeze. Before any route, pool or activity query, the cohort was reduced to the 30 qualified wallets, with this change disclosed in the cohort file. The four earlier comparison wallets were added as a separate stratum. The file was frozen in Git with SHA-256 `379cc935a098f0ed578bc367f57dacf2c54cb907a6ebd9bf5256a9c9a8d6f202`. [Frozen cohort](cohort-2026-12-11.json) The authenticated census of that cohort is running. Its outcomes remain **NOT VERIFIED** until it finishes. The December 10 figures above are the earlier gate observations. A separate taker-transaction check of those December 10 balances is in [the execution report](EXECUTION.md).

Data by CoinGecko API. The replay contains normalized results, hashes, timestamps and scoped source URLs. The owner's underlying balance rows are withheld and their hashes are retained.
