# Last Bid release runbook

No external step in this runbook is executed by a test, build, or dry run. Deployment expense, funding, wallet use, public GitHub/Vercel/video posting and the actual Superteam submission require their own approval.

## Do first: verify without external writes

- Run root data, report, server and client suites; run Rust and LiteSVM on compiled program bytes; run Chromium desktop/mobile production smoke. Verify a clean install of the exact release tree.
- Check both potential net states: fresh-vault reimbursement and existing-vault flat fee. The initial draft 1,000-lamport nominal price can cost more than it returns after the native Ed25519 and transaction fees. Do not waive the browser's negative-net check. Read actual fees per reviewed transaction.
- The current program serializes one sale per packet. No lookup table required. Later ordinals are signed as a reviewed batch but simulated just before their sequential broadcast after prior finality, not against the initial state. If an actual wallet cannot sign the batch as reviewed, fall back to individually requested reviews.
- For a deployment estimate, run `node scripts/check-deploy-rent.mjs EXACT_ELF EXPECTED_SHA256 devnet` (or `mainnet-beta` for the Mainnet comparison). It performs read-only queries after checking the binary hash and cluster identity. Rebuild with the real chosen program ID first. Rent-exempt balances are not total deployment costs.

## Bring up a separate devnet judge path after approval

1. Allocate a dedicated devnet deployment identity and attestor outside this repo, using the approved secret manager. Use a distinct program ID and attest signer on each chain. The local fixture ID in the source is uncommissionable; update the program source/Anchor config and regenerate and check IDL/ELF with the chosen address before deployment. Confirm the full actual rent budget with owner.
2. Use the Solana CLI to deploy only after review/approval of the source, exact binary, upgrade authority, signer and fees. Confirm the network identity and finalized executable/program data before initialization.
3. The operator script does not write unless both `--execute DEVNET` and the local authorization variable `LAST_BID_CONFIRM_DEVNET_WRITE=OWNER_APPROVED_DEVNET_ONLY` are set. It never supports mainnet writes. For dry-run summaries:

   ```sh
   cd onchain
   node scripts/operator.mjs plan --cluster devnet
   node scripts/operator.mjs initialize --program DEVNET_PROGRAM_PUBLIC_KEY
   node scripts/operator.mjs fund-treasury --program DEVNET_PROGRAM_PUBLIC_KEY
   node scripts/operator.mjs create-mint --token-program spl
   node scripts/operator.mjs mint-fixture --token-program spl
   ```

   For approved real devnet operation: `initialize` takes `--price`, `--fee`, `--resale-price`, `--attestor` and `--operator-file`; `fund-treasury` uses `--fund-lamports`, `--max-fund-lamports` and `--operator-file`; `create-mint` takes `--token-program spl|token-2022` and `--operator-file`; `mint-fixture` additionally needs the allowlisted `--mint`, public devnet `--seller` and `--units`. No secret value belongs on the command line or in chat. A provisioner pays test ATA rent for an explicitly requested fixture; the judge need not reveal a custody key. A fresh equal-deposit fixture needs a configured sale price above its actual network fee to show a nonnegative outcome.
4. Set the same pinned program ID on both devnet program env fields, the fixture allowlist, a matching **dedicated** server-only devnet attestor, and durable storage for hosted operation. The configuration may use local disk only when running on a persistent local devnet development machine. Keep the market check visibly skipped in devnet.
5. Run one Phantom and one Solflare approval using disposable devnet wallets, first individual sale and then two-sale approval where supported. Each user must see exact full balance, account closure, price, rent and fees. Treat blocking wallet warnings as failures; don't ask judges to bypass them. Verify receipt, export, vault, resale and Blink after finality and separately check the no-wallet judge path signed out. Only promote recorded, attributable results to the video.

## Mainnet launch is conditional

1. Run the owner-included five-wallet probe with actual Analyst access and archival RPC. Record legitimate negative results too. If it fails, do not enable a mainnet button. If it passes, create a compact, private gate receipt with `npm run verify-gate -- PATH_TO_PRIVATE_RESULT OWNER_PUBLIC_ADDRESS`. The release config validates the SHA-256, age, five unique wallets, inclusion of the owner wallet and three threshold results. It is not a replacement for the privately retained exact raw report.
2. Commission separate mainnet deployment and oracle identities; require an independent review, finalize the exact artifact and ask for separate deployment/treasury/spend approval. The app signs attestations only after another exact-size market check, authenticated CoinGecko confirmations, current terms and receipt persistence. Nonce alone is not a count of sales.
3. Use a durable evidence namespace via approved [Upstash Redis REST](https://upstash.com/docs/redis/features/restapi) credentials. Hash-linked evidence is data derived from public wallet/market activity, but legal record handling and access policy still need review before a public pilot. Store no keys and use the narrowest provider permissions suited to persistence. Finalized receipt exports need the saved evidence for reconstructed lot cost; readers retain a copy via JSON.
4. Review actual settlement and public report before making any fiscal claim. Mainnet is off by default. Turn it on only with approved config, real terms, with a distinct live signer, and after one explicitly approved real-wallet sale is ready. Keep public optional resale distinct from any suggestion of seller buyback. Pause on unexpected fee/refund mismatch, custody state drift, evidence problems or any wallet warning.

## Vercel and submission

- Configure the Vercel project Root Directory as `web`, using framework auto-detection. The [Vercel monorepo settings](https://vercel.com/docs/monorepos/monorepo-faq) must include source files outside that root for shared `src/`. Use approved server-only secrets in the environment and a real HTTPS app origin for Action metadata. Do not put attestor, provider or KV credentials in any `NEXT_PUBLIC` variable. Run the same verifier against the deployed revision once authorized.
- See the [protected preview checklist](preview-deploy.md) for what can ship without enabling Mainnet or exposing the repo.
- Inspect public Git history with an independent credential scanner before visibility changes; the staged hook is only a guard. Never publish the probe wallets, request logs, deployment files, or any private key. Authorize the public repository and video links separately.
- [Consumer Apps rules](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data): working app or demo, public GitHub, video up to 3 minutes viewable by link, README with setup and environment template, sponsor and Solana sections, two to four screenshots/GIFs and attribution. [Submission draft](submission-draft.md) remains private and should receive exact recorded evidence only.
- Aim for authenticated-data and wallet readiness first, reserve the final 48 hours for clean-clone tests and recording, and submit well ahead of Dec 15 at 23:59 UTC (Dec 16 at 00:59 UTC+1). No public deploy, public video, social post, or submission is implied by local tests.
