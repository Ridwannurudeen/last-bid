# Release gates and owner decisions

Keep the local build moving while evidence or an approval is pending. Record the exact revision and proof for each row. Passing a local validator run does not unlock a remote feature.

| Gate | Evidence before release |
|---|---|
| Local reproducibility | Commit, locked install, data and web tests, typecheck, production build and localhost HTTP smoke; independent Rust and executable program tests |
| Packed SDK | Locked install, local tarball installed outside the repository, strict consumer TypeScript and Node ESM; named browser and live RPC acceptance remain separately recorded |
| Exact release ELF | `node onchain/scripts/check-release-elf.mjs PROGRAM_ID EXACT_ELF EXPECTED_SHA256`; verifies the pinned SBPFv3 bytes and runs the entire executable suite, including operator lifecycle, with zero skipped tests |
| Local settlement | Isolated local validator, exact program dump, ordered sales, receipt and evidence, report exports, one-mint Action, resale and empty-vault close |
| Market viability | Owner-reviewed five-wallet threshold; authenticated bounded coverage; recognizable V2 no-route or dust results separated from unknown errors; paid purchase proof; disclosed test/reference pricing |
| Devnet pilot | Separate disposable keys, verified Devnet cluster/deployment, free test funds only, exact binary and finality, real wallet review without blocking warnings |
| Hosting | Authorized VPS origin and reviewer access, exact Next build, verified Nginx ingress and TLS, scoped server credentials and a signed-out browser check. Mainnet remains disabled during staging. [VPS preview](vps-preview.md) |
| Public readiness | Independent program review, approved admin recovery and treasury caps, provider monitoring, pause and evidence recovery, and a zero on-chain resale price during the sales-only pilot |

The Linux CI job also runs the disposable Nginx ingress check. The ELF gate is a separate release check against the explicitly selected binary; host Rust CI does not replace it. Internal source review and executable tests do not constitute an external audit.

## Request together when ready

1. **Mainnet deployment:** exact program revision/digest, configuration, upgrade authority, release window and pause plan.
2. **Real SOL:** fee and treasury caps, amounts, accounts, and expected on-chain actions. Deposit, sale proceeds, service charge and network fees are separate line items.
3. **Public GitHub push:** exact repository; revision; clean, full-history secret scan; links; what files and operational data stay private.
4. **Submission:** exact form and destinations, judge URL with signed-out verification, reviewed video, date/time and final permission to send.

The public-distribution step remains separate from an internal build or protected preview. Do not equate public deploy/test data with production adoption. Do not submit while these decisions are pending.
