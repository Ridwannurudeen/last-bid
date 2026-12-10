# Last Bid program (local build)

An experimental Anchor program for voluntary, whole-token-account purchases on Solana. It transfers tokens into a program-controlled vault (never burns them), closes the seller’s chosen account, and records the sale in an Anchor CPI event. It does not assert tax treatment or prove that a token is worthless.

## Reproduce locally

The corrected runtime verification used SBPFv3, Anchor Rust crates 0.31.3, Agave 4.4.2 (packaged cargo-build-sbf 4.5.0), platform-tools 1.57, Node 24, and LiteSVM 1.6.3. Use a disposable export of the committed source for the framework compatibility pins. The commands below are for Linux, from this directory, with those tools installed:

```sh
isolated=$(mktemp -d)
git -C .. archive HEAD onchain | tar -xf - -C "$isolated"
(
  cd "$isolated/onchain"
  sed -i 's/0\.31\.1/0.31.3/g' Anchor.toml programs/last-bid/Cargo.toml
  cargo update -p anchor-lang -p anchor-spl
  cargo fetch --locked
  cargo test --locked --lib
  cargo build-sbf --arch v3 --tools-version v1.57 --sbf-out-dir "$isolated/artifacts" \
    --manifest-path programs/last-bid/Cargo.toml --offline -- --locked
  rm -f -- "$isolated/artifacts/last_bid-keypair.json"
)
readelf -h "$isolated/artifacts/last_bid.so" | grep 'Flags:.*0x3'
npm ci --ignore-scripts
(cd ../web && npm ci --ignore-scripts)
LAST_BID_TEST_ELF="$isolated/artifacts/last_bid.so" npm test
```

