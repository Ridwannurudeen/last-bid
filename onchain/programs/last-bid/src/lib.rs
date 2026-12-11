use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    hash::hash, program_option::COption, sysvar::instructions::ID as INSTRUCTIONS_ID,
};
use anchor_lang::system_program::{self, Allocate, Assign, Transfer};
use anchor_spl::{associated_token::{self, AssociatedToken, Create}, token_2022::spl_token_2022,
    token_interface::{self, CloseAccount, Mint, TokenAccount, TokenInterface, TransferChecked}};
use spl_token_2022::{extension::{BaseStateWithExtensions, ExtensionType, StateWithExtensions}, state};

mod evidence;

// Approvals are consumed for their entire signed lifetime. Full capacity refuses
// new approvals rather than evicting an entry that still authorizes a sale.
pub const REPLAY_SLOTS: usize = 64;
pub const RESALE_HOLD_SECONDS: i64 = 30 * 24 * 60 * 60;

declare_id!("Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt");

#[program]
pub mod last_bid {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, price: u64, fee: u64, resale_price: u64, evidence_signer: Pubkey) -> Result<()> {
        valid_terms(price, evidence_signer)?;
        let cfg = &mut ctx.accounts.config;
        cfg.admin = ctx.accounts.admin.key();
        cfg.evidence_signer = evidence_signer;
        cfg.price_lamports = price;
        cfg.fee_lamports = fee;
        cfg.resale_price_lamports = resale_price;
        cfg.paused = false;
        cfg.sales_count = 0;
        cfg.finalized_sales = 0;
        cfg.config_version = 0;
        cfg.initialization_slot = Clock::get()?.slot;
        Ok(())
    }

    pub fn sell(ctx: Context<Sell>, amount: u64, evidence_hash: [u8; 32], expiry: i64,
                price: u64, max_fee: u64, config_version: u64) -> Result<()> {
        let cfg = &ctx.accounts.config;
        require!(!cfg.paused, SaleError::Paused);
        require!(config_version == cfg.config_version, SaleError::ConfigVersionChanged);
        require!(price == cfg.price_lamports, SaleError::TermsChanged);
        require!(evidence_hash != [0; 32], SaleError::EmptyEvidence);

        let clock = Clock::get()?;
        // Never make an evicted envelope valid again even if a future runtime
        // supplies a regressing chain timestamp.
        let replay_now = clock.unix_timestamp.max(cfg.replay_clock_floor);
        evidence::validate_expiry(replay_now, expiry)?;
        let a = &ctx.accounts;
        require!(amount != 0 && a.source.amount == amount, SaleError::FullBalance);
        require!(!a.source.is_frozen(), SaleError::Frozen);
        require!(a.source.is_native.is_none(), SaleError::UnsupportedToken);
        require!(a.source.delegate.is_none(), SaleError::SourceAuthority);
        match a.source.close_authority {
            COption::None => (),
            COption::Some(k) if k == a.seller.key() => (),
            COption::Some(_) => return err!(SaleError::SourceAuthority),
        }
        check_mint(&a.mint.to_account_info(), &a.token_program.key())?;
        check_token_account(&a.source.to_account_info(), &a.token_program.key())?;
        let mint = a.mint.key();
        let seller = a.seller.key();
        let source = a.source.key();
        let message = evidence::encode(ctx.program_id, &seller, &source, &mint, amount, evidence_hash,
                                     expiry, price, max_fee, config_version);
        // Use the canonical envelope's full SHA-256 digest in the Ed25519
        // precompile. Every original field remains authenticated; the digest
        // leaves room for two independent sales in one Solana packet.
        let digest = hash(&message).to_bytes();
        evidence::verify_preceding(&a.instructions.to_account_info(), ctx.program_id,
                                   &cfg.evidence_signer, &digest)?;
        let mut consumed = [0; 16];
        consumed.copy_from_slice(&digest[..16]);
        let replay_slot = replay_slot(&cfg.replay_digests, &cfg.replay_expiries, &consumed, replay_now)?;

        let treasury_bump = [ctx.bumps.treasury];
        let treasury_seeds: &[&[u8]] = &[b"treasury", &treasury_bump];
        let treasury_signer = &[treasury_seeds];
        let old_treasury = a.treasury.get_lamports();
        let already_created = a.vault.owner == &a.token_program.key();
        // Idempotent creation also validates an existing ATA. Its exact tx debit is the
        // reimbursement, including when a system-owned ATA address was prefunded.
        associated_token::create_idempotent(CpiContext::new_with_signer(
            a.associated_token_program.to_account_info(), Create {
                payer: a.treasury.to_account_info(),
                associated_token: a.vault.to_account_info(),
                authority: a.vault_authority.to_account_info(),
                mint: a.mint.to_account_info(),
                system_program: a.system_program.to_account_info(),
                token_program: a.token_program.to_account_info(),
            }, treasury_signer,
        ))?;
        let vault_rent = old_treasury.checked_sub(a.treasury.get_lamports()).ok_or(SaleError::Arithmetic)?;
        let fee = if already_created { cfg.fee_lamports } else { vault_rent };
        // Activity rent stays with a permanent mint PDA and is paid by treasury,
        // never added to seller fees or the SaleEvent vault ATA rent.
        record_vault_sale(&a.activity, &a.system_program, &a.treasury, treasury_signer,
                          &mint, ctx.bumps.activity, ctx.program_id, replay_now)?;
        let refund = a.source.get_lamports();
        let net = sale_net(refund, price, fee, max_fee)?;
        let sale_id = cfg.sales_count;
        let next_sale_count = sale_id.checked_add(1).ok_or(SaleError::Arithmetic)?;
        let next_finalized_sales = cfg.finalized_sales.checked_add(1).ok_or(SaleError::Arithmetic)?;

        token_interface::transfer_checked(CpiContext::new(a.token_program.to_account_info(),
            TransferChecked { from: a.source.to_account_info(), mint: a.mint.to_account_info(),
                to: a.vault.to_account_info(), authority: a.seller.to_account_info() }),
            amount, a.mint.decimals)?;
        token_interface::close_account(CpiContext::new(a.token_program.to_account_info(),
            CloseAccount { account: a.source.to_account_info(), destination: a.seller.to_account_info(),
                           authority: a.seller.to_account_info() }))?;

        // Net the two SOL transfers. The user recovers their own source balance before
        // reimbursement. System transfer and every preceding CPI roll back on failure.
        if price >= fee {
            if price != fee {
                pay(&a.system_program, a.treasury.to_account_info(), a.seller.to_account_info(),
                    treasury_signer, price - fee)?;
            }
        } else {
            pay(&a.system_program, a.seller.to_account_info(), a.treasury.to_account_info(),
                &[], fee - price)?;
        }
        ctx.accounts.config.sales_count = next_sale_count;
        ctx.accounts.config.finalized_sales = next_finalized_sales;
        ctx.accounts.config.replay_digests[replay_slot] = consumed;
        ctx.accounts.config.replay_expiries[replay_slot] = expiry;
        ctx.accounts.config.replay_clock_floor = replay_now;
        emit_cpi!(SaleEvent {
            seller, mint, source, amount, price_lamports: price, total_fee: fee,
            source_refund_lamports: refund, net_before_network_fee_lamports: net,
            vault_rent_lamports: vault_rent, evidence_hash, slot: clock.slot,
            unix_ts: clock.unix_timestamp, sale_id,
        });
        Ok(())
    }

    pub fn resale(ctx: Context<Resale>, expected_price: u64, expected_amount: u64) -> Result<()> {
        let a = &ctx.accounts;
        require!(!a.config.paused, SaleError::Paused);
        require!(a.config.resale_price_lamports != 0, SaleError::ResaleDisabled);
        require!(expected_price == a.config.resale_price_lamports, SaleError::TermsChanged);
        require!(a.vault.amount != 0, SaleError::EmptyVault);
        require!(a.vault.amount == expected_amount, SaleError::ResaleAmountChanged);
        let eligible_at = a.activity.last_sale_at.checked_add(RESALE_HOLD_SECONDS).ok_or(SaleError::Arithmetic)?;
        require!(a.activity.sales_count != 0 && Clock::get()?.unix_timestamp >= eligible_at, SaleError::VaultHoldingPeriod);
        require!(!a.buyer_token.is_frozen(), SaleError::Frozen);
        check_mint(&a.mint.to_account_info(), &a.token_program.key())?;
        check_token_account(&a.buyer_token.to_account_info(), &a.token_program.key())?;
        pay(&a.system_program, a.buyer.to_account_info(), a.treasury.to_account_info(), &[], expected_price)?;
        let bump = [ctx.bumps.vault_authority];
        let seeds: &[&[u8]] = &[b"vault", &bump];
        token_interface::transfer_checked(CpiContext::new_with_signer(a.token_program.to_account_info(),
            TransferChecked { from: a.vault.to_account_info(), mint: a.mint.to_account_info(),
                to: a.buyer_token.to_account_info(), authority: a.vault_authority.to_account_info() }, &[seeds]),
            a.vault.amount, a.mint.decimals)?;
        Ok(())
    }

    pub fn close_empty_vault(ctx: Context<CloseVault>) -> Result<()> {
        let a = &ctx.accounts;
        require!(a.vault.amount == 0, SaleError::VaultHasTokens);
        let bump = [ctx.bumps.vault_authority];
        let seeds: &[&[u8]] = &[b"vault", &bump];
        token_interface::close_account(CpiContext::new_with_signer(a.token_program.to_account_info(),
            CloseAccount { account: a.vault.to_account_info(), destination: a.treasury.to_account_info(),
                           authority: a.vault_authority.to_account_info() }, &[seeds]))
    }

    pub fn set_config(ctx: Context<Admin>, price: u64, fee: u64, resale_price: u64, evidence_signer: Pubkey) -> Result<()> {
        valid_terms(price, evidence_signer)?;
        let cfg = &mut ctx.accounts.config;
        cfg.price_lamports = price;
        cfg.fee_lamports = fee;
        cfg.resale_price_lamports = resale_price;
        cfg.evidence_signer = evidence_signer;
        // A reconfiguration (including same values) revokes all outstanding envelopes.
        cfg.config_version = cfg.config_version.checked_add(1).ok_or(SaleError::Arithmetic)?;
        Ok(())
    }

    pub fn set_paused(ctx: Context<Admin>, paused: bool) -> Result<()> {
        require!(paused, SaleError::ResumeRequiresPausedVersion);
        let cfg = &mut ctx.accounts.config;
        cfg.config_version = cfg.config_version.checked_add(1).ok_or(SaleError::Arithmetic)?;
        cfg.paused = true;
        Ok(())
    }

    pub fn resume(ctx: Context<Admin>, expected_config_version: u64) -> Result<()> {
        let cfg = &mut ctx.accounts.config;
        require!(cfg.config_version == expected_config_version, SaleError::ConfigVersionChanged);
        require!(cfg.paused, SaleError::ResumeRequiresPausedVersion);
        cfg.config_version = cfg.config_version.checked_add(1).ok_or(SaleError::Arithmetic)?;
        cfg.paused = false;
        Ok(())
    }

    pub fn withdraw_treasury(ctx: Context<Withdraw>, lamports: u64) -> Result<()> {
        let a = &ctx.accounts;
        let bump = [ctx.bumps.treasury];
        let seeds: &[&[u8]] = &[b"treasury", &bump];
        pay(&a.system_program, a.treasury.to_account_info(), a.admin.to_account_info(), &[seeds], lamports)
    }
}

