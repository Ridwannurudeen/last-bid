# lastbid-attest

Verify that an expected signer approved an exact message in the native Ed25519 instruction immediately before a Solana program instruction. The library uses the Solana 2.3 SDK without requiring Anchor.

## Use on chain

In your instruction handler, pass the runtime Instructions sysvar, the executing program ID, a signer from trusted program configuration and a message constructed from the action's actual inputs. This example verifies an application-specific 32-byte digest.

```rust
use lastbid_attest::{verify_preceding, AttestationError};
use solana_program::{account_info::AccountInfo, pubkey::Pubkey};

fn verify_approval(
    instructions: &AccountInfo<'_>,
    executing_program: &Pubkey,
    configured_attester: &Pubkey,
    expected_action_digest: &[u8; 32],
) -> Result<(), AttestationError> {
    verify_preceding(
        instructions,
        executing_program,
        configured_attester,
        expected_action_digest,
    )
}
```

Place the native Ed25519 verification immediately before the direct program call. The native runtime verifies the signature. This library checks its instructions sysvar to bind that verification to the signer, message and instruction position your program expects.

## Threat model

- The runtime stack height must be `TRANSACTION_LEVEL_STACK_HEIGHT`. The current top-level instruction must also target the executing program. A nested call cannot borrow a top-level sibling's attestation.
- The preceding instruction must be the native Ed25519 precompile. An absent, displaced or different program's instruction cannot authorize the call.
- The precompile must have no account metas, a 16-byte header with exactly one signature and zero padding, the signer key at byte 16, the signature at byte 48, and the message at byte 112. Its data must end immediately after the message.
- All three instruction indexes must be `u16::MAX`, which refers to the native precompile's own instruction data. Exact offsets and length reject cross-instruction references, overlapping fields, truncation and trailing bytes.
- The key and message must match the expected bytes. A malformed or forged native signature is rejected by the Solana runtime.

Authorization policy belongs to the caller. Bind the action and context to a canonical message, enforce the approval's expiry and replay policy, and obtain the expected signer from trusted state. Last Bid keeps its sale envelope, expiry and replay checks in the program.

The host tests exercise the checked sysvar boundary and reject incorrect offsets, malformed layouts and mismatched signers or messages. Last Bid also exercises absent, displaced and forged attestations and expired approvals against its compiled program in LiteSVM.
