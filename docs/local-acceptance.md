# On-device acceptance records

## Version-checked resume

Both isolated Agave profiles prepared a valid resume, renewed the pause and rejected the older signed resume with `ConfigVersionChanged` 6003 while its blockhash was still valid. The old resume was simulated only. Each newly reviewed resume finalized at config version 3. Fresh approvals then finalized all three sales per profile, and the signerless restart recovered all six receipts and byte-identical exports. Only the three fixture admin fees changed the watched admin balance during the pause and resume sequence.

| Profile | Source commit | Manifest SHA-256 |
| --- | --- | --- |
| `hold` | `a4fc414864facc7acb6b79e09b0e41218854363a` | `1adfc7f4d471168b74ec04ebc575710bb0710b4bb74c6e38cf13b4b2d50b02a8` |
| `sales-only` | `14f906ae16bdf55c39a19b5d97c3b9d0e6a8fe8e` | `14b35625757aadbef50a8def915c7c701df965671819b57e960277e0eb72b9a4` |

The two commits used byte-identical Rust source, pause tooling and validator rehearsal. The later `hold` commit includes the regenerated IDL. Independent verification matched all 22 files in each manifest. Both built and deployed binary pairs matched byte for byte. The deployed fixture programs were 364,168 bytes. Seven locked Rust tests and 29 executable program and operator tests passed, including refusal of legacy unpause and non-admin resume.

## Emergency pause and resume

The `hold` and `sales-only` profiles ran from candidate commit `8da52ec6217e044e766fbaca22e2a357fa2308cb` and tree `5e229c28324ef59db5a90a7bb48ade650c8f3415`. Each ran the archived production pause preparation and verification functions against a separate isolated Agave ledger. The disposable admin signed the reviewed message. The finalized record matched the message digest and the 5,000-lamport fixture fee. The resume also finalized and charged 5,000 fixture lamports.

Each profile observed config versions 0, 1 and 2. While paused, the sale review returned HTTP 409. Simulating the same seller-signed approval produced `Paused` 6002. After resume, the same approval produced `ConfigVersionChanged` 6003. Both simulations kept the original blockhash and neither submitted the sale. The seller, source, vault, activity and treasury snapshots matched. Fresh sale approvals then finalized all three sales in each profile. The signerless restart recovered all six receipts and byte-identical exports. This verifies the local preparation and readback functions. The public CLI transport and custody wallet still require the approved Devnet run.

| Profile | Manifest SHA-256 | Pause proof SHA-256 |
| --- | --- | --- |
| `hold` | `529c3896bd7aaa3fa3d7a6a7e4b07e4d2ed36acef0ebdbe55160fb8fb116edd6` | `24982ff6382db4a6fe24756aeaa953e5aa65cc46d1f3d51cd71eaf5d035a59ff` |
| `sales-only` | `4d65bfc3129976d39d1487bcbf4510f594626575cc31e3bf9264255fbdc3f110` | `ec5c66693bf154d99df69c7aca727e04a8ad26b69570058e69531d2ad7e494b6` |

An independent verifier matched all 22 file digests per profile to the archived source and run artifacts. Both built and deployed binary pairs matched byte for byte.

## Reproducible release candidate

The private source bundle preserves candidate commit `866270f3e306a5fd7c229d12c8b3fc94f9c3e001` and Git tree `496fa9d76d345d5037172a4a8cee5ef08ba7aa08`. A clean checkout passed the credential scan over 22 commits, locked dependency installation, 69 data tests, 54 standard web tests, nine SDK tests, seven locked Rust tests, typecheck, production build and loopback HTTP smoke. The separate Linux suite passed 78 checks with isolated Redis, including interrupted evidence recovery.

The validator runner rejected an altered copy of its entry point before tool downloads. The `hold` and `sales-only` rehearsals finalized three sales each and recovered all six receipts and exports after restart. An independent verification matched all 19 manifest file digests in each run, including the archived helpers and byte-identical built and deployed ELF. Each 361,552-byte binary used its own disposable program address. The records identify the exact runs and provide no approval to deploy elsewhere.

| Profile | Manifest SHA-256 |
| --- | --- |
| `hold` | `43d0de63f7b665a3e67ddba6168771a4e4d3e245e06948c307b13b3dacace4ca` |
| `sales-only` | `bdfa464a85cdfeca7eebfe5adc56813964cce990049bb50b52668592d90f29e5` |