#[inline(never)]
fn record_vault_sale<'info>(activity: &UncheckedAccount<'info>, system: &Program<'info, System>,
                            treasury: &SystemAccount<'info>, treasury_signer: &[&[&[u8]]],
                            mint: &Pubkey, activity_bump: u8, program: &Pubkey, now: i64) -> Result<()> {
    let ai = activity.to_account_info();
    let mut existing = if ai.owner == program {
        let data = ai.try_borrow_data()?;
        require!(data.len() == VaultActivity::SPACE, SaleError::InvalidVaultActivity);
        VaultActivity::try_deserialize(&mut data.as_ref())?
    } else {
        require!(ai.owner == &system_program::ID && ai.data_is_empty(), SaleError::InvalidVaultActivity);
        let due = Rent::get()?.minimum_balance(VaultActivity::SPACE).saturating_sub(ai.lamports());
        if due != 0 { pay(system, treasury.to_account_info(), ai.clone(), treasury_signer, due)?; }
        let bump = [activity_bump];
        let seeds: &[&[u8]] = &[b"activity", mint.as_ref(), &bump];
        let signer = &[seeds];
        system_program::allocate(CpiContext::new_with_signer(system.to_account_info(), Allocate { account_to_allocate: ai.clone() }, signer),
                                 VaultActivity::SPACE as u64)?;
        system_program::assign(CpiContext::new_with_signer(system.to_account_info(), Assign { account_to_assign: ai.clone() }, signer), program)?;
        VaultActivity { last_sale_at: now, sales_count: 0 }
    };
    existing.last_sale_at = existing.last_sale_at.max(now);
    existing.sales_count = existing.sales_count.checked_add(1).ok_or(SaleError::Arithmetic)?;
    existing.try_serialize(&mut &mut ai.try_borrow_mut_data()?[..])?;
    Ok(())
}

