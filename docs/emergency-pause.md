# Emergency program pause

Use the program pause when new sales and resales must stop at settlement. Disabling server issuance stops new offers. The on-chain pause also stops outstanding packets from settling, and the config version change invalidates their sale approvals. An admin can still withdraw treasury funds while the program is paused. The pause applies to the selected cluster and program. [Program implementation](../onchain/programs/last-bid/src/lib.rs)

## Prepare the review

Run the operator tool from the repository root with the dependencies installed by `npm run setup`. Load the selected cluster’s approved `LAST_BID_MAINNET_PROGRAM_ID` or `LAST_BID_DEVNET_PROGRAM_ID` and its matching `LAST_BID_*_RPC_URL` in the operator shell. Use a trusted HTTPS Solana RPC. The tool takes the public admin wallet address and verifies it against the finalized Config PDA. It uses no wallet file or custody credentials.

```sh
node scripts/prepare-program-pause.ts --prepare mainnet-beta PROGRAM_ID ADMIN_PUBLIC_KEY
```

Use `devnet` for the separately configured Devnet deployment. The tool checks the full cluster genesis, program owner, Config layout and authority. An `already-paused` result records the finalized observation and carries no transaction.

For `prepared`, retain the result with the incident record. Review `cluster`, `program`, `config`, `admin`, `feeLamports`, `lastValidBlockHeight` and `messageSha256`. The result includes the exact unsigned Solana transaction and serialized message. It contains one instruction, `set_paused(true)`. The program admin is the sole signer and fee payer. The tool simulates the unsigned message and checks that the only changes to Config data are the pause flag and one config version increment. If the config changes between the read and simulation, prepare again from a fresh finalized snapshot.

Obtain explicit owner approval for the specific pause and fee before signing or sending. The approved operator signs in the established custody wallet and checks that the wallet preserves the exact reviewed message bytes. The blockhash has a finite lifetime. Prepare a fresh review if the draft expires before any submission. If a submission could already have reached the network, retain the transaction signature and reconcile it before any replacement.

## Verify the finalized pause

```sh
node scripts/prepare-program-pause.ts --verify mainnet-beta PROGRAM_ID ADMIN_PUBLIC_KEY SIGNATURE MESSAGE_SHA256 PRIOR_CONFIG_VERSION
```

Pass the original review’s `messageSha256` and `priorConfigVersion` with the public transaction signature. The command authenticates the sole admin signature over the exact legacy message, checks that the transaction succeeded at finalized commitment, and reads the Config at or after the transaction slot.

- `finalized-paused` confirms the reviewed transaction and paused state at the observed finalized slot. The result includes the actual network fee, transaction slot, observed slot and observed config version. An observed version above `expectedConfigVersion` means additional config changes occurred since the original snapshot.
- `awaiting-finality` exits with status 2. The RPC has yet to return a finalized transaction. Recheck the same signature via this read-only command.
- Exit status 1 reports an invalid, failed, conflicting or unavailable result. Reconcile the original signature and current Config before deciding what action the incident requires.

The operator tool performs RPC reads and unsigned simulation. The [local validator rehearsal](local-stack.md) exercises the same preparation and verification functions against a disposable ledger. It records pause, refusal and resume separately from custody-wallet work. Run the documented CLI with the owner-approved Devnet RPC and actual custody workflow before relying on it for Mainnet incidents.

## Resume after incident review

Keep sale issuance disabled while the reviewer reconciles the finalized pause, treasury exposure, evidence archive and unresolved submissions. Use the approved update that implements version-checked resume. Older binaries may still accept `set_paused(false)`.

```sh
node scripts/prepare-program-pause.ts --prepare-resume mainnet-beta PROGRAM_ID ADMIN_PUBLIC_KEY EXPECTED_PAUSED_CONFIG_VERSION
node scripts/prepare-program-pause.ts --verify-resume mainnet-beta PROGRAM_ID ADMIN_PUBLIC_KEY SIGNATURE MESSAGE_SHA256 PRIOR_CONFIG_VERSION
```

Use the observed paused config version from the latest verified record. Preparation simulates exactly one unsigned `resume(expected_config_version)` instruction. Once specifically approved, the custody wallet signs the reviewed bytes. On chain, a resume can succeed only while that same paused version is current. The verification command checks the exact signed message and the finalized unpaused state at the next config version. Compare its reported fee to the prepared quote. A subsequent config change requires a fresh review before enabling issuance.

If conditions change while a resume may still be pending, review a renewed pause with `--prepare-repause mainnet-beta PROGRAM_ID ADMIN_PUBLIC_KEY EXPECTED_PAUSED_CONFIG_VERSION` and verify the submitted transaction with `--verify`. A finalized renewed pause advances the config version, invalidating older resume packets. Until it finalizes, reconcile the original signature and current pause state. Do not retry an uncertain submission or reuse an earlier approval for a different version.
