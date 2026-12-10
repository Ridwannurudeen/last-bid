# Last Bid local program verification

**Scope:** local Rust unit tests, actual SBPFv3 bytecode in LiteSVM, and operator dry-run fixtures on December 10, 2026. The tests use disposable synthetic mints/wallets and a fixture ProgramData upgrade authority. No owner wallet, network sale, remote program deployment, wallet-warning check, or funds were used.

| Item | Observed |
| --- | --- |
| Anchor IDL | `idl/last_bid.json`; regenerated with Anchor 0.31.3 and compared byte-for-byte after accounting for the pilot's two program ID references |
| Local program | `Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt` |
| Corrected local SBPFv3 ELF | 346,072 bytes, CPU version 3 |
| Corrected local ELF SHA-256 | `a9949141acdf01a8acb6025035dcf6e32fb376fc22718c237ff6e19b347cd480` |
| Rust unit tests | 6 passed against corrected source |
| Node program package | 18 passed: 16 LiteSVM tests and 2 operator dry-run tests |
| Fresh SPL vault sale | 978-byte signed wire transaction; one run used 57,844 compute units; 10,000 lamports network fee under local runtime fee rules |
| Two distinct mint sales | Cannot fit in one v0 packet without an address lookup table in the tested builder |
| Token-2022 tests | Extension-free and metadata-only mints sell into 170-byte ImmutableOwner vault ATAs |
| Successful sales | Separate u64 count at Config byte 105; pause/config/rejected transactions/resale do not increase it |

The runtime tests submitted actual signed packets to the emulator. They check upgrade-authority initialization, SPL and Token-2022 custody, exact fresh-vault reimbursements and existing-vault fees, event receipt fields, full-balance authorization, quote expiry, replay after source recreation, blocked token extensions, admin-only changes, insufficient treasury, rollback, resale, and empty-vault rent recovery.

The integration bridge used the web server’s exact ABI builder to submit both sale instructions into LiteSVM, then passed the actual CPI event bytes to the web receipt parser and verified the generated CSV reported the test settlement, separate fees, and no fiat amounts. The web-built resale instruction permits an optional idempotent buyer ATA creation and binds both exact reviewed price and whole-vault amount. A mismatch reverts the purchase and the ATA creation. Market and purchase verification and reporting still run off-chain.

The metadata-only fixture used real Token-2022 initialization instructions for both `MetadataPointer` and variable-length `TokenMetadata`. The historical bytecode refused that sell with `UnsupportedToken`; the corrected SBPFv3 bytecode settled it. The suite also checked that transfer fees, transfer hooks, metadata plus a transfer fee, a valid unlisted mint close authority, and an unrecognized extension tag all prevent a sale. The mint allowlist does not relax token account extension rules.

These tests do not establish mainnet admission, economic viability, tax treatment, an external security audit, or Phantom/Solflare behavior.

## Section 4 settlement accounting

The same SPL mint was sold into a new vault and then its existing vault in LiteSVM. The posted price was 1,000 lamports and the flat fee was 100,000. These are measurements from an emulator fixture, not current Solana rent or fee quotes.

| Vault path | Seller's returned source balance | Charged fee | Seller change before network fee | Treasury change | Network fee measured separately |
| --- | ---: | ---: | ---: | ---: | ---: |
| New SPL vault | 1,488,440 | 1,488,440 (vault rent) | +1,000 | −1,000 | 10,000 |
| Existing SPL vault | 1,488,440 | 100,000 (flat fee) | +1,389,440 | +99,000 | 10,000 |

Each run measured its network charge with a control packet carrying one payer signature and one Ed25519 verification, with no sale or balance-moving instruction. After accounting for those independently measured fees, the seller balance change equals the receipt and is at least the posted price; the treasury never drops by more than that price. In the new-vault fixture, the seller's raw balance still decreased by 9,000 lamports once network fees were included.

Both paths reject when the source refund is one lamport smaller than the applicable charge. The tests verify unchanged source tokens, treasury, and sale counters and a seller charge limited to the network fee. The new-vault failure also verifies rollback of an ATA creation that succeeded earlier in the same transaction. The underfunded source balance in that test is an intentionally constructed emulator state, not an ordinary account creation.

## Historical artifact and rent snapshot

The original local-only SBPFv0 ELF was 399,152 bytes, SHA-256 `7101c1f3aa4538ca4254c735261b1ce6e520783036b9f1dbb66251ab4bf0342f`. It predates the metadata correction and is historical only. The estimates below describe that old-size scenario, not the current SBPFv3 build or the cost of a new deploy.

The Solana mainnet public RPC returned these finalized [rent-exempt balances](https://solana.com/docs/rpc/http/getminimumbalanceforrentexemption) at **20:03:26 UTC on December 9, 2026**, alongside finalized slot **479524103**. Rent values changed in public RPC reads during this build. The program and quote logic use the chain’s current values, not these numbers.

For upgradeable-loader v3, ProgramData uses 45 bytes of metadata, the Program account is 36 bytes, and the temporary Buffer has 37 bytes of metadata.

| Account assumption | Account bytes | Lamports |
| --- | ---: | ---: |
| Program | 36 | 422,300 |
| Last Bid configuration | 113 | 620,575 |
| New classic SPL vault ATA | 165 | 754,475 |
| New Token-2022 immutable-owner vault ATA | 170 | 767,350 |
| ProgramData, exact tested ELF bytes | 399,197 | 1,028,261,875 |
| ProgramData, hypothetical twice-size buffer | 798,349 | 2,056,078,275 |
| Temporary write Buffer sized for ELF | 399,189 | 1,028,241,275 |

Program, exact-size ProgramData and config values sum to **1.029304750 SOL** held in those accounts, before transaction fees, temporary write-buffer requirements, and a separate treasury float. A deployment that reserves twice the ELF length would place **2.057121150 SOL** in the permanent Program, ProgramData and config under these observed rates. Neither sum is the final up-front requirement or an executable fee quote. Rebuild under the real deployment address and re-query the chain before any approval.
