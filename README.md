# Last Bid

**A buyer for Solana tokens left behind.** Last Bid checks the exact account balance against Jupiter and CoinGecko before offering a nominal on-chain sale. A successful sale transfers the tokens into a public vault, closes the seller's empty token account and records a receipt. The app shows purchase price, account deposit returned, service fee and Solana network fee separately.

**Status:** deployed on Devnet at [`8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB`](https://explorer.solana.com/address/8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB?cluster=devnet), with initialized configuration, a funded treasury and three owner-held test mints. Unsigned legacy and two-sale v0 reviews passed. Human wallet approvals and their finalized sale receipts remain open. Mainnet is disabled: the authenticated five-wallet probe was inconclusive, with no fully eligible holdings. Fixture, local-validator, Devnet and Mainnet evidence are labeled independently. No tax treatment is promised.

## Run without a wallet

Use Node 24.10+ and npm. From the repository root:

```sh
npm run setup
npm run dev:web
```

Use `npm.cmd run setup` and `npm.cmd run dev:web` in Windows PowerShell if execution policy blocks the npm script shim. The preview binds to loopback and does not load a signer. Open [localhost:3000](http://localhost:3000). Expand **Rust Club** under **Example** to inspect the evidence, filter holdings, then switch to **Live scan** and enter any public address. Live scan is read-only and paginated. Without an Analyst credential, unverified fields stay unknown. A prospective sale is not labeled sold until a finalized Last Bid receipt matches its exact transaction and source account.

- [Desktop exit desk](web/docs/screenshots/01-exit-desk.png)
- [Mobile exit desk](web/docs/screenshots/02-exit-desk-mobile.png)
- [Expanded evidence](web/docs/screenshots/03-market-evidence.png)

## Developer paths

- [Local validator and web stack](docs/local-stack.md) to reproduce an entire sale on the same PC.
- [Windows and WSL setup](docs/windows-local.md) for platform-specific test commands.
- [Architecture and API boundaries](docs/architecture.md) for program, evidence, client, exports, vault and Action responsibilities.
- [On-chain build and tests](onchain/README.md) for compiling the local-only program and exercising settlement. Node-only smoke tests do not represent a validator rehearsal.

## Judge paths

1. **No wallet:** labeled example and real read-only RPC scan. Run `node scripts/market-smoke.ts` for a wallet-free live quote and indexed-pool control.
2. **Devnet wallet commissioning:** use the approved public test-mint fixture in Phantom or Solflare. The operator dry-run and authorized setup commands are in [the launch runbook](docs/launch-checklist.md). Test tokens intentionally skip purchase and market checks. Submit only via the browser's separate user approval. Wait for the receipt, open custody, download CSV/PDF and self-contained JSON. Never treat a devnet output as fiat proceeds or traction.
3. **Mainnet, after go/no-go:** preview reads are always separate from sales. Mainnet sales require a confirmed five-wallet gate, authenticated fresh evidence, a distinct program and signer, a tested issuer wallet and treasury, and a durable evidence store. With a compatible v0 wallet and a verified frozen lookup table, one approval can settle two accounts atomically. Otherwise, each approval covers one account. Review any remaining source accounts after the current packet finalizes.

For staging, follow the [protected VPS preview runbook](docs/vps-preview.md). Use a fresh signed-out browser to verify the approved origin. Check any external Blink client separately before listing it as supported.

## How CoinGecko API is used

| Endpoint | Product decision |
|---|---|
| `/onchain/networks/solana/tokens/{mint}/pools` | Exact-mint indexed reserve check over bounded pagination. A meaningful pool prevents a no-market authorization. Total reserves are not a promise of sell depth. |
| `/onchain/networks/solana/tokens/{mint}/trades`, `/onchain/networks/solana/pools/{pool}/trades` | Require a successful seven-day token/pool check before labeling no recent indexed trade. Timeouts and truncated/ambiguous coverage remain unknown. |
| `/onchain/networks/solana/wallets/{address}/trades` | Wallet trade cursor pages establish observed buys and reconciled FIFO holdings. RPC corroboration is separately labeled when used. |
| `/onchain/wallets/{address}/pnl?networks=solana` | Diagnostic source coverage only, not acquisition date or cost authority. |
| `/simple/price`, `/coins/{id}/history` | Current SOL/USD conversion for the full-size Jupiter quote, and dated indicative costing for verified RPC acquisitions. |
| `/coins/{id}/market_chart/range`, `/onchain/networks/solana/pools/{pool}/ohlcv/day` | Historical sale valuation and bounded pool context in reports. See [reporting methods](docs/reporting.md). |

Jupiter requests quote the full balance to SOL, without a taker. A validated routing failure can qualify for further checks; insufficient data cannot. Public GeckoTerminal is used for diagnostic pooling when no key is configured. It does not replace Analyst seven-day or wallet endpoints. **Data by CoinGecko API** ([attribution](https://brand.coingecko.com/resources/attribution-guide)).

## How Solana is used

- Reads both token program inventories, protects against frozen/delegated/unsupported accounts, and matches precise mint and account identity. Jupiter is quote-only; Last Bid never sends a Jupiter swap.
- The Anchor program verifies a short-lived signed market decision tied to the seller, source, full balance, program, evidence hash, expiry, approved terms and current configuration version. Devnet and Mainnet use separate attestors. The seller is the sole transaction signer.
- The same sale transfers tokens into a program-controlled vault and closes the empty source account. The public vault supports a separate reviewed resale with exact inventory and expected price bound to the instruction. No token is burned; no seller is promised a buyback.
- A Solana Action offers one reviewed transaction for the selected supported mint. The endpoint and Action metadata are implemented; wallet/registry/client acceptance must be verified separately before claiming a live Blink.
- The finalized on-chain CPI event is the receipt. Exported JSON carries the same hash-checked evidence; PDF and CSV preserve prices/fee/rent distinctions and unknown basis. CSV columns are mapped for personal review, not a filing-ready tax form.

## Verify and ship

```sh
git config --local core.hooksPath .githooks
python scripts/check-secrets.py
npm run setup
npm run test:ci
```

For the program suite in Ubuntu WSL2, build the local-only ELF per the on-chain guide, then run `npm run setup`, `npm run setup:program` and `npm run test:program`. The CI matrix runs the same web/data/HTTP command on Windows and Ubuntu, with no external signer.

Before making a repo public, run `gitleaks git --log-opts='--all' --redact=100 --no-banner .` against the exact repository and all refs to be shared. Configure the local hook after every fresh clone; the hook blocks known key patterns in staged files, but is not a substitute for checking Git history.

[On-chain build and tests](onchain/README.md) · [Five-wallet probe and gate](docs/market-probe.md) · [Report method](docs/reporting.md) · [Release runbook](docs/launch-checklist.md) · [Submission draft](docs/submission-draft.md)

Use the [Consumer Apps rules](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data) and keep keys outside Git. Never use the included emulator program identity for a remote deployment. No real deployment, funding, wallet approval, public push or submission is performed by the test commands.