## Hold, sales-only, and archive restart

Two isolated Agave runs used source snapshot `266d97069dd9e903923a70ede44a4ff742582b03` with separate disposable program identities. Each finalized three sales and verified the resulting receipts. The `hold` run posted a 21,000-lamport resale price and finalized a rejected resale with `VaultHoldingPeriod`. The `sales-only` run posted zero and finalized a rejected zero-price resale with `ResaleDisabled`. The failed attempts rolled back buyer account creation and changed only the buyer's balance by the exact transaction fee.

Both runs then stopped the local Next.js process and restarted it without an evidence signer. Issuance stayed disabled. Each fresh process retrieved three finalized receipts and the same three canonical evidence records from the existing local archive. JSON, CSV and PDF exports matched the pre-restart outputs, and vault state was unchanged.

| Profile | Settlement JSON SHA-256 | Restart JSON SHA-256 |
| --- | --- | --- |
| `hold` | `2a32f20ddf6d1d2649e0512d92bb01f626bfa0b85757d5637fda90f9f3378952` | `5f57dea153767ea03a49b76d0dc2473c957ea1d936f5768afbcee2ed6bdfed02` |
| `sales-only` | `b690899d369b79309e7f975e78611b8aef66f32ad3c7d6f6e6a2fb5af9c6222d` | `86bbb40a9f0d4fece5918ece4de750231ca46e9794e90a450e17db90ce5f5257` |

## Sales-only pilot build

Source snapshot `9fde77f02d5e7af0b80d8583ba0006d0ee104cc4` produced a **361,552-byte SBPFv3 ELF** under a disposable program identity. SHA-256 `b2942f2d50fd4e3d81862db1f75940917b577f1679661ad0cb600d5b5be761b6`. The isolated Agave validator’s dump matched those bytes. It finalized the 988-byte atomic sale pair and the 827-byte Action packet, returned three receipts and exports, and refused early resale. Settlement JSON SHA-256 `5313176088aa9cdee8036712554587dce1c332f37ebba0feca283ac052770eeb`.

Seven Rust tests and 28 emulator and operator tests passed, including zero-price resale refusal after the hold, continued sales while resale is closed, and exact unsigned pause simulation. The emulator used the corrected pause fixture with the source-derived local program ID and a funded disposable test admin. The vault’s closed-resale state and positive-price branch were also verified in Chromium at desktop and mobile widths. Mainnet availability and custody-wallet signing remain separate commissioning checks.

## Initial program and executable suite

On December 10, 2026, the source export at `1c1af0aed7fef8cd38f217cca76de95694e6593b` compiled to a **360,896-byte SBPFv3 ELF**. SHA-256 `7c88ca1435eac8f19db214415fc7d78060f3064a4e3992c1d0571734710f085a`. The WSL build used Agave 4.4.2, platform-tools 1.57, a disposable program identity and pinned Anchor 0.31.3 compatibility dependencies. The regular locked host Rust suite at that commit passed seven tests using the repository dependencies.

LiteSVM ran the exact same ELF and the program package passed 21 tests. The emulator verified resale after clock advancement, empty-vault close and rent recovery, and a 988-byte atomic two-mint packet. The **1,000-lamport** fixture price left a fresh-vault seller **9,000 lamports below their initial balance** after the measured network fee.

A subsequent suite against that byte-identical ELF passed **22 program tests**. One fixture filled the 64-slot replay window with distinct settled sales at a controlled chain time. The 65th sale left its balance and the treasury unchanged through the exact expiry second. One second later the same reviewed approval settled after the older reservations expired. This establishes replay-window behavior under the fixture clock. Actual throughput still depends on contended accounts, confirmation and RPC performance.

## Roadmap snapshot acceptance

The isolated source snapshot `a76ab5c5f4783fa8b98a1ca942bee93b77d799b4` incorporated the local treasury limits, provider credit guard, SDK, evidence recovery and seller registry updates. The validator installed a fresh **360,896-byte SBPFv3** build with disposable program identity and SHA-256 `6eb4fedfa2b32a45a405da48343d6c8114c7850b7ddbdf1d1e31e15336124b40`. It finalized the 988-byte atomic sale pair and the 827-byte Action packet, closed all three reviewed source accounts, returned the three receipts and exports, and refused the early resale with HTTP 409. Settlement JSON SHA-256 `e92e617c7c70dd72938db92f56955d3235db5e4b302977916fc866954e467b46`.