fn replay_slot(digests: &[[u8; 16]; REPLAY_SLOTS], expiries: &[i64; REPLAY_SLOTS],
               digest: &[u8; 16], now: i64) -> Result<usize> {
    let mut free = None;
    for i in 0..REPLAY_SLOTS {
        if (expiries[i] == 0 && digests[i] == [0; 16]) || expiries[i] < now {
            if free.is_none() { free = Some(i); }
        } else {
            require!(digests[i] != *digest, SaleError::EvidenceConsumed);
        }
    }
    free.ok_or_else(|| error!(SaleError::ReplayWindowFull))
}

fn valid_terms(price: u64, signer: Pubkey) -> Result<()> {
    // Pubkey::is_on_curve() is not implemented inside SBPF in this SDK. The native
    // Ed25519 verifier checks signed approvals; configure a tested attestor key.
    require!(price > 0 && signer != Pubkey::default(), SaleError::InvalidTerms);
    Ok(())
}

pub fn sale_net(refund: u64, price: u64, fee: u64, cap: u64) -> Result<u64> {
    require!(fee <= cap, SaleError::OverMaxFee);
    let retained = refund.checked_sub(fee).ok_or(SaleError::RefundTooSmall)?;
    retained.checked_add(price).ok_or_else(|| error!(SaleError::Arithmetic))
}

