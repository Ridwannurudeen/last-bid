# Last Bid evidence v1

`last-bid-evidence/1` records the observations behind one decision on a specific Solana token account and amount. Quote outcomes refer to the full balance, the named venue and the recorded time. The record supports a dated sale receipt when a sale finalizes. Not tax advice.

## Record fields

| Field | Meaning |
| --- | --- |
| `schema`, `mode` | `last-bid-evidence/1` and `mainnet-readonly`, `public-diagnostic` or `devnet-fixture`. Public diagnostics cannot authorize a sale. Fixture sales use test tokens and skip the live market and purchase checks. |
| `wallet`, `source`, `mint`, `tokenProgram` | Base58 public keys binding the owner, exact source account, mint and token program. |
| `amount`, `decimals` | Exact positive raw units as a decimal string, plus the mint's decimal precision. |
| `transfer` | `ok`, `blocked` or `unknown`. A confirmed freeze, delegation, independently controlled close authority, wrapped SOL or unsupported extension can block the account. |
| `quote` | Jupiter Swap V2 order quote from raw `amount` to SOL with no taker. Includes `kind`, scoped URL, response status and observation time when available. A priced route includes output lamports, integer USD micros and the timestamped SOL/USD conversion. |
| `pools` | `low`, `live` or `unknown`. A verified pool observation can carry addresses and USD reserve micros. Source URLs identify the exact mint and each inspected page. |
| `trades` | `recent`, `stale` or `unknown`. Source URLs identify the mint and each covered pool, with the seven-day lookback and anomalous trades included. `latest` is a UTC timestamp or `null` when no trade was observed. |
| `purchase`, `cost` | Purchase proof binds an observed buy signature to the exact source account. Exact-account cost requires reconciled RPC history and a supported USD reference. The broader legacy screening report can carry a wallet-level estimate for a mint with one current account. Unknown cost is `null`. |
| `thresholds`, `checkedAt` | The applied policy and UTC completion time. Each source retains its own observation time when available. |
| `usdReferences`, `rpcPurchases` | Optional price provenance in diagnostics and scoped RPC acquisition details where verified. |

