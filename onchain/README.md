# Last Bid program (local build)

An experimental Anchor program for voluntary, whole-token-account purchases on Solana. It transfers tokens into a program-controlled vault (never burns them), closes the seller’s chosen account, and records the sale in an Anchor CPI event. It does not assert tax treatment or prove that a token is worthless.

## Reproduce locally

The December 11 fixed-ID build used the repository's locked Anchor Rust crates 0.31.1, Agave 4.4.2 (packaged cargo-build-sbf 4.5.0), platform-tools 1.57, Node 24, and LiteSVM 1.6.3. The commands below are for Ubuntu WSL or Linux, from this directory, with those tools installed:

```sh
isolated=$(mktemp -d)
git -C .. archive HEAD onchain crates/lastbid-attest | tar -xf - -C "$isolated"
(
  cd "$isolated/onchain"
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

The default test run uses the fixed local address and skips the operator lifecycle when its fixture is absent. To include it while preserving the fixed-ID binary for all other cases, compile a second disposable ELF differing only in `declare_id!` and supply its public ID and binary through `LAST_BID_OPERATOR_TEST_PROGRAM` and `LAST_BID_OPERATOR_TEST_ELF`. For a release, run the following command from `onchain/` with the public program ID, the matching SBPFv3 ELF and its independently reviewed SHA-256 digest.

```sh
node scripts/check-release-elf.mjs PROGRAM_ID EXACT_ELF EXPECTED_SHA256
```

The gate checks the digest before starting any tests. It uses a private copy of those bytes for every program fixture, including the four-operation lifecycle. LiteSVM executes the signed fixture transactions locally. A mismatch between the program ID and binary fails during execution. Success prints the program ID, hash, byte count and full test counts. Every test must pass with zero skips, cancellations or pending tests. A disposable candidate from the [isolated validator rehearsal](../docs/local-acceptance.md) can also be checked this way.

The historical SBPFv0 artifact is not a deployment candidate. Devnet requires SBPFv3 for new deployments and upgrades under [SIMD-0500](https://solana.com/es/upgrades/sbpfv3-programs); the local test address still must not be used to deploy.

This does not use a real wallet, API key, RPC, faucet, or funds. The default local fixture binary uses the fixed local address from `Anchor.toml`, which is not a deployable keypair. LiteSVM loads the actual SBF bytecode and standard Solana token/ATA/System programs. Tests populate the fixture loader’s ProgramData authority field to mimic a deployed upgradeable program, then send the real initialize instruction. Tests then create actual test mints, submit real signed instruction pairs through the emulator, and inspect token accounts, SOL balances and inner receipt data. The bridge test takes the actual web ABI instructions and sends them into LiteSVM, then verifies the web decoder reads the actual CPI receipt. See [the local verification record](PROOF.md). A local test is not a devnet, Phantom, Solflare, or mainnet run.

## Interface

The config, treasury, and vault-authority PDAs use `config`, `treasury`, and `vault` byte seeds. Treasury is system-owned, zero-data. Anyone may fund it with an ordinary system transfer. The inventory ATA is derived from vault authority, mint, and that mint’s own token program. Token-2022 deliberately accepts only extension-free mints or mints with the descriptive [MetadataPointer and TokenMetadata extensions](https://solana.com/developers/docs/tokens/extensions/metadata). It accepts standard token accounts or accounts with only `ImmutableOwner`. The program does not follow metadata pointers or interpret metadata for authorization; every other mint extension (including transfer fees and transfer hooks) and every other token account extension fails closed. Wrapped SOL, frozen and delegated accounts, partial balances, and independently controlled close authorities are refused.

- `initialize(price, fee, resale_price, evidence_signer)` may only be called by the upgrade authority of this exact program’s ProgramData. Test deployment fixture authority is not a live key.
- `sell(amount, evidence_hash, expiry, price, max_fee, config_version)` requires the seller’s signature, a matching signed approval, and sufficient treasury balance. The source must be in the seller’s control. The sale moves only the approved account's full token balance.
- `resale(expected_price, expected_amount)` lets a buyer transfer the approved SOL price and take the exact reviewed whole balance of the canonical vault into their already-initialized token account. There is no promised buyback, seller-specific provision, or direct public UI launch in this directory.
- `close_empty_vault`, `set_config`, `set_paused`, `resume`, and `withdraw_treasury` are admin-only. Only empty vault ATAs can close. Pause blocks sales and resale. Resume requires the exact current paused config version. Repeating `set_paused(true)` advances the version and revokes older resume approvals. The program refuses `set_paused(false)`.

### Evidence approval v3

The backend attestor signs the 32-byte SHA-256 digest of the canonical 216-byte envelope with Ed25519. The Solana transaction must put a self-contained native Ed25519 verify instruction immediately before Last Bid’s direct top-level `sell`. The client must use that exact structure (one signature, key at 16, signature at 48, message at 112, and all instruction indices `u16::MAX`). The wallet builder can use `Ed25519Program.createInstructionWithPublicKey` in web3.js for the detached signature. The program delegates this native-instruction check to [lastbid-attest](../crates/lastbid-attest/README.md) and keeps the sale envelope, expiry and replay policy here.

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

Show the token amount, the exact source ATA or account, the exact mint, posted price, maximum service fee, which rent belongs to the user, and the estimated Solana transaction fee. For a new vault, the service fee is the vault creation’s actual treasury debit, not an assumed rent constant. For an existing vault it is the flat configured fee. The web review refuses a sale whose projected seller payout after its share of the network fee is negative. The network fee applies to the submitted transaction even if settlement fails. Never ask a user to bypass or ignore a wallet warning.

Do not deploy the local test address. Before any authorized deployment, reserve a real private deployment key outside the repo, synchronize the public program ID, regenerate and verify the build, obtain wallet/reproducibility/security reviews, and disclose upgrade authority, deployment fees, treasury and signer risks. The ELF byte count is not by itself a real deployment quote. The default source identity is local-only. Mainnet remains uncommissioned. The separately commissioned Devnet identity is recorded in the [project README](../README.md).

## Web transaction bridge

The web API prepares unsigned wallet packets. `/api/sell-tx` reviews the included source accounts against the named cluster, approved market scope and treasury. It requests a network fee estimate with a deliberately invalid oracle signature, retains each exact evidence snapshot, then simulates the final packet with the actual approval. The wallet approves one legacy sale or an atomic two-sale v0 packet. Recheck the original signature after an unresolved confirmation. Request a fresh review for any remaining sources once the packet finalizes.

`/api/receipt` requires a finalized transaction and authenticates the CPI receipt against the reviewed on-chain instruction. `/api/vault` reads the finalized sales count and inventory and prepares unsigned resale with the exact price and amount. `/api/actions/sell` exposes one reviewed source account per Solana Action. Its default cluster is mainnet, which stays disabled without an explicit enable flag, independently configured program and oracle, verified real-market gate, and durable evidence. Devnet is explicitly selected and only accepts configured fixtures. For a configured devnet host the default RPC is Solana’s public devnet endpoint; optional `LAST_BID_DEVNET_RPC_URL` must be HTTPS with the verified full devnet genesis hash. No cluster should reuse either the same program ID or evidence key.

### Devnet setup operations

The operator supports approved Devnet initialization, treasury funding and dedicated fixture creation. Each executed `initialize`, `fund-treasury`, `create-mint` or `mint-fixture` requires `--authority PUBLIC_OPERATOR_ADDRESS`, `--operation-id APPROVED_ID` and an existing `--journal-dir DIRECTORY` outside this checkout, in addition to its command-specific arguments, protected `--operator-file`, `--execute DEVNET` and local authorization variable. The ID accepts 1–64 lowercase letters, digits, hyphens or underscores and starts with a letter or digit. Review the ID with the intended operation and preserve the directory across runs. Use one operator for the commissioning sequence; different IDs or directories do not share a spending lock.

Each Devnet operator write, including `lookup-table`, makes one RPC submission. The RPC node may forward the identical signed packet until finalization or blockhash expiry. If that submission receives HTTP 429 or loses its response, use the journal to check the original transaction.

Within one process the operator reuses one HTTP connection per cluster and spaces requests by at least 650 ms. Read requests that receive HTTP 429 have up to three attempts with increasing delays. The operator honors `Retry-After` and reports a cooldown that exceeds its eight-second wait limit. When checking a journaled transaction or table, it also allows up to three finalized reads for a record to appear or for the RPC node to reach the required slot. HTTP requests have a 20-second deadline. Confirmation waits up to two minutes before directing the operator to journal reconciliation.

For the four setup commands, the operator reserves an exclusive journal before signing and flushes the public transaction identity before submission. It includes the newly created mint address when applicable. Repeating the operation reconciles the recorded transaction without opening the signer or sending again. After an uncertain response, use this read-only command:

```sh
node scripts/operator.mjs operation-status --journal-dir "$JOURNAL_DIR" --operation-id "$OPERATION_ID"
```

`FINALIZED_DEVNET` requires the exact finalized message reconstructed from the recorded operation, verified signatures and successful metadata. A failed or unresolved outcome never triggers a resend. Keep failed, incomplete and unresolved journals intact and reconcile them before approving any replacement operation. Do not recover by deleting a journal, changing directories or choosing another ID. The journal stores public transaction data, not private keys. Funding results label the cap and prior balance under `localChecks`; these local observations are separate from the chain-verified transfer amount. Funding limits remain prechecks and do not enforce a combined cap across different approved operations. See the [release runbook](../docs/launch-checklist.md) for the full commissioning sequence.

### Devnet lookup table

After deploying the separate Devnet program, run this from `onchain/` with the payer's public key and an existing, durable journal directory outside the checkout. The dry run reads finalized Devnet state and quotes rent plus the transaction fee without opening a keypair or sending a transaction.

```sh
node scripts/operator.mjs lookup-table --program "$PROGRAM" --authority "$AUTHORITY" --journal-dir "$JOURNAL_DIR"
```

Review the ten ordered `addresses`, `recentSlot`, `table` and `totalLamports`. Creation, extension and permanent freezing are one atomic transaction. Freezing gives up the authority to change or close the table, so its rent remains locked. The cost check compares a fresh RPC quote to the approved amount before signing. It is not an on-chain spending limit.

Only after explicit approval, use the same arguments with `--recent-slot SLOT --table TABLE --max-fund-lamports TOTAL --operator-file FILE --execute DEVNET` and the existing `LAST_BID_CONFIRM_DEVNET_WRITE=OWNER_APPROVED_DEVNET_ONLY` authorization. The keypair must match the reviewed authority. If the slot expires before signing, obtain a new quote and approval.

Keep the same journal directory across runs. Before submission the operator exclusively records the public signature, blockhash, expiry height and table identity. If the response is lost, repeat the read-only command. It verifies the finalized account without another send. If still unresolved, reconcile the recorded signature and expiry with Devnet before any new approval. Keep the original journal intact. A mutable, inactive, wrong-owner, unexpected, or reordered table fails verification. If the extension slot has just finalized, wait for the next finalized slot and recheck. Set `LAST_BID_DEVNET_ALT_ADDRESS` only from a `VERIFIED_FROZEN_DEVNET` result.

### Vault resale policy
Set `resale_price` to zero in `initialize` or `set_config` to keep sales open while disabling all vault purchases on chain. The Devnet operator accepts an explicit `--resale-price 0`. The posted sale price must remain positive. A disabled vault refuses both zero-price and previously quoted purchases, even after the hold expires. Setting a positive resale price reopens eligible inventory without restarting the hold. Every `set_config` call invalidates outstanding sale approvals. A global pause blocks both sales and resale.

The on-chain resale instruction waits 30 days after the most recent successful sale **into that mint's vault**. A permanent 24-byte vault-activity PDA preserves the last sale time and exact lifetime sale count even when the empty token ATA is closed. Treasury provides its one-time rent top-up; the seller price, ATA-rent reimbursement, flat fee and account refund are unchanged. The app/API refuses a buyer wallet found in that mint's finalized SaleEvents and never offers a purchase unless the number of unique verified events equals the finalized PDA count. Use an archival Solana RPC for resale; a bounded scan refuses an offer if it cannot prove completeness. The permanent seller block is an app/API policy, not an on-chain identity or tax determination; a direct invocation after the hold is outside that policy.