fn pay<'info>(system: &Program<'info, System>, from: AccountInfo<'info>, to: AccountInfo<'info>,
              signer: &[&[&[u8]]], lamports: u64) -> Result<()> {
    system_program::transfer(CpiContext::new_with_signer(system.to_account_info(), Transfer { from, to }, signer), lamports)
}

fn check_mint(info: &AccountInfo, program: &Pubkey) -> Result<()> {
    if *program != spl_token_2022::ID { return Ok(()); }
    let bytes = info.try_borrow_data()?;
    let mint = StateWithExtensions::<state::Mint>::unpack(&bytes)?;
    // These are descriptive mint fields only. Never invoke a pointer target or
    // use metadata to authorize a transfer; the actual mint key remains bound
    // to the sale. Unknown extensions and every other valid variant fail closed.
    let extensions = mint.get_extension_types().map_err(|_| error!(SaleError::UnsupportedToken))?;
    require!(extensions.iter().all(|ext| matches!(
        ext, ExtensionType::MetadataPointer | ExtensionType::TokenMetadata
    )), SaleError::UnsupportedToken);
    Ok(())
}

fn check_token_account(info: &AccountInfo, program: &Pubkey) -> Result<()> {
    if *program != spl_token_2022::ID { return Ok(()); }
    let bytes = info.try_borrow_data()?;
    let account = StateWithExtensions::<state::Account>::unpack(&bytes)?;
    require!(account.get_extension_types()?.iter().all(|ext| *ext == ExtensionType::ImmutableOwner),
             SaleError::UnsupportedToken);
    Ok(())
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(constraint = deployed_program.programdata_address()? == Some(program_data.key()) @ SaleError::WrongProgramData)]
    pub deployed_program: Program<'info, crate::program::LastBid>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ SaleError::WrongUpgradeAuthority)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[event_cpi]
