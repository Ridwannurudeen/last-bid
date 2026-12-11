# Do the quotes execute?

A quote alone does not prove a sale. On December 11, 2026, from 19:17 to 19:25 UTC, every December 10 public balance classified as sellable or sub-cent was checked again with the holder as the taker. Each check had three steps:

1. Confirm the token account still held the exact raw amount.
2. Request Jupiter `swap/v2/order` for that full amount with the holder's address as `taker`.
3. Simulate the returned unsigned transaction on mainnet with `sigVerify:false` and a replaced blockhash.

Nothing was signed or sent. [Rows and summary](execution-check-2026-12-11.json) · [Script](../scripts/execution-check.ts)

| December 10 class | Checked | Executes in simulation | Simulation failed | No usable transaction | Balance changed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sellable at one cent or more | 203 | 192 | 1 | 1 | 9 |
| Positive route below one cent | 31 | 30 | 0 | 1 | 0 |
| **Total** | **234** | **222** | **1** | **2** | **9** |

Of the 225 balances that had not moved, **222 (98.7%) produced a taker transaction that simulated cleanly**. The single failure returned custom program error 6001 inside the swap. Both rows without a usable transaction returned HTTP 400.

Sub-cent does not mean worthless. Of the 30 sub-cent balances that executed, **16 returned more SOL than the signature, priority and rent fees Jupiter reported**. The other 14 did not. Across all 222 executions, those reported fees ranged from 5,048 to 1,929,892 lamports, with a median of 9,679. A burn returns the same token-account deposit as a sale that closes the account, but no proceeds and no sale record.

Forty of the executable balances had a December 10 quote below $0.10. **26 of those still netted positive SOL** in this check.

## Limits

- The four public wallets are the earlier formal comparison group, deliberately selected and not a prevalence sample. The owner's rows are withheld and were not checked here.
- Simulation shows the transaction would have succeeded against the state at that moment. It does not guarantee the price or inclusion when a holder signs later.
- "Net" compares Jupiter's `outAmount` with its reported signature, prioritization and rent fees. It ignores token-account rent, which a sale-and-close and a burn-and-close both return.
- The December 10 dollar values came from the authenticated quote and the CoinGecko SOL price at that time.
