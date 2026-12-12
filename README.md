# Last Bid

**Would this bid cover the fees?** Check the last bid before you burn it. Wallet cleaners decide a Solana token is dead from its price, value or pool reserves, then burn it. Last Bid first asks Jupiter for the exact full balance with your wallet as the taker and simulates that sale. It then shows what selling returns compared with burning. If you sell, you sign the Jupiter swap, then a second transaction that closes the emptied account with a memo anchoring the evidence hash. The server never signs. Not tax advice.

**Why it matters:** on 11 December we rechecked 234 balances from four selected public wallets. 225 amounts still matched and 222 produced clean unsigned simulations. Among 40 of those quoted below $0.10 the day before, 26 beat Jupiter's reported swap fees and 14 fell short. No trades were sent in that study. A market-data rule alone cannot tell those apart, and a quote alone is not a sale: in our three worked examples, the largest bid failed simulation. [Execution check](census/EXECUTION.md) · [How other cleaners decide to burn](docs/BURN_RULES.md)

**Status:** the Jupiter sell-and-close path is built and tested against fixtures. A real mainnet sale has not been signed yet. The earlier vault program is deployed on Devnet at [`8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB`](https://explorer.solana.com/address/8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB?cluster=devnet) for test fixtures only. It is not deployed on mainnet.

## Run without a wallet

Use Node 24.10+ and npm. From the repository root:

```sh
npm run setup
npm run dev:web
```

Use `npm.cmd run setup` and `npm.cmd run dev:web` in Windows PowerShell if execution policy blocks the npm script shim. The preview binds to loopback and does not load a signer. Open [localhost:3000](http://localhost:3000) and press **See three real examples**. It opens on one question, "Would this bid cover the fees?", with two balances from one public wallet side by side (recorded 10–11 Dec, unsigned): Solana Inu's quote beat Jupiter's reported fees by 41,544 lamports, Super Inu Protocol's fell 6,663 short. Each card shows the break-even, the cost of unstated fees that would flip its answer. A third balance, WarHound, is the control: its larger quote failed simulation. No key or wallet is needed. Then switch to **Live scan** and enter any public address. Live scan is read-only and paginated. Expand a holding with a Jupiter quote and press **Check the last bid (no wallet)**: the server quotes the exact balance with that address as the taker, simulates it unsigned over read-only RPC and shows the quote, the simulation, any refusal and any missing evidence separately. It never returns a transaction to sign; signing happens only in **Mainnet sell**. Without an Analyst credential, unverified fields stay unknown. A prospective sale is not labeled sold until a finalized Last Bid receipt matches its exact transaction and source account.

- [Desktop exit desk](web/docs/screenshots/01-exit-desk.png)
- [Mobile exit desk](web/docs/screenshots/02-exit-desk-mobile.png)
- [Expanded evidence](web/docs/screenshots/03-market-evidence.png)

## Developer paths

- [Local validator and web stack](docs/local-stack.md) to reproduce an entire sale on the same PC.
- [Windows and WSL setup](docs/windows-local.md) for platform-specific test commands.
- [Architecture and API boundaries](docs/architecture.md) for program, evidence, client, exports, vault and Action responsibilities.
- [On-chain build and tests](onchain/README.md) for compiling the local-only program and exercising settlement. Node-only smoke tests do not represent a validator rehearsal.
- [Loss Census](census/REPORT.md), [attestation crate](crates/lastbid-attest/README.md) and [evidence specification and mint feed](docs/EVIDENCE_SPEC.md) for independent use.

## Judge paths

1. **No wallet:** labeled example and real read-only RPC scan. Run `node scripts/market-smoke.ts` for a wallet-free live quote and indexed-pool control.
2. **Devnet wallet commissioning:** use the approved public test-mint fixture in Phantom or Solflare. The operator dry-run and authorized setup commands are in [the launch runbook](docs/launch-checklist.md). Test tokens intentionally skip purchase and market checks. Submit only via the browser's separate user approval. Wait for the receipt, open custody, download CSV/PDF and self-contained JSON. Never treat a devnet output as fiat proceeds or traction.
3. **Mainnet sell (real funds):** choose **Mainnet sell**, connect Phantom, Solflare or Backpack, expand a holding with a route and press **Check the last bid**. The review shows the quoted proceeds, the sale fees, the deposit returned on close and the difference from burning. The holder signs the Jupiter swap, then the closing receipt. Each is checked in the browser before the wallet is asked: the swap must be paid and signed only by the holder, and the receipt may only close that account back to the holder and write the reviewed memo. The vault program sale stays Devnet-only.

For staging, follow the [protected VPS preview runbook](docs/vps-preview.md). Use a fresh signed-out browser to verify the approved origin. Check any external Blink client separately before listing it as supported.

## Verification status

| Check | Status |
| --- | --- |
| Exact local program build | Verified in Ubuntu WSL with the fixed fixture identity and a separate disposable ELF for the operator lifecycle. The suite exercised settlement, receipt parsing and hold behavior. |
| Local evidence and read-only feed | Verified with the app over loopback. A wallet inventory fixture populated the mint feed, whose public observation hash recomputed. |
| Five-wallet formal market gate | Historical authenticated replay verified. **INCONCLUSIVE** across 354 balances. The expanded census route results are **NOT VERIFIED**. |
| Devnet wallet and Blink acceptance | The handoff records the deployed and initialized Devnet program and unsigned reviews. Finalized human-wallet sales in Phantom and Solflare and a named external Blink client are **NOT VERIFIED**. |
| Hosted public preview and release | **NOT VERIFIED**. A real mainnet Jupiter exit and its receipt have not been signed yet. |

## Three-minute video script

| Time | Show and say |
| --- | --- |
| 0:00–0:20 | Show retained Solana balances. Explain how Last Bid checks whether a full balance has an executable route and how a finalized sale can give the owner a dated record. |
| 0:20–0:50 | Open the Loss Census report. Say five wallets, 354 balances, 38 positive sub-cent routes, zero corroborated true no-route and an inconclusive gate. Name the sample, venues and December 10 window. Update the figures only after a newer run is verified. |
| 0:50–1:20 | Paste a public wallet into preview and expand a real refusal. Let the displayed reason and its time-stamped sources explain what the app decided. |
| 1:20–2:10 | In labeled Devnet, expand the eligible fixture, show the reviewed amount and fee, then approve in Phantom. Wait for finalized status, verify the receipt hash and export CSV and PDF. Capture this scene only after the actual wallet run passes. |
| 2:10–2:35 | Open the Rust verifier, evidence specification and read-only mint feed. Recompute a feed observation hash on screen. |
| 2:35–3:00 | Close with the expanded census and the invitation for wallets and reporting tools to try the public components. Say “Data by CoinGecko API” and “Not tax advice.” |

## How CoinGecko API is used

| Endpoint | Product decision |
|---|---|
| `/onchain/networks/solana/tokens/{mint}/pools` | Exact-mint indexed reserve check over bounded pagination. A meaningful pool blocks a vault-sale authorization. Total reserves are not a promise of sell depth. |
| `/onchain/networks/solana/tokens/{mint}/trades`, `/onchain/networks/solana/pools/{pool}/trades` | Require a successful seven-day token/pool check before labeling no recent indexed trade. Timeouts and truncated/ambiguous coverage remain unknown. |
| `/onchain/networks/solana/wallets/{address}/trades` | Wallet trade cursor pages establish observed buys and reconciled FIFO holdings. RPC corroboration is separately labeled when used. |
| `/onchain/wallets/{address}/pnl?networks=solana` | Diagnostic source coverage only, not acquisition date or cost authority. |
| `/simple/price`, `/coins/{id}/history` | Current SOL/USD conversion for the full-size Jupiter quote, and dated indicative costing for verified RPC acquisitions. |
| `/coins/{id}/market_chart/range`, `/onchain/networks/solana/pools/{pool}/ohlcv/day` | Historical sale valuation and bounded pool context in reports. See [reporting methods](docs/reporting.md). |

The scan quotes the full balance to SOL without a taker. **Check the last bid** asks Jupiter again with your wallet as the taker and reads CoinGecko's on-chain token data (`/onchain/networks/solana/tokens/{address}`: price, reserves summed across indexed pools, 24-hour volume), so the review shows the market's mark beside the quoted bid. The market data is shown only; it is kept out of the stored and anchored evidence. A missing or slow read never blocks a sale. Public GeckoTerminal is used when no key is configured. **Data by CoinGecko API** ([attribution](https://brand.coingecko.com/resources/attribution-guide)).

## How Solana is used

- Reads both token program inventories, protects against frozen/delegated/unsupported accounts, and matches precise mint and account identity. On mainnet the holder signs a Jupiter swap of the exact full balance (JupiterZ excluded, simulated first), then a close-and-memo receipt. The server never signs either.
- The Anchor program verifies a short-lived signed market decision tied to the seller, source, full balance, program, evidence hash, expiry, approved terms and current configuration version. Devnet and Mainnet use separate attestors. The seller is the sole transaction signer.
- The same sale transfers tokens into a program-controlled vault and closes the empty source account. The public vault supports a separate reviewed resale with exact inventory and expected price bound to the instruction. No token is burned; no seller is promised a buyback.
- A Solana Action offers one reviewed transaction for the selected supported mint. The endpoint and Action metadata are implemented; wallet/registry/client acceptance must be verified separately before claiming a live Blink.
- Mainnet exits: the close-and-memo transaction is the receipt. Paste its signature into **Find a finalized sale** and Last Bid rereads the memo, the close and the referenced swap at finalized commitment and reports the wallet's SOL change for each step. Devnet vault sales: the finalized CPI event is the receipt, with JSON, PDF and CSV exports. CSV columns are mapped for personal review, not a filing-ready tax form.

## Verify and ship

```sh
git config --local core.hooksPath .githooks
python scripts/check-secrets.py
npm run setup
npm run test:ci
```

For the program suite in Ubuntu WSL2, build the local-only ELF per the on-chain guide, then run `npm run setup`, `npm run setup:program` and `npm run test:program`. The CI matrix runs the same web/data/HTTP command on Windows and Ubuntu, with no external signer.

Before making a repo public, run `gitleaks git --log-opts='--all' --redact=100 --no-banner .` against the exact repository and all refs to be shared. Configure the local hook after every fresh clone; the hook blocks known key patterns in staged files, but is not a substitute for checking Git history.

[On-chain build and tests](onchain/README.md) · [Five-wallet probe and gate](docs/market-probe.md) · [Report method](docs/reporting.md) · [Release runbook](docs/launch-checklist.md) · [Submission draft](docs/SUBMISSION.md)

Use the [Consumer Apps rules](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data) and keep keys outside Git. Never use the included emulator program identity for a remote deployment. No real deployment, funding, wallet approval, public push or submission is performed by the test commands.
