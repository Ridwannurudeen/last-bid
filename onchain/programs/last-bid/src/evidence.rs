use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    ed25519_program,
    instruction::Instruction,
    sysvar::instructions::{load_current_index_checked, load_instruction_at_checked},
};

use crate::SaleError;

pub const MAX_TTL_SECS: i64 = 600;
const PREFIX: &[u8; 16] = b"LAST_BID_SALE_V3";
const HEADER_SIZE: usize = 16;
const KEY_OFFSET: usize = HEADER_SIZE;
const SIG_OFFSET: usize = KEY_OFFSET + 32;
const MSG_OFFSET: usize = SIG_OFFSET + 64;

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
    let index = usize::from(load_current_index_checked(sysvar)?);
    let current = load_instruction_at_checked(index, sysvar)?;
    // Direct top-level invoke only. A successful sibling precompile can't authorize a nested call.
    require_keys_eq!(current.program_id, *program, SaleError::TopLevelOnly);
    let previous = index.checked_sub(1).ok_or(SaleError::MissingEvidence)?;
    let ix = load_instruction_at_checked(previous, sysvar)?;
    validate_layout(&ix, signer, message)
}

fn validate_layout(ix: &Instruction, expected: &Pubkey, message: &[u8]) -> Result<()> {
    require_keys_eq!(ix.program_id, ed25519_program::ID, SaleError::MissingEvidence);
    require!(ix.accounts.is_empty(), SaleError::EvidenceLayout);
    let bytes = &ix.data;
    let length = MSG_OFFSET.checked_add(message.len()).ok_or(SaleError::Arithmetic)?;
    require!(bytes.len() == length && bytes[0] == 1 && bytes[1] == 0, SaleError::EvidenceLayout);
    let field = |idx| u16::from_le_bytes([bytes[idx], bytes[idx + 1]]);
    // Require canonical @solana/web3.js native layout; all offsets are local to this one
    // natively verified instruction. This excludes cross-instruction offsets and overlap.
    require!(
        usize::from(field(2)) == SIG_OFFSET && field(4) == u16::MAX &&
        usize::from(field(6)) == KEY_OFFSET && field(8) == u16::MAX &&
        usize::from(field(10)) == MSG_OFFSET && usize::from(field(12)) == message.len() &&
        field(14) == u16::MAX,
        SaleError::EvidenceLayout
    );
    require!(bytes[KEY_OFFSET..SIG_OFFSET] == expected.to_bytes(), SaleError::EvidenceSigner);
    require!(bytes[MSG_OFFSET..] == *message, SaleError::EvidenceMessage);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> (Instruction, Pubkey, [u8; 216]) {
        let signer = Pubkey::new_unique();
        let msg = encode(&Pubkey::new_unique(), &Pubkey::new_unique(), &Pubkey::new_unique(), &Pubkey::new_unique(),
                         0x0102, [9; 32], 0x0304, 0x0506, 0x0708, 0x090A);
        let mut data = vec![1u8, 0];
        for field in [48u16, u16::MAX, 16, u16::MAX, 112, 216, u16::MAX] {
            data.extend(field.to_le_bytes());
        }
        data.extend(signer.to_bytes());
        data.extend([0; 64]);
        data.extend(msg);
        (Instruction { program_id: ed25519_program::ID, accounts: vec![], data }, signer, msg)
    }
    #[test] fn exact_wire_format() {
        let (ix, signer, msg) = sample();
        assert_eq!(&msg[..16], b"LAST_BID_SALE_V3");
        assert_eq!(&msg[144..152], &0x0102u64.to_le_bytes());
        assert_eq!(&msg[152..184], &[9; 32]);
        assert_eq!(&msg[184..192], &0x0304i64.to_le_bytes());
        assert_eq!(&msg[192..200], &0x0506u64.to_le_bytes());
        assert_eq!(&msg[200..208], &0x0708u64.to_le_bytes());
        assert_eq!(&msg[208..216], &0x090Au64.to_le_bytes());
        assert!(validate_layout(&ix, &signer, &msg).is_ok());
    }
    #[test] fn wrong_signer_body_and_precompile_fail() {
        let (mut ix, signer, mut msg) = sample();
        assert!(validate_layout(&ix, &Pubkey::new_unique(), &msg).is_err());
        for i in [0, 16, 48, 80, 112, 144, 152, 184, 192, 200, 208] {
            msg[i] ^= 0x08;
            assert!(validate_layout(&ix, &signer, &msg).is_err(), "offset {i}");
            msg[i] ^= 0x08;
        }
        ix.program_id = Pubkey::new_unique();
        assert!(validate_layout(&ix, &signer, &msg).is_err());
    }
    #[test] fn reject_external_offsets_overlap_multiple_and_short_data() {
        let (ix, signer, msg) = sample();
        for field in (2..16).step_by(2) {
            let mut mutated = ix.clone();
            mutated.data[field] = 0;
            assert!(validate_layout(&mutated, &signer, &msg).is_err(), "field {field}");
        }
        for length in [0, 1, 15, 16, 100, 327] {
            let mut mutated = ix.clone();
            mutated.data.truncate(length);
            assert!(validate_layout(&mutated, &signer, &msg).is_err(), "length {length}");
        }
        let mut mutated = ix;
        mutated.data[0] = 2;
        assert!(validate_layout(&mutated, &signer, &msg).is_err());
    }
    #[test] fn ttl_is_bounded_even_at_integer_edges() {
        assert!(validate_expiry(100, 99).is_err());
        assert!(validate_expiry(100, 100).is_ok());
        assert!(validate_expiry(100, 700).is_ok());
        assert!(validate_expiry(100, 701).is_err());
        assert!(validate_expiry(i64::MAX, i64::MAX).is_err());
    }
}