#[derive(Accounts)]
pub struct Sell<'info> {
    #[account(mut, seeds = [b"config"], bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [b"treasury"], bump)]
    pub treasury: SystemAccount<'info>,
    /// CHECK: signing authority is the verified vault PDA, holds no data.
    #[account(seeds = [b"vault"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut, owner = system_program::ID)]
    pub seller: Signer<'info>,
    #[account(mut, token::mint = mint, token::authority = seller, token::token_program = token_program,
              constraint = source.key() != vault.key() @ SaleError::SourceAuthority)]
    pub source: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mint::token_program = token_program)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: canonical ATA, created or validated idempotently by the real ATA program.
    #[account(mut, address = associated_token::get_associated_token_address_with_program_id(&vault_authority.key(), &mint.key(), &token_program.key()))]
    pub vault: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: the runtime constructs this sysvar; address locked here and checked by helpers.
    #[account(address = INSTRUCTIONS_ID)]
    pub instructions: UncheckedAccount<'info>,
    /// CHECK: canonical vault activity PDA; owner, size and encoding are verified in the handler.
    #[account(mut, seeds = [b"activity", mint.key().as_ref()], bump)]
    pub activity: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Resale<'info> {
    #[account(seeds = [b"config"], bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [b"treasury"], bump)]
    pub treasury: SystemAccount<'info>,
    /// CHECK: signing authority is the verified vault PDA.
    #[account(seeds = [b"vault"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut, owner = system_program::ID)]
    pub buyer: Signer<'info>,
    #[account(mint::token_program = token_program)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = vault_authority, token::token_program = token_program,
              address = associated_token::get_associated_token_address_with_program_id(&vault_authority.key(), &mint.key(), &token_program.key()))]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = buyer, token::token_program = token_program)]
    pub buyer_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
    #[account(seeds = [b"activity", mint.key().as_ref()], bump)]
    pub activity: Account<'info, VaultActivity>,
}

#[derive(Accounts)]
pub struct CloseVault<'info> {
    #[account(seeds = [b"config"], bump, has_one = admin)]
    pub config: Box<Account<'info, Config>>,
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"treasury"], bump)]
    pub treasury: SystemAccount<'info>,
    /// CHECK: signing authority is the verified vault PDA.
    #[account(seeds = [b"vault"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mint::token_program = token_program)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = vault_authority, token::token_program = token_program,
              address = associated_token::get_associated_token_address_with_program_id(&vault_authority.key(), &mint.key(), &token_program.key()))]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct Admin<'info> {
    #[account(mut, seeds = [b"config"], bump, has_one = admin)]
    pub config: Box<Account<'info, Config>>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(seeds = [b"config"], bump, has_one = admin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"treasury"], bump)]
    pub treasury: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub evidence_signer: Pubkey,
    pub price_lamports: u64,
    pub fee_lamports: u64,
    pub resale_price_lamports: u64,
    pub paused: bool,
    /// Monotonic event ID allocator and successful sale count.
    pub sales_count: u64,
    /// Increments only for successful sales. Read at finalized commitment for display.
    pub finalized_sales: u64,
    /// Incremented only by administrative terms and pause changes.
    pub config_version: u64,
    /// Fixed-size, up-front-funded replay ledger. This adds no per-sale rent.
    pub replay_digests: [[u8; 16]; REPLAY_SLOTS],
    pub replay_expiries: [i64; REPLAY_SLOTS],
    /// Monotonic clock floor for expiry and replay protection.
    pub replay_clock_floor: i64,
    /// Earliest slot with a valid SaleEvent; used for fail-closed archive lookups.
    pub initialization_slot: u64,
}

#[account]
pub struct VaultActivity {
    pub last_sale_at: i64,
    pub sales_count: u64,
}
impl VaultActivity { pub const SPACE: usize = 8 + 8 + 8; }