The fixture cluster exercises settlement and readback. The Mainnet-only treasury and Pro credit limits, midnight reservation, and 130-sale seller registry were verified separately against isolated Redis 7.0.15. Evidence restoration was verified against a disposable local destination. The SDK was packed and exercised by a fresh ESM/TypeScript consumer and a loopback Chromium app.

## Validator run at 1c1af0a

The local validator dump byte-matched the ELF above. The Next.js server ran in the same private loopback namespace through the local HTTP overlay. Both processes shut down after the run. All values in this table are local test lamports.

| Finalized packet | Wire bytes | Network fee | Seller balance change | Treasury balance change |
| --- | ---: | ---: | ---: | ---: |
| Two new mints via frozen lookup table, 41 and 43 units | 988 | 15,000 | +35,000 | −2,165,840 |
| Single-mint Action into the existing vault, 45 units | 827 | 10,000 | +1,954,280 | +75,000 |

Each new source refunded 2,074,080 and paid that amount as vault rent. Treasury activity funding was 1,057,920 per new mint. The existing-vault Action refunded 2,039,280 and charged the 100,000 flat fee. All three source accounts closed. The final custody balances were 86 and 43 units. The hold was enforced by HTTP 409 and finalized on-chain error 6026. The rejected attempt left the vault and treasury balances unchanged and rolled back the buyer account creation.

The three scoped receipts matched their archived evidence hashes. The report returned three records as JSON and CSV and a local-test PDF. Settlement JSON SHA-256 `79e512228e6d1a65b5511d98ab590fad76bface7b3bd509a85acc106cbb29ed1`. PDF SHA-256 `cb8db3167d1204b33fbc07b12d7db59616b066773a22421c2a8496bb76100f09`. Public wallet approval, provider-backed evidence, and external Blink rendering remain unverified.

## Earlier validator run at ef8e186

The on-device run on December 10, 2026 used committed source ef8e186, Ubuntu WSL2, an isolated real Agave 4.4.2 validator, and a fresh SBPFv3 build. The program dump matched the installed ELF byte for byte. The validator and real Next.js HTTP server shared a network namespace with only loopback.

## Settlement measurements

All figures below are **local test lamports**. The first seller source was a normal 170-byte Token-2022 account. An earlier underfunded fixture was correctly rejected and is not included in these results.

| Flow | Units | Source refund | Service charge | Network fee | Seller changes after fee | Treasury change |
|---|---:|---:|---:|---:|---:|---:|
| Batch 1, creates vault | 41 | 2,074,080 | 2,074,080 | 10,000 | +15,000 | −25,000 |
| Batch 2, existing vault | 43 | 2,039,280 | 100,000 | 10,000 | +1,954,280 | +75,000 |
| One-mint Action, existing vault | 45 | 2,039,280 | 100,000 | 10,000 | +1,954,280 | +75,000 |

All three finalized receipts were parsed from the executed instructions; the exact seller source accounts closed. The public-shaped vault showed 129 test units. A buyer took all 129 for 21,000 lamports, separately paying 2,074,080 for a new buyer account deposit and 5,000 in network fees. Admin close recovered 2,074,080 to the treasury. The final vault inventory was empty and its finalized sales count was 3.

## Evidence and delivery

- The Action mapping, CORS preflight, chain header, metadata and unsigned POST all passed; the actual prepared transaction finalized as sale 3 using a local fixture signer.
- The evidence route returned canonical stored bytes matching a finalized sale's digest. JSON, CSV and PDF returned HTTP 200, with the same receipt and test-only values. The test verified that there were no fiat valuations and that local links did not point to public explorer receipts.
- Verified output digests: settlement JSON SHA-256 `df776533699f097262ec1b642e13bb3bff010bc16d4510cbd9e194e1c7c3ecce`; PDF SHA-256 `82eaf55f5aa8447e583ad1f088846ff94f4aaaa9e7b68493818620206d0241f3`. Digests identify one recorded run; a new run uses a different ledger, hash and timestamp.

This is strong local settlement evidence. It does not establish a remote Devnet or Mainnet sale, a real-wallet approval screen, third-party Blink support, production traffic or any conclusion about the market gate. Start a fresh run with the [local stack guide](local-stack.md).
