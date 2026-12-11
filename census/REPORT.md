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

The expansion follows the pre-quote selection rule and independently confirms a live positive raw balance for the screened mint. It records exact quantity reconciliations and conservative estimated-exposure selections in separate strata. The selection estimates never contribute to the census's known-cost denominator. New authenticated route, pool and activity outcomes for the expanded cohort are **NOT VERIFIED**. The December 10 figures above are the earlier gate observations. [Selection rule](SELECTION.md)

Data by CoinGecko API. The replay contains normalized results, hashes, timestamps and scoped source URLs. The owner's underlying balance rows are withheld and their hashes are retained.