The historical SBPFv0 artifact is not a deployment candidate. Devnet requires SBPFv3 for new deployments and upgrades under [SIMD-0500](https://solana.com/es/upgrades/sbpfv3-programs); the local test address still must not be used to deploy.

This does not use a real wallet, API key, RPC, faucet, or funds. The test binary uses the fixed local address from `Anchor.toml`, which is not a deployable keypair. LiteSVM loads the actual SBF bytecode and standard Solana token/ATA/System programs. Tests populate the fixture loader’s ProgramData authority field to mimic a deployed upgradeable program, then send the real initialize instruction. Tests then create actual test mints, submit real signed instruction pairs through the emulator, and inspect token accounts, SOL balances and inner receipt data. The bridge test takes the actual web ABI instructions and sends them into LiteSVM, then verifies the web decoder reads the actual CPI receipt. See [the local verification record](PROOF.md). A local test is not a devnet, Phantom, Solflare, or mainnet run.

## Interface

The config, treasury, and vault-authority PDAs use `config`, `treasury`, and `vault` byte seeds. Treasury is system-owned, zero-data. Anyone may fund it with an ordinary system transfer. The inventory ATA is derived from vault authority, mint, and that mint’s own token program. Token-2022 deliberately accepts only extension-free mints or mints with the descriptive [MetadataPointer and TokenMetadata extensions](https://solana.com/developers/docs/tokens/extensions/metadata). It accepts standard token accounts or accounts with only `ImmutableOwner`. The program does not follow metadata pointers or interpret metadata for authorization; every other mint extension (including transfer fees and transfer hooks) and every other token account extension fails closed. Wrapped SOL, frozen and delegated accounts, partial balances, and independently controlled close authorities are refused.

- `initialize(price, fee, resale_price, evidence_signer)` may only be called by the upgrade authority of this exact program’s ProgramData. Test deployment fixture authority is not a live key.
- `sell(amount, evidence_hash, expiry, price, max_fee, sale_index)` requires the seller’s signature, a matching signed approval, and sufficient treasury balance. The source must be in the seller’s control. Membership in or exhaustion of the program vault is not a proof of market absence. It cannot transfer other wallet assets.
- `resale(expected_price, expected_amount)` lets a buyer transfer the approved SOL price and take the exact reviewed whole balance of the canonical vault into their already-initialized token account. There is no promised buyback, seller-specific provision, or direct public UI launch in this directory.
- `close_empty_vault`, `set_config`, `set_paused`, and `withdraw_treasury` are admin-only. Only empty vault ATAs can close. Pause blocks sales and resale.

### Evidence approval v2

The backend attestor signs the 32-byte SHA-256 digest of the canonical 216-byte envelope with Ed25519. The Solana transaction must put a self-contained native Ed25519 verify instruction immediately before Last Bid’s direct top-level `sell`. The client must use that exact structure (one signature, key at 16, signature at 48, message at 112; instruction indices all `u16::MAX`). The wallet builder can use `Ed25519Program.createInstructionWithPublicKey` in web3.js for the detached signature.

| Offset | Field | Encoding |
| ---: | --- | --- |
| 0 | domain | ASCII `LAST_BID_SALE_V3` |
| 16 | program ID | raw public key (32 bytes) |
| 48 | seller | raw public key (32 bytes) |
| 80 | source token account | raw public key (32 bytes) |
| 112 | mint | raw public key (32 bytes) |
| 144 | amount | u64 LE |
| 152 | evidence hash | raw SHA-256 digest (32 bytes) |
| 184 | expiry (Unix seconds) | i64 LE |
| 192 | approved price | u64 LE |
| 200 | maximum service fee | u64 LE |
| 208 | config version (admin revocation epoch) | u64 LE |

The program trusts the configured signer’s market, transferability and purchase checks. It independently constrains what the signed envelope authorizes, revalidates the token/account rules, and fails closed if the treasury cannot settle. Preserve evidence bytes privately and only make an evidence receipt public with explicit consent. Never place secrets or jurisdiction-specific claims inside the envelope.

`Config.sales_count` at byte 97 allocates the event sale ID and advances only on a successful sale. The finalized-sales field at byte 105 is the public count. The admin-only config version is at byte 113. Both config updates and pause changes revoke outstanding approvals by incrementing this version without altering any sale count. Distinct signed approvals against the same version can settle in either order. The new Config account is 1,673 bytes including its discriminator. Its admin-funded 64-entry replay window retains 128-bit prefixes of signed-message digests (a collision can only deny an approval) through their expiration (protocol maximum ten minutes). It refuses at capacity rather than evicting valid entries. Recreating the closed source does not renew a used signature. The replay window adds no per-sale rent. The retained clock floor also prevents evicted approvals from reviving if a future runtime reports a backwards timestamp. Prior Config account layouts and V1/V2 approvals are not compatible; do not point this build at an earlier deployment without an explicit migration.

Wallet Standard wallets that advertise v0 can review two sales in one atomic packet with a finalized, frozen lookup table containing the static addresses in the exact order defined by `web/lib/static-lookup.ts`. Configure its address with the corresponding `LAST_BID_DEVNET_ALT_ADDRESS` or `LAST_BID_MAINNET_ALT_ADDRESS`. The two-distinct-mint local packet is 988 bytes with both activity accounts, below the 1,232-byte cap. The rest of the selection is not signed: after finalization, request a fresh review for remaining sources. Without a verified table or v0 support, the app offers one legacy sale at a time.

`SaleEvent` field order after the CPI event tag and Anchor event discriminator: seller pubkey, mint pubkey, source pubkey, amount u64, price_lamports u64, total_fee u64, source_refund_lamports u64, net_before_network_fee_lamports u64, vault_rent_lamports u64, evidence_hash [u8;32], slot u64, unix_ts i64, sale_id u64. Read the CPI receipt only from successful transactions.

### What the wallet should show before approval

Show the token amount, the exact source ATA or account, the exact mint, posted price, maximum service fee, which rent belongs to the user, and the estimated Solana transaction fee. For a new vault, the service fee is the vault creation’s actual treasury debit, not an assumed rent constant. For an existing vault it is the flat configured fee. A new-vault service fee can consume the entire seller refund, and the tiny posted price may be **less** than the network fee. An advertised “net positive” must not omit network fees. For no-surprise approval, explicitly display transactions that cost more than they return and let the user decline them. No positive after-network payout is guaranteed. Never ask a user to bypass or ignore a wallet warning.

Do not deploy the local test address. Before any authorized deployment, reserve a real private deployment key outside the repo, synchronize the public program ID, regenerate and verify the build, obtain wallet/reproducibility/security reviews, and disclose upgrade authority, deployment fees, treasury and signer risks. The ELF byte count is not by itself a real deployment quote. There are no deployed mainnet or devnet addresses in this directory.

## Web transaction bridge

The web API prepares unsigned wallet packets; it never submits them. `/api/sell-tx` reviews up to four selected source accounts (one sale per packet) against the named cluster, approved market scope and treasury. The API requests network fee estimates with a deliberately invalid oracle signature. It retains each exact evidence snapshot before exposing any actual signed envelope to the simulation RPC. Review outputs carry a common blockhash and ordered sale indices. The wallet must review all packet outcomes, then send and finalize each in order. If any packet is failed or unresolved, stop and re-check the original signature; never assume it failed or blindly repeat state-changing instructions. The first packet is simulated server-side; later packets can simulate only once earlier ordinals have succeeded.

`/api/receipt` requires a finalized transaction and authenticates the CPI receipt against the reviewed on-chain instruction. `/api/vault` reads the finalized sales count and inventory and prepares unsigned resale with the exact price and amount. `/api/actions/sell` exposes one reviewed source account per Solana Action. Its default cluster is mainnet, which stays disabled without an explicit enable flag, independently configured program and oracle, verified real-market gate, and durable evidence. Devnet is explicitly selected and only accepts configured fixtures. For a configured devnet host the default RPC is Solana’s public devnet endpoint; optional `LAST_BID_DEVNET_RPC_URL` must be HTTPS with the verified full devnet genesis hash. No cluster should reuse either the same program ID or evidence key.

### Vault resale policy
The on-chain resale instruction waits 30 days after the most recent successful sale **into that mint's vault**. A permanent 24-byte vault-activity PDA preserves the last sale time and exact lifetime sale count even when the empty token ATA is closed. Treasury provides its one-time rent top-up; the seller price, ATA-rent reimbursement, flat fee and account refund are unchanged. The app/API refuses a buyer wallet found in that mint's finalized SaleEvents and never offers a purchase unless the number of unique verified events equals the finalized PDA count. Use an archival Solana RPC for resale; a bounded scan refuses an offer if it cannot prove completeness. The permanent seller block is an app/API policy, not an on-chain identity or tax determination; a direct invocation after the hold is outside that policy.
