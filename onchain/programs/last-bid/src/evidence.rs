use anchor_lang::prelude::*;
use lastbid_attest::AttestationError;

use crate::SaleError;

pub const MAX_TTL_SECS: i64 = 600;
const PREFIX: &[u8; 16] = b"LAST_BID_SALE_V3";

pub fn encode(program: &Pubkey, seller: &Pubkey, source: &Pubkey, mint: &Pubkey, amount: u64,
    hash: [u8; 32], expiry: i64, price: u64, max_fee: u64, config_version: u64) -> [u8; 216] {
    let mut result = [0; 216];
    result[..16].copy_from_slice(PREFIX);
    result[16..48].copy_from_slice(program.as_ref());
    result[48..80].copy_from_slice(seller.as_ref());
    result[80..112].copy_from_slice(source.as_ref());
    result[112..144].copy_from_slice(mint.as_ref());
    result[144..152].copy_from_slice(&amount.to_le_bytes());
    result[152..184].copy_from_slice(&hash);
    result[184..192].copy_from_slice(&expiry.to_le_bytes());
    result[192..200].copy_from_slice(&price.to_le_bytes());
    result[200..208].copy_from_slice(&max_fee.to_le_bytes());
    result[208..216].copy_from_slice(&config_version.to_le_bytes());
    result
}

pub fn validate_expiry(now: i64, expiry: i64) -> Result<()> {
    require!(expiry >= now, SaleError::EvidenceExpired);
    let latest = now.checked_add(MAX_TTL_SECS).ok_or(SaleError::Arithmetic)?;
    require!(expiry <= latest, SaleError::EvidenceTtl);
    Ok(())
}

pub fn verify_preceding(sysvar: &AccountInfo, program: &Pubkey, signer: &Pubkey, message: &[u8]) -> Result<()> {
    lastbid_attest::verify_preceding(sysvar, program, signer, message).map_err(|error| match error {
        AttestationError::InstructionsSysvar(error) => error.into(),
        AttestationError::NotTopLevel => error!(SaleError::TopLevelOnly),
        AttestationError::MissingPrecompile => error!(SaleError::MissingEvidence),
        AttestationError::InvalidLayout => error!(SaleError::EvidenceLayout),
        AttestationError::WrongSigner => error!(SaleError::EvidenceSigner),
        AttestationError::WrongMessage => error!(SaleError::EvidenceMessage),
        AttestationError::ArithmeticOverflow => error!(SaleError::Arithmetic),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::solana_program::sysvar::instructions::{
        construct_instructions_data, BorrowedInstruction, ID,
    };

    #[test] fn matching_program_id_does_not_replace_top_level_stack_check() {
        let program = Pubkey::new_unique();
        let mut data = construct_instructions_data(&[BorrowedInstruction {
            program_id: &program, accounts: vec![], data: &[],
        }]);
        let owner = Pubkey::new_unique();
        let mut lamports = 0;
        let sysvar = AccountInfo::new(&ID, false, false, &mut lamports, &mut data, &owner, false, 0);
        let error = verify_preceding(&sysvar, &program, &Pubkey::new_unique(), &[]).unwrap_err();
        assert!(matches!(error, anchor_lang::error::Error::AnchorError(error)
            if error.error_name == "TopLevelOnly"));
    }

    #[test] fn exact_wire_format() {
        let program = Pubkey::new_unique();
        let seller = Pubkey::new_unique();
        let source = Pubkey::new_unique();
        let mint = Pubkey::new_unique();
        let msg = encode(&program, &seller, &source, &mint,
                         0x0102, [9; 32], 0x0304, 0x0506, 0x0708, 0x090A);
        assert_eq!(&msg[..16], b"LAST_BID_SALE_V3");
        assert_eq!(&msg[16..48], program.as_ref());
        assert_eq!(&msg[48..80], seller.as_ref());
        assert_eq!(&msg[80..112], source.as_ref());
        assert_eq!(&msg[112..144], mint.as_ref());
        assert_eq!(&msg[144..152], &0x0102u64.to_le_bytes());
        assert_eq!(&msg[152..184], &[9; 32]);
        assert_eq!(&msg[184..192], &0x0304i64.to_le_bytes());
        assert_eq!(&msg[192..200], &0x0506u64.to_le_bytes());
        assert_eq!(&msg[200..208], &0x0708u64.to_le_bytes());
        assert_eq!(&msg[208..216], &0x090Au64.to_le_bytes());
    }
    #[test] fn ttl_is_bounded_even_at_integer_edges() {
        assert!(validate_expiry(100, 99).is_err());
        assert!(validate_expiry(100, 100).is_ok());
        assert!(validate_expiry(100, 700).is_ok());
        assert!(validate_expiry(100, 701).is_err());
        assert!(validate_expiry(i64::MAX, i64::MAX).is_err());
    }
}
