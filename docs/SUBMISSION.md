# Last Bid · Check the last bid before you burn it

**Long Tail · Consumer Apps with CoinGecko Data · Draft**

Wallet cleaners promise to tidy a Solana wallet by burning "dead" tokens. The open-source ones decide what is dead from CoinGecko price, value or pool reserves. One burns under $500 of reserves. Another burns liquidity under $1,000 or value under $0.10. Neither asks whether the exact balance can still be sold. [How cleaners decide to burn](BURN_RULES.md)

Last Bid asks first. It requests a Jupiter order for the exact full balance with the holder as taker and simulates the transaction on mainnet. Then it shows the quoted proceeds, the sale fees, the deposit returned when the account closes, and the difference from burning. CoinGecko pool reserves, seven-day trades and wallet trade history show where the market and the cost basis stand. If the holder sells, they sign the Jupiter swap and then a closing transaction. That transaction returns the account deposit and writes a memo anchoring the evidence hash. The server never signs. Not tax advice. Data by CoinGecko API.

**The gap is measurable.** We re-checked every sellable and sub-cent public balance from the December 10 probe with the holder as taker. Of the 225 balances that had not moved, **222 produced a transaction that simulated cleanly**. **26 executable balances quoted under $0.10 still returned more SOL than Jupiter's reported fees.** They netted 0.0103 SOL in total. The money is small. The difference is the record: a burn returns the same deposit with no proceeds and no sale record. [Execution check](../census/EXECUTION.md) · [Probe replay and limits](../census/REPORT.md)

What else ships: the evidence specification and free mint feed, the `lastbid-attest` Rust crate for Ed25519 instruction checks, CSV and PDF disposal records, and a Solana Action. [Evidence specification and feed](EVIDENCE_SPEC.md) · [Attestation crate](../crates/lastbid-attest/README.md)

## Release checks for the owner

- Sign one real mainnet sale from your own wallet through **Check the last bid**, then add the sale and receipt signatures here.
- Add the public repository and signed-out judge URL after approving both.
- Record the three-minute walkthrough with your own voice.
- Human Phantom, Solflare and Backpack approval of the Jupiter sale path, and the hosted judge preview, are **NOT VERIFIED** in this run. [Consumer Apps listing](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data)
