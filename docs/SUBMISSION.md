# Last Bid · Open no-market evidence for Solana

**Long Tail · Consumer Apps with CoinGecko Data · Draft**

A balance can sit in a Solana wallet long after someone last tried to sell it. Its ticker and spot price say little about whether the wallet can exit the full position today. Last Bid gives wallets and their users a record of what an exact balance could sell for, what the named market sources reported, and where the evidence ran out.

The Loss Census measures full-balance Jupiter routes, CoinGecko pool reserves and seven-day trading activity, and reconciled purchase history. The `lastbid-attest` Rust crate verifies that the native Ed25519 instruction immediately before a program call approved the exact signer and message. The evidence specification and free mint feed make the scope, timestamps, source URLs and hashes available to other applications. [Loss Census](../census/REPORT.md) · [Attestation crate](../crates/lastbid-attest/README.md) · [Evidence specification and feed](EVIDENCE_SPEC.md)

The December 10 owner-inclusive probe covered **354 balances across five wallets**. It found **212 sellable at one cent or more, 38 positive sub-cent routes, 66 transfer-policy blocks and 38 unknowns**. It found **zero corroborated true no-route balances**. The formal gate was **INCONCLUSIVE**, and zero balances met every sale requirement. The expanded cohort has no verified route result yet. These observations explain why Mainnet settlement stays disabled. [Replay and limits](../census/REPORT.md)

Last Bid is the reference app. A user can preview a balance without connecting a wallet and inspect an exact refusal. The program can accept a reviewed full balance into a vault and close the emptied source account. Its finalized receipt binds to the evidence hash. The CSV and PDF show the price, service charge, network fee and returned account deposit in separate fields. A sale creates a dated record the user can give a tax adviser. Not tax advice. Data by CoinGecko API.

## Release checks for the owner

- Add the public repository and signed-out judge URL after approving both. The local example and feed checks are reproducible from the [README](../README.md).
- Attach the real-voice three-minute walkthrough after recording. Use actual refusal evidence, label Devnet test fixtures on screen, and add the finalized signature only after a wallet sale completes and its receipt hash matches.
- Human Phantom and Solflare approval, external Blink rendering, and the hosted judge preview are **NOT VERIFIED** in this run. [Consumer Apps listing](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data)
