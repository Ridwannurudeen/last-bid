#![doc = include_str!("../README.md")]

use core::fmt;
use solana_program::{
    account_info::AccountInfo,
    ed25519_program,
    instruction::{get_stack_height, Instruction, TRANSACTION_LEVEL_STACK_HEIGHT},
    program_error::ProgramError,
    pubkey::Pubkey,
    sysvar::instructions::{load_current_index_checked, load_instruction_at_checked},
};

const KEY_OFFSET: usize = 16;
const SIGNATURE_OFFSET: usize = KEY_OFFSET + 32;
const MESSAGE_OFFSET: usize = SIGNATURE_OFFSET + 64;

/// A refusal to use the previous instruction as an attestation.
#[derive(Debug, PartialEq, Eq)]
pub enum AttestationError {
    /// The Solana SDK could not read the checked Instructions sysvar.
    InstructionsSysvar(ProgramError),
    /// The caller is nested or the current instruction names another program.
    NotTopLevel,
    /// The immediately preceding instruction is absent or not native Ed25519.
    MissingPrecompile,
    /// The native instruction does not have the canonical single-signature layout.
    InvalidLayout,
    /// The public key differs from the application's expected attester.
    WrongSigner,
    /// The signed bytes differ from the application's expected message.
    WrongMessage,
    /// The expected instruction length could not be represented.
    ArithmeticOverflow,
}

impl fmt::Display for AttestationError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InstructionsSysvar(error) => write!(formatter, "Instructions sysvar: {error}"),
            Self::NotTopLevel => formatter.write_str("Expected a direct top-level program call"),
            Self::MissingPrecompile => formatter.write_str("Missing preceding Ed25519 instruction"),
            Self::InvalidLayout => formatter.write_str("Invalid canonical Ed25519 layout"),
            Self::WrongSigner => formatter.write_str("Unexpected Ed25519 signer"),
            Self::WrongMessage => formatter.write_str("Unexpected Ed25519 message"),
            Self::ArithmeticOverflow => formatter.write_str("Ed25519 instruction length overflow"),
        }
    }
}

impl core::error::Error for AttestationError {}

/// Bind the previous native Ed25519 verification to an expected signer and message.
///
/// Call inside a Solana instruction handler with the runtime Instructions sysvar
/// and the executing program ID. The native runtime verifies the signature.
pub fn verify_preceding(
    sysvar: &AccountInfo<'_>,
    program: &Pubkey,
    signer: &Pubkey,
    message: &[u8],
) -> Result<(), AttestationError> {
    let index = usize::from(
        load_current_index_checked(sysvar).map_err(AttestationError::InstructionsSysvar)?,
    );
    let current =
        load_instruction_at_checked(index, sysvar).map_err(AttestationError::InstructionsSysvar)?;
    if get_stack_height() != TRANSACTION_LEVEL_STACK_HEIGHT || current.program_id != *program {
        return Err(AttestationError::NotTopLevel);
    }
    let previous = index
        .checked_sub(1)
        .ok_or(AttestationError::MissingPrecompile)?;
    let instruction = load_instruction_at_checked(previous, sysvar)
        .map_err(AttestationError::InstructionsSysvar)?;
    validate_layout(&instruction, signer, message)
}

fn validate_layout(
    instruction: &Instruction,
    signer: &Pubkey,
    message: &[u8],
) -> Result<(), AttestationError> {
    if instruction.program_id != ed25519_program::ID {
        return Err(AttestationError::MissingPrecompile);
    }
    let bytes = &instruction.data;
    let length = MESSAGE_OFFSET
        .checked_add(message.len())
        .ok_or(AttestationError::ArithmeticOverflow)?;
    if !instruction.accounts.is_empty() || bytes.len() != length || bytes[0] != 1 || bytes[1] != 0 {
        return Err(AttestationError::InvalidLayout);
    }
    let field = |index| u16::from_le_bytes([bytes[index], bytes[index + 1]]);
    if usize::from(field(2)) != SIGNATURE_OFFSET
        || field(4) != u16::MAX
        || usize::from(field(6)) != KEY_OFFSET
        || field(8) != u16::MAX
        || usize::from(field(10)) != MESSAGE_OFFSET
        || usize::from(field(12)) != message.len()
        || field(14) != u16::MAX
    {
        return Err(AttestationError::InvalidLayout);
    }
    if &bytes[KEY_OFFSET..SIGNATURE_OFFSET] != signer.as_ref() {
        return Err(AttestationError::WrongSigner);
    }
    if &bytes[MESSAGE_OFFSET..] != message {
        return Err(AttestationError::WrongMessage);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use solana_program::instruction::AccountMeta;

    fn sample() -> (Instruction, Pubkey, [u8; 32]) {
        let signer = Pubkey::new_unique();
        let message = [9; 32];
        let mut data = vec![1u8, 0];
        for field in [48u16, u16::MAX, 16, u16::MAX, 112, 32, u16::MAX] {
            data.extend(field.to_le_bytes());
        }
        data.extend(signer.to_bytes());
        data.extend([0; 64]);
        data.extend(message);
        (
            Instruction {
                program_id: ed25519_program::ID,
                accounts: vec![],
                data,
            },
            signer,
            message,
        )
    }

    #[test]
    fn canonical_layout_binds_signer_message_and_native_program() {
        let (mut instruction, signer, mut message) = sample();
        assert_eq!(validate_layout(&instruction, &signer, &message), Ok(()));
        assert_eq!(
            validate_layout(&instruction, &Pubkey::new_unique(), &message),
            Err(AttestationError::WrongSigner)
        );
        for index in 0..message.len() {
            message[index] ^= 0x08;
            assert_eq!(
                validate_layout(&instruction, &signer, &message),
                Err(AttestationError::WrongMessage)
            );
            message[index] ^= 0x08;
        }
        instruction.program_id = Pubkey::new_unique();
        assert_eq!(
            validate_layout(&instruction, &signer, &message),
            Err(AttestationError::MissingPrecompile)
        );
    }

    #[test]
    fn canonical_layout_rejects_modified_headers_lengths_or_accounts() {
        let (mut instruction, signer, message) = sample();
        for index in [0, 1, 2, 4, 6, 8, 10, 12, 14] {
            let mut mutated = instruction.clone();
            mutated.data[index] ^= 1;
            assert_eq!(
                validate_layout(&mutated, &signer, &message),
                Err(AttestationError::InvalidLayout)
            );
        }
        for length in [0, 1, 15, 16, 100, 143, 145] {
            let mut mutated = instruction.clone();
            mutated.data.resize(length, 0);
            assert_eq!(
                validate_layout(&mutated, &signer, &message),
                Err(AttestationError::InvalidLayout)
            );
        }
        instruction
            .accounts
            .push(AccountMeta::new_readonly(signer, false));
        assert_eq!(
            validate_layout(&instruction, &signer, &message),
            Err(AttestationError::InvalidLayout)
        );
    }

    #[test]
    fn verifier_preserves_checked_sysvar_error() {
        let key = Pubkey::new_unique();
        let mut data = [];
        let mut lamports = 0;
        let account =
            AccountInfo::new(&key, false, false, &mut lamports, &mut data, &key, false, 0);
        assert_eq!(
            verify_preceding(&account, &key, &key, &[]),
            Err(AttestationError::InstructionsSysvar(
                ProgramError::UnsupportedSysvar
            ))
        );
    }
}
