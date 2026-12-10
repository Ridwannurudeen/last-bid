# Windows local development and verification

The Windows working copy is the source of truth. No Git remote is needed for development or review. Treat Windows and WSL installs as separate: do not share `node_modules` across them.

## Native Windows PowerShell

```powershell
git config --local core.hooksPath .githooks
python scripts/check-secrets.py
npm.cmd run check
npm.cmd test
npm.cmd --prefix web ci --no-audit --no-fund
npm.cmd --prefix web test
npm.cmd --prefix web run build
npm.cmd --prefix web run typecheck
npm.cmd --prefix web run dev
```

Open `http://localhost:3000`. Use the labeled example without connecting a wallet. In a separate shell, `node scripts/verify-evidence-http.mjs` runs an isolated HTTP fixture and `node scripts/verify-actions-http.mjs` checks an unconfigured server.

## Solana suite on the same PC (Ubuntu WSL2)

Use the ordinary local Ubuntu distro for the Anchor/Solana toolchain. Work from the exact committed source in an isolated Linux test directory so Linux native modules do not replace Windows modules. Run `cargo test --manifest-path onchain/Cargo.toml --locked --lib`, then install both locked npm trees in that test directory and run `npm --prefix onchain test`. Use the verified local-only ELF for the emulator or compile one with a local-only fixture program ID. Do not copy a deployment key into the checkout.

LiteSVM 1.6.3 does not ship the required Windows x64 binding. The npm registry returned 404 for the matching native package. The native Windows Rust invocation also stopped before tests because the Microsoft linker was unavailable. Ubuntu WSL2 on the same machine is the supported path for these checks.

## Measured on December 10, 2026

| Where | Verified result |
|---|---|
| Windows Node 24.22.3 | 41 data tests and 26 web tests passed; production build and typecheck passed |
| Windows loopback HTTP | Production landing page, eight Action metadata/CORS responses, and the fixture exact-source evidence smoke passed |
| Ubuntu WSL2 on this Windows PC | 18 program package tests and 6 Rust tests passed |
| Windows Git | Gitleaks 8.30.1 reported no credential matches across the 12 restored commits after the pinned public genesis-hash exception |

The loopback HTTP checks are not a hosted preview or live network sale. Keep Devnet keys in an OS-protected location outside OneDrive and this repository. Do not reuse the former cloud payer or a local-validator payer for remote commissioning.
