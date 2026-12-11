# Last Bid Day 1: five-public-wallet probe (private working note)

The later [authenticated owner-inclusive market probe](market-probe.md) completed at 11:28 Lagos time on December 10. It found zero fully eligible holdings across 354 accounts and returned `INCONCLUSIVE`. The earlier diagnostic below used a different cohort and remains a separate observation.

**Decision: INCONCLUSIVE.** Five active public Pump.fun addresses were observed and a read-only scan ran. This was an owner-less, unauthenticated diagnostic. It did **not** create a commissioning receipt, confirm the official three-wallet / 20% cost-basis threshold, qualify a sale, or access the owner's wallet. The 3-of-5 threshold has neither passed nor failed. Do not market these numbers as customer demand, tax losses, or all of Pump.fun.

## Sample and replay

At about 06:00 UTC on 10 December 2026, freeze the order of the [GeckoTerminal new Solana pools index](https://api.geckoterminal.com/api/v2/networks/solana/new_pools?page=1). Visit the Pump.fun entries in that order. From each pool's recent trades response choose the first distinct non-anomalous buy's public sender. Keep the first five addresses before looking at any holdings or values. One recent buy is an activity signal, not proof of a trader's identity, history, or performance. The source index is dynamic; use the saved selections for reproducing this cohort.

The pinned source URL per ordinal is the pool path plus `/trades` on GeckoTerminal:
1. [Pool 1](https://api.geckoterminal.com/api/v2/networks/solana/pools/HevvKwoY718kvWXx1qo6eEuGJM6ZMHrj5jubGdoQQxG5/trades)
2. [Pool 2](https://api.geckoterminal.com/api/v2/networks/solana/pools/AJy9zewrekAwTxT78RVgYaLJMraaoDyYdpFsFHovNLCV/trades)
3. [Pool 3](https://api.geckoterminal.com/api/v2/networks/solana/pools/EyzSi29BNzLiDZ7zHURHn5cHFiASMTTgqd1US1nGhZqE/trades)
4. [Pool 4](https://api.geckoterminal.com/api/v2/networks/solana/pools/5bzz1AJvqZf4rSemMwXyXJFaZz2i4nCub8iadQmvXurn/trades)
5. [Pool 5](https://api.geckoterminal.com/api/v2/networks/solana/pools/72fQYiFn6ECWizjXJJPRub28V4GgV76LazCmQh52ttRw/trades)

Candidate trade signatures and exact public addresses are retained in the ignored `artifacts/day1-public-probe/cohort-selected.json` with SHA-256 manifest. The test read public RPC, Jupiter and public index data only. No signing, contact, spending or network submission.

```bash
readarray -t wallets < <(jq -r '.[].wallet' artifacts/day1-public-probe/cohort-selected.json)
npm run probe -- --cap 12 --out artifacts/public-probe-new "${wallets[@]}"
```

Exit code 4 is correct when the gate is inconclusive. Keep the demo owner, their actual fixture wallet, paid data and receipt formation separate. A real release gate requires the exact owner wallet and five verified inventories under the existing commissioning mechanism.

## Measured

First scan finished 06:01:53 UTC; it covered the first 12 sorted token accounts or the whole smaller inventory. The initial inventory counts were 5, 110, 10, 0 and 9; 36 accounts were checked. Thirty were blocked (29 Token-2022 mint extensions plus one other); six got positive SOL routes but were left unknown for USD eligibility because no authenticated SOL/USD value was available. No complete slot-linked purchase basis, confirmed fully eligible rows or positive sale proceeds were measured.

A separate full positive-balance inventory/extension-type read at 06:03:08 UTC verified the following dynamic counts. Fifth wallet changed from 9 to 8. Category labels indicate **transfer prechecks only**; they do not include purchase, routed price, trade freshness or net fees.

| Ordinal | Accounts | Metadata-only mints | Other mint extensions | Other account block | Preliminary transfer candidate |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 5 | 5 | 0 | 0 | 0 |
| 2 | 110 | 75 | 5 | 2 | 28 |
| 3 | 10 | 9 | 0 | 0 | 1 |
| 4 | 0 | 0 | 0 | 0 | 0 |
| 5 | 8 | 7 | 0 | 0 | 1 |
| Total | 133 | 96 | 5 | 2 | 30 |

“Metadata-only” means the finalized RPC mint decoder showed only `metadataPointer` and/or `tokenMetadata`. The baseline implementation rejected all Token-2022 mint extensions. Three of the five other extension accounts had transfer fees. **Do not just allow all extensions.** The potential support gain is 96/133 in this cohort, not 96 qualified sales and not a market-wide percentage. If this remains the intended cohort, independently test an exact metadata-only mint allowlist end to end alongside rejects for transfer fee, transfer hook, permanent delegate, nontransferable and unknown mint/account extensions. Update both off-chain visibility and the on-chain guard consistently.

**Independent research-only controls:** re-quote all six preliminary routed balances into USDC (not the formal SOL/USD gate). Four returned 0.000072, 0.000153, 0.001680 and 0.000247 USDC, all on the same wallet. Two returned HTTP 400 and remained unknown. Scoped strict RPC acquisition verification examined a cap of three recent signatures per source account for those six; it established no supported buy/complete basis. No ratio can be calculated when the numerator or denominator is unknown. This does not mean the six were never purchased.

## Matched rerun after metadata-only scanner change

The identical five-wallet, cap-12 command against the experimental scanner finished at 06:05:07 UTC. Two positive accounts dropped out between snapshots. Omit those two from the comparison. The exact matching key was **(wallet, source account, mint, token program)** and the strong comparison further required unchanged integer token balance.

| Read | Scanned | Transfer precheck OK | Transfer blocked | Verified basis | Final eligibility |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline (06:01:53 UTC) | 36 | 6 | 30 | 0 | 0 |
| Experimental (06:05:07 UTC) | 34 | 32 | 2 | 0 | 0 |

Of the 34 matched accounts, 33 retained identical balances. **26 exact, unchanged-balance matches moved from blocked to preliminary transfer-OK, all metadata-only.** For the two experimental blocks, one account still fell under ordinary ownership/transfer restrictions and one Token-2022 account exposed the unsupported `transferFeeAmount` extension. This isolates an improvement in the scanner's *transfer precheck*, not a proven sale success or addressable-market metric. No remote program was changed or tested. The research gate remains INCONCLUSIVE. Of the 32 experimental preliminary passes, 20 got a SOL route but had no authenticated USD price and the other 12 returned HTTP 400, correctly retained as unknown rather than no route. No additional dollar breakouts were imputed.

Replay the same cohort against each source revision with a new output directory and the same cap; result rows include addresses, mint, program and full raw balance, which are the pairing fields. The private evidence includes `capped-probe.json`, `metadata-rerun/probe.json`, `metadata-comparison.json`, and `SHA256SUMS`. From the project root, check retained files with `sha256sum -c artifacts/day1-public-probe/SHA256SUMS`. For the local policies/tests, run `node --test test/probe-pnl.test.ts test/token-extensions.test.ts`; the latter exists on the experimental scanner work.

## Data traps: confirmed, documented, and unknown

| Trap | Result |
| --- | --- |
| Quote error equals no route | **Rejected**. Two raw HTTP 400s in the USDC control were not classified as no-route. Explicit proof and conversion belong to the official gate. |
| Provider access | **Observed**. Unauthenticated CoinGecko Pro wallet trades, wallet PnL and simple SOL price returned HTTP 401 (`API Key Missing`). Authenticated result shapes were not claimed as live. |
| PnL row/holding period | **Documented and tested with fixtures**. [CoinGecko PnL](https://docs.coingecko.com/reference/wallet-pnl) is one JSON:API resource with `data.attributes`, network filter `networks=solana`, and aggregate trade counts/amounts but no acquisition timestamps in the published schema. [Wallet Trades](https://docs.coingecko.com/reference/wallet-trades) documents ISO or UNIX time ranges and cursor pagination, with trade timestamps. Code checks exact wallet/filter; never uses PnL as lot cost. |
| Router or trading bot purchase not visible to strict parser | **Observed example, not a population rate**. One selected purchase was matched on finalized RPC by signer, mint, pool, positive balance delta and an inner Pump.fun CPI under another program; it is outside the current Jupiter-only strict reconstruction. Of the four other selection receipts, one did not match those checks and three had no result from the chosen finalized RPC. Whether authenticated Wallet Trades excludes this wrapper remains untested. |
| Wallet without inventory after an observed buy | **Observed**. Wallet 4 had no positive token accounts by the inventory read. It was retained, not replaced to improve the sample. |
| Dead-pool coverage or stale display price | **Untested in this cohort**. No authenticated seven-day/trade/PnL cross-check or confirmed no-route item. Missing/old mark is not proof of no market. |

## Next decision

First obtain the Analyst credential safely and the owner's selected wallet. Re-run a complete five-wallet read without the 12-account cap, retaining blocks and unknown lots, and test the metadata-only support decision locally before treating any newly supported holding as eligible. Use a candidate with chronological authenticated purchase proof, exact mint/pool mismatch control, full-balance quote, recorded rejected uncertainty, and fee-positive economics. This scan does not authorize spending or a deployment.

## Archival RPC fallback on the 26 improved, unchanged-balance accounts

**Decision still INCONCLUSIVE.** This is the previously fixed metadata-only subset, not a population selected for no-route. Fallback work started 06:20:18 UTC on December 10. A fresh finalized Solana RPC inventory at slot 479696540 matched the original raw balances, mint, source and ownership for **all 26**. No trade or wallet was authorized or sent.

### Purchase identification and prices

- Across PublicNode and Solana public RPC, the initially bounded signature read returned history for 25/26 accounts. It requested up to 13 results, using at most 12 available successful entries for the reconstruction and refusing capped histories. The same 34 distinct successful-signature transaction requests appear as 39 account-history entries because a transaction can touch more than one selected account. A follow-up cap of 65 returned 13 and 14 signatures for the two capped addresses, and one provider later returned nine for the initially empty account while the other returned zero. These deeper/changed responses are retained separately; the fixed analysis does not assume they form a complete contiguous history.
- The initial v0-only reads yielded 10 explicit transaction-version errors. Retried with `maxSupportedTransactionVersion: 1` and an alternate RPC when needed. Six of 14 verified paid events used v1. This is a verified coverage gap in v0-only fallback, not an estimate of all users.
- The strict research decoder uses the [official Pump instruction IDL](https://github.com/pump-fun/pump-public-docs/blob/main/idl/pump.json). It requires finalized success, the owner signer, exact source/mint balance delta, a buy instruction bound to that owner/asset and a derived canonical bonding curve, the exact token transfer inside the instruction, and an actual SOL principal transfer from the owner to the curve in the same scope. The existing strict Jupiter shape was a secondary decoder. Only observed native SOL principal counted in this sample: no USDC/WSOL purchase was assumed, and unrelated wrapper payments, funding, rent or chain fees were not counted as principal. Zero-net activity with an observed token transfer was rejected as ambiguous.
- [Coinbase Exchange SOL-USD candles](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles) furnished the latest completed, nonempty **one-minute** close at or before each of 14 purchases, no more than five minutes old. Applied to the wallet's verified native SOL principal; this is a USD reference, **not** the execution tick. CoinGecko's official keyless public `/coins/solana/history` responded 200 on five of six purchase dates; one was rate-limited (429). [CoinGecko documents](https://docs.coingecko.com/reference/coins-id-history) this as a 00:00 UTC daily snapshot; it supports a source cross-check, not an exact swap price. If a future acquisition is in USDC, it needs an independently observed USD reference; a unit of USDC was not assumed to be a fiat dollar.
- Only a fully reconciled, zero-started chronological FIFO history with the exact current and captured raw quantities receives a retained principal estimate. Fourteen buys across 12 accounts were priced; ten accounts reconciled the retained quantity to an observed principal estimate of **$22.797179 total**, excluding fees, rent and unsupported flows. No source coverage was reported as zero purchase activity when unknown.

| Wallet | Fixed accounts | Accounts with a verified paid arrival | Reconciled retained-principal accounts | Retained principal USD, observed only | Archived V2 quote controls | Provisional outcome |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| 1 | 5 | 5 | 5 | 7.438837 | 5 ordinary routes, all with retained-principal evidence | No supported no-route candidate; formal gate remains inconclusive |
| 2 | 6 | 0 | 0 | Unknown | 4 ordinary routes, 1 dust sized, 1 unrecognized result | Dust basis unknown; inconclusive |
| 3 | 8 | 3 | 1 | 13.990462 | 1 ordinary route with retained-principal evidence, 2 dust sized, 5 unrecognized | Both dust bases unknown; inconclusive |
| 4 | 0 | 0 | 0 | Unknown | No account in the fixed set | No denominator; inconclusive |
| 5 | 7 | 4 | 4 | 1.367880 | 1 ordinary route with no verified basis; 6 unrecognized. All 4 known-principal accounts are among the unrecognized results. | Secondary controls below; formal gate remains inconclusive |

An independent Coinbase completed-minute USD mark for the *archived quote time*, applied only to actual positive Jupiter V2 SOL outputs, classified 11 ordinary routes and 3 sub-cent outputs. All 6 archived V2 outputs with matched principal estimates were above one cent. The three dust-sized outputs have no reconciled acquisition principal. None of the 12 unrecognized V2 results became a verified V2 no-route. Indexed wallet purchase-record coverage is **unavailable** (no Pro credential), not 0%. There is no verified V2 no-route denominator for a purchase-record rate.

### Secondary Jupiter route controls (not the formal gate)

For the four wallet-5 reconciled accounts lacking V2 outputs, manual repeats returned generic V2 HTTP 400 `Failed to get quotes`. The legacy V1 diagnostic returned three explicit `NO_ROUTES_FOUND` and one `TOKEN_NOT_TRADABLE`. The three legacy no-route records had $0.117191 of observed retained principal and all three had RPC purchase proofs by design: the controls were selected from known-principal accounts, so their 3/3 must **not** be reported as a general no-route purchase-record rate. **All four controls had an exact-mint public GeckoTerminal pool above the $100 reserve limit** ($252.0219, $380.2919, $1,084.5462, $4,705.5721), contrary to market eligibility under Last Bid's current pool rule. Pool reserve does not guarantee executable bid size. No positive-net wallet offer was verified. The 20% / 3-of-5 decision cannot be computed honestly from these inputs; authenticated coverage, owner wallet, no-route verification, and sale-fee evidence are still required.

### Restricted reproducibility materials

Use the Git-ignored `artifacts/day1-public-probe/archival-fallback/summary.json` for direct machine-readable aggregate import. Do not copy its raw sibling files into a public repo. It includes a schema, fixed account counts, pricing provenance and per-wallet denominators, nulls where unknown, and secondary control codes. `priced-basis.json`, `coingecko-daily.json`, `jupiter-raw-controls.json`, `archived-quote-comparison.json`, `history-depth-extension.json`, and the local replay helpers preserve exact evidence. Check retained bytes from the project root using `sha256sum -c artifacts/day1-public-probe/SHA256SUMS`. These helpers are research-only and are not executed or trusted by the MVP.
