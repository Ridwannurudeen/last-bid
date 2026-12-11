# Superteam grant draft · Check the last bid before you burn it

We are requesting **up to $10,000** to ship three reusable public goods for Solana wallets, token cleaners and reporting tools. An executable quote, the last indexed trade, a pool reserve and an account's transfer restrictions answer different questions. Today an integrator has to assemble these checks and explain their failure states. We want teams to start with a reproducible method, a verifier and a small read-only API.

The December 10 probe covered five wallets and 354 positive balances. It found 38 positive sub-cent routes and zero corroborated true no-route cases. Its formal buyer gate was **INCONCLUSIVE**. The proof of work includes the hash-anchored replay, the locally verified `lastbid-attest` crate and a working feed route. The grant funds their release and validation. Any operation of the reference buyer is outside this request. [Census and limits](../census/REPORT.md) · [Crate](../crates/lastbid-attest/README.md) · [Evidence specification](EVIDENCE_SPEC.md)

| Milestone from award | Request | Acceptance evidence |
| --- | ---: | --- |
| Days 1–10. Publish a reproducible Loss Census | $3,000 | Freeze 50 or more qualifying public wallets plus the owner commitment before the quote run. Publish a rerunnable report with exact wallet and balance coverage, known-cost dollars by verdict, source hashes and a separate five-wallet gate. Recompute the published row hashes on a clean machine. |
| Days 11–20. Release `lastbid-attest` and evidence v1 | $3,000 | Ship the crate, threat model, standalone tests, compiling usage and specification under approved open release terms. Publish a conformance command for Rust and TypeScript. Have one independent program or sample integration verify an approved input and reject invalid evidence. |
| Days 21–30. Release the free mint feed | $4,000 | Put the read-only feed behind bounded admission, publish its hash verification example, verify at least 100 distinct scoped mint observations, and publish availability and request counts. Ask two outside teams to try the feed or crate and record any reproducible integration result. |

Track wallets with complete and partial scans, distinct mints with published observations or verified attestations, observed known-cost downside in dollars, feed calls by response status, outside repositories with a verifiable dependency or example, and finalized Devnet reference sales. Report a future Mainnet pilot separately if it ever clears activation. The first update will show baselines and targets in separate columns.

**Application status.** The Nigeria grant listing showed applications paused on December 11. This draft is for review after December 22. Confirm the application window and payment denomination before sending it. [Superteam Nigeria listing](https://superteam.fun/earn/grants/solana-foundation-nigeria-grants/)

Data by CoinGecko API. Not tax advice.
