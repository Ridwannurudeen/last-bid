# Last Bid MVP release-candidate verification

## What passed on Dec 9, 2026

- Fresh source copy with both committed npm lockfiles installed; production Next.js build and signed-out Chromium desktop/mobile checks. The example does not contact wallets or APIs. Invalid addresses, unconfigured sale routes, missing evidence and unverified receipts return refusal states. A browser fixture also exercised paginated holdings, ordered review, and separate exports, with zero wallet-sign calls on rejection.
- Local suites cover market and gate checks, evidence persistence, signed scope, fixed-layout browser validation, fee/treasury predictions, finalized receipt parsing, report accuracy and archive handling. See exact commands and evidence below rather than inferring live usage.
- The transaction builder's exact unsigned sale, signed only by a synthetic key inside LiteSVM, executed against actual compiled SBF. The on-chain program moved the full balance, closed the source, produced an actual CPI sale event, and the web parser and report engine turned it into a record and CSV. Real emulator resale likewise binds amount and price. No network transaction took place.
- Public market control: a real Jupiter quote and GeckoTerminal pool lookup showed that a sub-one-cent quote can still be on a liquid mint. See [market-smoke.json](market-smoke.json). It is a no-wallet market diagnostic, not a prior customer sale or a passed five-wallet gate.
- The native Ed25519 + seller signature carried a 10,000-lamport network charge in the emulator. The 1,000-lamport nominal proposed price can leave a fresh-vault seller worse off. The UI reacts to the actual available quote; it does not advertise an unconditional positive result.
- Dependency check reported moderate advisories through the pinned web3.js JSON-RPC dependencies and no high/critical advisories on this registry check. No compatible upstream fix was offered by the registry for the complete set. See [program proof](../onchain/PROOF.md) and require independent release review; the test suite is not a security audit.

## Live acceptance not yet verified

| Boundary | Gate before claiming complete |
|---|---|
| Purchase coverage and liquidity threshold | The owner-inclusive Analyst probe completed with an inconclusive result. The launch requires a qualifying run with verifiable purchase coverage and priced evidence. [Market probe](market-probe.md) |
| Phantom/Solflare and real devnet sale | Commission only an approved isolated devnet program; witness actual reviewed approvals, sale/receipt/export, vault resale and test on mobile/desktop as appropriate. |
| Hosted app and Blink | Verify durable evidence retrieval after restart and signed-out access to the exact hosted release. Verify the actual supported Blink client; Action endpoint tests are not third-party compatibility proof. |
| Mainnet | Independent release review, explicit treasury/deployment approval, reviewed fee limits, valid release gate and separately approved wallet signature. Re-query rent because it changed even between two live reads. |
| Submission | Public repository, working app link, recorded real proof and video approval. No repository, app or final video was published; no Superteam form or X post was sent. |

To reproduce locally on Linux/WSL:
```sh
npm --prefix web ci
npm --prefix onchain ci --ignore-scripts
scripts/verify-mvp.sh
```
The private package includes the exact emulator binary (no keypair). In a source checkout without it, use the SBF build instructions in the on-chain README first. Rust test command and artifact digest are in [onchain/PROOF.md](../onchain/PROOF.md).

For browser checks with a production process on localhost, run `python3 scripts/browser-smoke.py --out artifacts/browser` using a configured Playwright Chromium. No paid or owner account is required. The staged credential guard is not a complete history scan; complete the latter before a public Git change.

## Solana Action HTTP smoke check

Start the unconfigured local app with `npm --prefix web run dev`, then run `node scripts/verify-actions-http.mjs` (pass a local origin if you chose another port). Dev and production both use webpack because the web app imports shared modules from the repository root. The smoke check verifies the mapping, cross-origin preflights, different Mainnet and Devnet chain IDs, disabled metadata when unconfigured, and invalid POST refusal. Use an explicit `?cluster=devnet` in the Devnet Action URL; omission intentionally selects Mainnet, whose sale path is disabled by default. This is not a third-party Blink render, a successful sale transaction, or a deployment.
