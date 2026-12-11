# Local Last Bid stack

This setup is for development and reproducible acceptance on your own machine. It uses no wallet extension, public network, real SOL, or live market credentials for settlement.

## Run the web app

Install Node 24.10+ and use the repository root. From Windows PowerShell:

```powershell
npm.cmd run setup
npm.cmd run dev:web
```

Open http://127.0.0.1:3000. Use the labeled example, the read-only scanner, or the vault screen. The default preview does not load a signer, connect to a local validator, or simulate a real wallet approval. Stop it with Ctrl+C. To use a different local port, run `npm.cmd run dev:web -- 3010`.

## Run the validator and web service together

In the existing x86-64 Ubuntu WSL2 distro, from this repo:

```bash
bash onchain/local-validator/run.sh
bash onchain/local-validator/run.sh HEAD sales-only
```

On Windows PowerShell the same command can run directly:

```powershell
wsl.exe -d Ubuntu --cd /mnt/c/Users/gudma/OneDrive/Desktop/GITHUB-FILES/last-bid -- bash -lc 'bash onchain/local-validator/run.sh'
```

A different clone can run from its own WSL working directory. The first optional argument selects the source commit. The runner must match that commit and takes all helpers from its archived tree. The second selects `hold` (default) or `sales-only` with a zero resale price. The runner needs Node 24.10+, npm, Rust with Cargo and rustup, Python 3, Git, curl, binutils, bzip2, iproute2 and ordinary Linux process/namespace tools. It checks prerequisites, verifies the pinned Agave 4.4.2 and SBPF platform-tools artifacts, and installs locked npm dependencies in its own scratch space. Allow several minutes for a fresh build.

The runner exports the chosen commit into temporary WSL storage and compiles it with a disposable program identity. The export applies the pinned Anchor 0.31.3 compatibility overlay in place of the checkout’s 0.31.1 dependencies. A separate local-only HTTP overlay points Next.js at the private fixture cluster. The dependency install and build need registry access. Settlement and report checks run with loopback as the sole network interface. The HTTP server and validator shut down at the end.

## Read the result

On success the runner prints local paths to `proof/settlement-result.json`, `proof/pause-result.json`, `proof/restart-result.json` and `proof/manifest.json`. The manifest identifies the Git commit and tree, the profile, the disposable program address, toolchain versions and SHA-256 digests of the harness, effective build inputs, ELF, network record and proof outputs. Keep the tested commit available with the manifest. For a temporary candidate commit, retain a private Git bundle of that exact source alongside it. Inspect the sale receipts, resale refusal, `action-http.json` and exported JSON, CSV and PDF next to the manifest. The runtime workspace contains disposable signer files, a ledger and private logs. Share only the selected proof files.

The runner prepares and finalizes an emergency pause with disposable local keys before settlement. It checks refusal of new offers, rejection of a reviewed sale while paused, and rejection of the old approval after a fixture-only resume. Fresh offers then settle. Sale assertions cover first-vault rent, the treasury’s activity-account top-up, the subsequent flat fee, actual network fees, exact source closure and canonical evidence readback. Two sales use a frozen lookup table in an atomic v0 packet and one uses the single-mint Action. The `hold` profile verifies refusal during the 30-day hold. The `sales-only` profile verifies that settlement works with zero posted resale price and that the program refuses resale under that configuration. After settlement the runner starts a fresh web process with no evidence signer and reads the finalized receipts and the same archived evidence and exports. The clock-controlled LiteSVM suite verifies resale and rent recovery after the hold. Exports are labeled as test settlement without fiat estimates. Hosted storage, external Blink rendering and Devnet wallet approvals require their own checks.

See the [on-device acceptance record](local-acceptance.md) for measured outcomes and evidence limits.

For the normal checks, run `npm run setup` then `npm run test:ci`; use the [Windows and WSL notes](windows-local.md) for the emulator and Rust suites. See [production release gates](release-gates.md) before publishing anything.