An unsigned review adds `stage: "approved-unsigned"`, `cluster`, `programId`, `configVersion`, `approvalId`, `expiresAt`, `reviewedAt`, `marketChecked`, `purchaseChecked`, `priceLamports`, `feeLamports`, `rentRefundLamports` and `networkFeeLamports`. The evidence digest covers these fields with the rest of the record. A review becomes a sale record once a matching chain receipt finalizes. [On-chain approval and receipt format](../onchain/README.md#evidence-approval-v3)

## Exact-account evidence display

`POST /api/evidence` returns `marketComparison` and `costBasis` alongside `evidence` and `hash` for a source account verified in the requested wallet's RPC inventory. The two display fields sit outside the evidence object and its digest. Existing v1 records can contain the scanner's SOL/USD reference, pool and trade checks, and cost and purchase provenance. The display fields add no data to that record, the mint feed, archives or on-chain memos.

| Field | Meaning |
| --- | --- |
| `marketComparison.sourceAccount`, `mint`, `amountRaw`, `decimals` | The verified account scope and full raw balance supplied to Jupiter. |
| `marketComparison.market` | Exact-mint observation with provider, URL, response time `at`, availability and status. `priceUsd` comes from `price_usd`. `indexedPoolReservesUsd` is the requested token's USD reserves summed across indexed pools. `volume24hUsd` comes from `volume_usd.h24`, and `lastTradeAt` is the provider's `last_trade_timestamp` in UTC when supplied and valid. Missing fields are `null`. |
| `marketComparison.bid` | Jupiter Swap V2 response time, URL and quote status for this mint and raw amount. `quoted` carries the full `outLamports`. A wallet-specific transaction, its account debit, fees, simulation and settlement require separate checks. |
| `marketComparison.solUsd`, `observationGapMs` | Dated CoinGecko SOL/USD rate with the provider's `last_updated_at`, or `null` when unavailable. The gap is the absolute difference in milliseconds between the token-index and Jupiter response times when both observations are usable. The last trade and SOL price update have their own clocks. |
| `marketComparison.markUsd`, `bidUsd`, `agreement`, `relation` | Exact decimal strings for token price × (`amountRaw` ÷ 10^`decimals`) and SOL price × (`outLamports` ÷ 10^9). Exact equality gives `agree`. Otherwise two known values give `disagree` with `bid_above_mark` or `bid_below_mark`. Missing inputs give `unavailable` and `relation: null`. The SOL output remains visible when conversion is unavailable. |
| `costBasis.walletEstimate` | Indexed wallet FIFO for the total current balance of this mint. `coverage`, `complete` and `sources` describe the queried trade windows. It can supply a wallet estimate when indexed trades reconcile to that balance. A wallet estimate carries no attribution to a specific token account. |
| `costBasis.confirmedPurchase` | A scoped buy with signature, slot, block time and raw received quantity. An indexed acquisition pairs a CoinGecko record with finalized Solana RPC confirmation of the exact recipient and amount. Any indexed paid amount and USD value come from CoinGecko. An RPC-derived acquisition checks actual paid units for a supported swap. |
| `costBasis.remainingLots` | The exact-account FIFO result, RPC coverage and reason for missing results. Supported movements must reconcile from zero opening balance to the balance scanned. A reconciled lot can carry known raw units and a `null` cost when a historical USD reference is unavailable. `priceReferences` carries the dated CoinGecko reference for priced lots. |

Token marks use [CoinGecko Onchain Token Data](https://docs.coingecko.com/reference/token-data-contract-address) with a Pro key or the [GeckoTerminal API](https://api.geckoterminal.com/docs/index.html) without one. The SOL conversion uses [CoinGecko Simple Price](https://docs.coingecko.com/reference/simple-price) in both cases. The no-taker bid comes from [Jupiter Swap V2](https://developers.jup.ag/docs/api-reference/swap/order.md). The mark comparison describes two amounts observed at separate times. Fees, reserves thresholds and the sell/burn decision have their own checks.

### Fixed-bid example

In the synthetic [source-account regression fixture](../test/evidence-source.test.ts), the scanned account holds 42 whole tokens. The same-mint wallet balance is 84. The CoinGecko token mark is $0.10 per token, or $4.20 for the lot. Jupiter quotes 50,000,000 lamports (0.05 SOL) for all 42 tokens. The dated $100/SOL reference puts the bid at $5.00, above the market mark in both readings.

| Reading | Wallet estimate | Source-confirmed buy | Accounted-for remaining lots |
| --- | --- | --- | --- |
| Acquisition records supplied | $2.00 across 84 units from the CoinGecko wallet-trade index. | CoinGecko identifies a 42-unit buy and reports $1.00 for that trade. Finalized Solana RPC matches its signature, slot, time and the 42-unit gain in this source account. | Exact-account RPC history reconciles all 42 remaining units to a supported swap. Its 0.01 SOL payment and the CoinGecko historical $100/SOL reference give $1.00 in USD cost. |
| Acquisition records deliberately withheld | Unknown. | Unknown. | Unknown cost. The current 42-unit holding and its 0.05 SOL quote are still observed. |

The second account can see the same wallet estimate when the index is supplied. Its own acquisition and remaining cost stay unknown without source-specific records. If history is truncated, an individual buy can still be confirmed while remaining lots are unknown. The fixture establishes the display behavior under controlled inputs. Live quote execution, future prices, movements beyond the inspected history, executable savings and tax treatment remain unverified.

## Canonical bytes and hash

Hash the entire evidence object as UTF-8 canonical JSON using SHA-256 and encode the digest as 64 lowercase hexadecimal characters. The implementation uses ECMAScript `JSON.stringify` for scalar strings, booleans, `null` and finite numbers, sorts each object's member names by UTF-16 code unit order, preserves array order and inserts no whitespace. The hash uses original string contents, including Unicode, without normalization. Use decimal strings for quantities and money to preserve precision. Reject duplicate member names in exchanged JSON and reject non-JSON values. An enclosing `evidenceHash` or `hash` is outside the evidence object. [Canonical serializer](../src/canonical-json.ts)

## Thresholds and refusal rules

- A matching Jupiter quote at or above **10,000 USD micros** (one cent) is `sellable`. The scanner marks a matching quote below that threshold `dust`. The census and feed require positive output lamports to publish a sub-cent route. An explicit matching Jupiter routing failure is `no_route`. Market no-route requires separate pool and activity corroboration.
- A verified indexed pool with at least **100,000,000 USD micros** ($100) of reserve gives a live-pool signal. A low-pool result requires the bounded index to reach its end with every observed pool below that threshold. The scanner checks at most four pages. Reserve figures describe pools, while the executable quote describes the scoped trade.
- Recent means an indexed trade within **604,800 seconds** (seven days). A stale result requires successful complete token and covered-pool reads with no recent trade. Missing pages or cursors, unverified timestamps, provider errors, too many pools and other incomplete source checks preserve `unknown`.
- A mainnet approval requires transferable scope, a sub-cent or explicit no-route quote, low pools, stale activity and purchase proof for the exact source. The pre-sign review checks market observations within 90 seconds, permits a two-second forward clock tolerance, verifies the SOL conversion and requires the same thresholds and sources. The on-chain approval expires and is subject to replay protection. Mainnet activation has its own gate. [Scanner and approval policy](../src/approval.ts) · [Loss Census](../census/REPORT.md)

## Verify a record

1. Obtain the exact evidence JSON from the reviewed scan, archived evidence route or an exported report. Recompute the digest from the evidence object. Compare against the accompanying digest or the finalized receipt's `evidenceHash`.
2. Verify wallet, source account, mint, amount, token program, time and mode against the intended balance. Follow the source URLs and check request amount, quote output mint, pagination and trade window. A later source response is a new observation.
3. For settlement, read the successful finalized transaction and match the program's sale event and exact reviewed instruction. Compare the receipt's scope and hash with the evidence. The digest binds the evidence to the record. The transaction and native Ed25519 verification establish settlement and approval under the configured attester. Source observations still depend on the named providers.

## Free mint feed

`GET /api/feed/mint/{mint}` serves the latest observed balance for that mint from the running app's read-only wallet scans. It returns `last-bid-mint-market-feed/1`, the raw amount, decimals and token program, and separate `route`, `pools` and `activity` verdicts with UTC observation times and scoped source URLs. `observationHash` uses the canonical algorithm above on the returned object without the hash field. The projection omits wallet and source addresses, purchase history, archive lookup hashes, credentials and provider payloads. Treat the response as evidence for that amount at that time.

The feed uses a process-local cache of up to 512 mints with a ten-minute observation lifetime. Requests use no upstream calls. `400` means an invalid mint, `404` means this process has no recent observation, and `429` carries `Retry-After` when the process reaches 60 valid-mint requests in a minute. Responses use `Cache-Control: no-store`. A restart starts with an empty observation cache.

The Solana Tokens API provides canonical asset and venue metadata. Explorer verification and RugCheck describe identity and risk signals for a mint. Last Bid adds time-stamped evidence for the liquidity of an exact raw balance, including a positive dust route or a scoped routing failure. Using the three together lets a client resolve an asset, assess token-level risks, and explain what the route and market checks observed for the balance. [Solana Tokens API](https://github.com/solana-foundation/tokens) · [Solana Explorer verification and RugCheck](https://solana.com/developers/docs/tokens/how-to-verify-a-token)

Data by CoinGecko API.
