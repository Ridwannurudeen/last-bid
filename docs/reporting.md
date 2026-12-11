# Verified sale reports

Reports are generated only from **finalized** Last Bid sale receipts on the explicitly selected cluster. They cannot sell, resend, or sign anything. The endpoint binds the chain receipt to the stored canonical evidence by its SHA-256 hash, wallet, mint, token account, full amount and cluster scope. An unavailable or invalid evidence record is reported as such; chain amounts can still be exported but cost basis and pool history remain unknown.

## Download

```text
GET /api/report?cluster=mainnet-beta&signature=SIGNATURE&format=json
GET /api/report?cluster=mainnet-beta&signature=SIGNATURE&format=csv&currency=usd
GET /api/report?cluster=mainnet-beta&signature=SIGNATURE&format=pdf&currency=eur
GET /api/report?cluster=devnet&signature=SIGNATURE&format=pdf
```

The route accepts up to five different finalized signatures from a single wallet on one cluster. Repeat `signature` for a combined download. Devnet has a visibly separate test report without fiat or cost-basis claims. Exports are not cached publicly.

- **JSON:** self-contained chain receipts, matched canonical evidence, complete basis/proceeds calculations for known lots, exact market data selected for those calculations, URLs without credentials, and attribution. This is the verification artifact to retain.
- **CSV:** description, acquisition/disposal dates, gross proceeds, observed cost basis, and indicative gain/loss, plus separate fee/rent columns and chain provenance. These columns map to the types of values requested on US Form 8949; the export is not the IRS form and must not be filed unchanged. Blank is unknown, not zero. USD, EUR and GBP are optional display units; a EUR/GBP report is not a US return.
- **PDF:** a dependency-free, printable record with signature, evidence hash, exact lamport amounts, warnings, and lot rows. Keep the JSON alongside it for verification.

## What the numbers mean

Final gross sale proceeds are exactly the sale price in lamports, not the wallet's net change. Vault service fee, Solana network fee, and returned rent are separate. The estimated gain/loss shown is before those fees. These choices support reconciliation; they do not determine tax treatment.

Cost uses the attested FIFO reconstruction from the purchased account. Aggregate legacy cost with no reconciled lots does not fabricate dates or allocation. Sale-side fiat uses the last CoinGecko historical SOL observation at or before the finalized chain sale time, at most 90 minutes old. Never substitute a future price or today's mark. Archive sources observed later can revise historical provider values. Optional historical alternate-fiat conversion uses the ratio of timestamp-matched SOL-vs-USD and SOL-vs-selected-fiat reference observations near the acquisition-day UTC boundary. The request budget caps acquisition-day FX requests at four per disposition and can leave fields unknown. None of these estimates is an exact intra-block exchange rate.

A CoinGecko purchase can support eligibility after its finalized Solana transaction corroborates the exact amount received in the selected source. The export can still leave cost basis blank when the full source-account history cannot be reconciled.

CoinGecko endpoints, with the configured Analyst credential used server-side only:

- [Historical SOL time range](https://docs.coingecko.com/reference/coins-id-market-chart-range): USD/EUR/GBP reference prices. Every export says “Data by CoinGecko API.”
- [Exact pool OHLCV](https://docs.coingecko.com/reference/pool-ohlcv-contract-address): one named pool from the validated evidence, matched to the exact mint, for up to 180 returned daily candles. Completed nonempty intervals only. If the buy lies outside that window, request an exact acquisition-day candle from its identified pool (up to three extra bounded reads). Highest and last completed observations are **one pool's bounded history**, not a lifetime high, exact user purchase price, current liquidity or an inferred death date.

If historical pricing or OHLCV is unavailable, the fiat or chart fields remain unknown. Sale and fee lamports remain precise.

## Record access and retention before public launch

Wallet scans derive records from public chain activity and provider responses. The service keeps a short in-process preview cache. Approved sale evidence is durably archived before an attestation is returned, so the archive can contain approvals that never settle. A person with the evidence hash can retrieve its record without signing in. Finalized transactions expose the hash on-chain. A person with a finalized signature can generate the corresponding report. Treat the wallet, source account, linked purchase references and downloaded files as wallet-derived records even when their sources are public.

The serving path sends `no-store` for evidence and exports. Keep those responses out of shared caches. Exclude query strings, evidence hashes, report content and provider credentials from routine request logs. Report JSON may be retained by its recipient and used to restore evidence that is missing from approved storage.

Before opening Mainnet, approve the published notice, retention periods for settled evidence and unused approvals, backup access and rotation, a support contact, and the request-handling process for wallet-derived records. The current immutable archive does not expire its records automatically. Test the approved retention and recovery behavior on staging before relying on it publicly. Finalized Solana transactions remain independently visible.

## Recover archived evidence from a JSON export

The private JSON export carries the canonical evidence needed to restore an archive entry. First check the whole report against the trusted deployment’s finalized receipt endpoint. Use the same cluster and program that issued the receipt.

```sh
node scripts/recover-evidence.ts --check PRIVATE_REPORT.json TRUSTED_HTTPS_ORIGIN
```

In an explicitly approved restore window, configure the destination evidence storage in the local operator process and repeat with `--apply`. The command verifies every receipt before the first write. Each record is written by hash with readback verification and no overwrite. If a batch stops partway through, rerun it against the same approved storage after resolving the error. Keep exports private and record the recovery outcome without including wallet history in operator logs.

## Verify locally

From the repository root: `node --test test/report.test.ts`. The checks cover hash/scope mismatch, FIFO allocations and cost uncertainty, exact UTC-date boundaries, alternate fiat, devnet separation, CSV and PDF extraction, stale/future prices, identity-checked OHLCV, and credential-free provenance links. PDF rendering was checked with Poppler against synthetic data. No live sale or provider-authenticated report is implied by those tests.

On Linux with `redis-server` and `redis-cli` installed, run `LAST_BID_TEST_REDIS=1 node --test web/tests/evidence-recovery.test.mts`. The test uses an isolated Redis server and fixture receipts from two source accounts in one packet. It verifies an outage with a local copy present, an interrupted batch restore, a repeatable retry and byte-identical JSON, CSV and PDF exports from fresh reader instances. Run the same failure and restoration sequence against approved staging storage before relying on hosted recovery.
