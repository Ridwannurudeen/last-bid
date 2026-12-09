# Market evidence and five-wallet gate

## Verified live without a wallet

The reproducible test is `node scripts/market-smoke.ts`; the recorded market payload is [market-smoke.json](market-smoke.json). No account was connected and nothing was signed or sent.

- Jupiter full-size control: 1 SOL quoted to 60.929425 USDC on 9 Dec 2026 at 19:24:12 UTC.
- Jupiter dust control: 0.0001 SOL quoted to 0.006154 USDC. The matching CoinGecko/GeckoTerminal market still has an indexed pool above the liquidity threshold. **Dust by itself does not make an asset eligible.**
- Invalid input-mint control: HTTP 400 returned and classified **unknown**, never absent liquidity.
- Public GeckoTerminal supports live pool diagnostics. An unauthenticated CoinGecko API request returned 401. The Analyst wallet history, seven-day trades and historical prices could be checked against published schemas but were not exercised with credentials.

Official sources: [CoinGecko wallet trades](https://docs.coingecko.com/reference/wallet-trades), [wallet PnL](https://docs.coingecko.com/reference/wallet-pnl), [token trades](https://docs.coingecko.com/reference/token-trades-contract-address), [top pools](https://docs.coingecko.com/reference/top-pools-contract-address), [Jupiter quote-only orders](https://developers.jup.ag/docs/swap/order-and-execute).

## Run the non-mutating gate

```sh
npm run probe -- --owner OWNER --out artifacts/private-run OWNER PUBLIC_2 PUBLIC_3 PUBLIC_4 PUBLIC_5
```

Provide five distinct public addresses, one from the intended demo wallet. Do not send private keys. An optional CoinGecko Analyst key goes in the project's ignored local environment. A private JSON run includes the source wallet addresses and purchase signatures, so confirm permission before sharing it or use an independently public sample list. Use a new private output directory for each run. The CLI checkpoints each finished wallet, scans up to 1,000 accounts per wallet, and spaces public Jupiter quotes to avoid self-generated throttling. Complete inventories over the cap remain inconclusive; do not drop the remainder. Each wallet contains a/b/c + unknown classifications; the gate measures whether b represents at least one-fifth of the known-cost downside proxy in at least three wallets. The unknown count and known-cost coverage are included. Incomplete inventories, ambiguous routes and absent cost cannot silently pass. The check is not a measure of market size, actual realized losses, or tax losses.

Bucket a = live Jupiter output of at least one cent; bucket b = a recognized no-route response or Jupiter output below one cent; bucket c = blocked transfer. Charge known but unquoted cost against the denominator instead of treating it as no-route. Income, minting, transfers, liquidity management and wrapped SOL are not an acquisition proof. CoinGecko and direct RPC sources are distinguished. The strict RPC fallback currently accepts a known, wallet-signed Jupiter swap with matching wSOL/USDC token deltas (or an exact native SOL wrap and Jupiter debit) and unambiguous exact source-account history only. Native SOL lamport loss alone could be fee, rent or an unrelated transfer; those buys stay unknown. A truncated history, inconsistent units/order, duplicate signature, or FIFO inventory mismatch also remains unknown.

The *actionable eligibility* decision is separate from bucket b. It requires the five source checks, not just market-size or quote output. Poll failure, empty versus unavailable, and missing purchase proof are separately represented. Tickers are display-only; all decisions use the exact mint. Do not add a mainnet signer until real schema captures, support limits, and percentile coverage are verified.

**Status: not run, by owner request to leave wallet work pending.** No pass, fail, competitor comparison or customer demand claim.


## Window coverage and judge proof

Wallet trades default to a short recent window. Set explicit paired ranges: three adjacent 30-day windows for the normal scanner or approval refresh, and six for the full CLI research probe. Follow a separate cursor for each window. A capped, repeated, denied, or inconsistent page is not complete. The probe reports from/to, pages and rows per window; these are bounded observed trades, not a verified lifetime transfer history. Cross-check the exact account balance and keep an irreconcilable basis unknown. CoinGecko wallet transfers can identify a candidate transaction, but an inbound transfer or a SOL balance movement alone never proves a purchase.

Preserve the original 20% gate separately from the count that passed every eligibility check and the count with independently reviewed net proceeds. The latter is explicitly unmeasured without current terms and a real fee quote. Test equal current deposits, older deposits and an existing vault in the approved pilot; verify actual fees after finality.