#[event]
pub struct SaleEvent {
    pub seller: Pubkey, pub mint: Pubkey, pub source: Pubkey, pub amount: u64,
    pub price_lamports: u64, pub total_fee: u64, pub source_refund_lamports: u64,
    pub net_before_network_fee_lamports: u64, pub vault_rent_lamports: u64,
    pub evidence_hash: [u8; 32], pub slot: u64, pub unix_ts: i64, pub sale_id: u64,
}

#[error_code]
pub enum SaleError {
    #[msg("This program must be initialized by the upgrade authority")] WrongUpgradeAuthority,
    #[msg("ProgramData does not belong to this program")] WrongProgramData,
    #[msg("Program is paused")] Paused,
    #[msg("Sale terms version changed. Refresh your signed evidence")] ConfigVersionChanged,
    #[msg("The approved price no longer matches")] TermsChanged,
    #[msg("Evidence hash must not be empty")] EmptyEvidence,
    #[msg("Evidence expired")] EvidenceExpired,
    #[msg("Evidence validity exceeds ten minutes")] EvidenceTtl,
    #[msg("Arithmetic overflow")] Arithmetic,
    #[msg("Only the full, nonzero source balance is accepted")] FullBalance,
    #[msg("This account is frozen")] Frozen,
    #[msg("Token extensions or wrapped SOL are unsupported")] UnsupportedToken,
    #[msg("Delegated, aliased or separately controlled source account")] SourceAuthority,
    #[msg("The program must be invoked directly in the transaction")] TopLevelOnly,
    #[msg("The immediately preceding Ed25519 evidence instruction is missing")] MissingEvidence,
    #[msg("Unexpected Ed25519 evidence instruction layout")] EvidenceLayout,
    #[msg("Evidence signer does not match config")] EvidenceSigner,
    #[msg("Evidence does not match this sale and terms")] EvidenceMessage,
    #[msg("Service fee exceeds the limit approved by the seller")] OverMaxFee,
    #[msg("Source refund does not cover the service fee")] RefundTooSmall,
    #[msg("The vault holds no tokens")] EmptyVault,
    #[msg("The vault is not empty")] VaultHasTokens,
    #[msg("Zero price or invalid signer key")] InvalidTerms,
    #[msg("The approved vault balance changed. Review resale again")] ResaleAmountChanged,
    #[msg("This signed settlement proof was already used")] EvidenceConsumed,
    #[msg("The recent approval ledger is full. Retry after earlier approvals expire")] ReplayWindowFull,
    #[msg("Vault resale is closed during this mint’s 30-day holding period")] VaultHoldingPeriod,
    #[msg("Vault activity account has an invalid owner or layout")] InvalidVaultActivity,
    #[msg("Vault resale is disabled")] ResaleDisabled,
    #[msg("Resume requires a paused program and its reviewed config version")] ResumeRequiresPausedVersion,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn replay_slots_remain_reserved_through_the_expiry_second() {
        let digests = [[3; 16]; REPLAY_SLOTS];
        let mut expiries = [100; REPLAY_SLOTS];
        assert!(replay_slot(&digests, &expiries, &[3; 16], 100).is_err());
        assert!(replay_slot(&digests, &expiries, &[4; 16], 100).is_err());
        assert_eq!(replay_slot(&digests, &expiries, &[3; 16], 101).unwrap(), 0);
        expiries[1] = 99;
        assert_eq!(replay_slot(&digests, &expiries, &[4; 16], 100).unwrap(), 1);
        assert!(replay_slot(&digests, &expiries, &[3; 16], 100).is_err());
    }
    #[test] fn economic_invariants() {
        assert_eq!(sale_net(1_500_000, 1_000, 1_500_000, 1_500_000).unwrap(), 1_000);
        assert_eq!(sale_net(1_500_000, 1_000, 100_000, 1_500_000).unwrap(), 1_401_000);
        assert!(sale_net(1, 1_000, 2, 2).is_err());
        assert!(sale_net(3, 1_000, 2, 1).is_err());
        assert!(sale_net(u64::MAX, 1_000, 0, 0).is_err());
    }
}
