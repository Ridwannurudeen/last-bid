# Last Bid architecture

Last Bid separates observing a market, proposing a transaction, and proving a settlement. A published preview, a prepared transaction, and an executed on-chain sale are different states.

## Repository map

| Path | Responsibility |
|---|---|
| `src/` | Provider adapters, conservative eligibility, history reconciliation, approval validation and report data |
| `web/app/` and `web/ui/` | Exit desk, wallet discovery, review, vault, dynamic API routes and receipt presentation |
| `web/lib/server/` | Cluster validation, transaction construction, price and receipt handling, storage |
| `sdk/` | Partner client for public wallet reads, independently verified unsigned offers, evidence and finalized receipts |
| `onchain/programs/last-bid/` | Anchor escrow-free sale, vault custody, admin controls and event |
| `test/`, `web/tests/`, `onchain/tests/` | Provider and math fixtures, browser/server boundary tests, and executable program tests |
| `scripts/`, `.github/workflows/` | Local check commands, stage-specific verification and hosted CI definition |
| `docs/` | Reproduced evidence, scoped setup, operating decisions and judge handoff |

## Requests and evidence ownership

- **Discover:** `GET /api/scan?wallet=…` snapshots public token accounts. Results can be paginated. The only configured-provider fallback that can lead to eligibility is one explicitly recognized and revalidated for that case. Missing routes cannot be guessed from an HTTP status, and unavailable data isn't a price of zero.
- **Explain:** `POST /api/evidence` computes an unsigned exact-source preview after matching source ownership. It returns canonical evidence and its hash. This preview is not an entitlement to sell, and ephemeral preview data is not promised to remain available by hash.
- **Review:** `POST /api/sell-tx` validates the network, account and current market eligibility or designated test fixture. It archives the reviewed evidence before issuing an unsigned wallet transaction. The wallet verifies the exact signed message, source, chain, ATA and current fee before sending. A v0 wallet with a verified frozen lookup table can review two sales in one atomic packet. Other wallets review one sale per packet. Remaining sources require a fresh offer after finality.
- **Settle:** The program admits only the full reviewed balance under a trusted, short-lived Ed25519 attestation. The precompile verifies the detached approval and the program checks it through the Instructions sysvar. The seller is the sole transaction signer for a sale. The program transfers to the canonical vault rather than burning, reimburses only actual vault creation cost on first sale, and verifies that the seller's recovered deposit covers the charge. Network fees are separate.
- **Reconcile:** `GET /api/receipt` recovers the finalized successful CPI receipt and checks its fields against the sale instructions. `GET /api/evidence/{hash}` serves a receipt's archived evidence. `GET /api/report` assembles JSON, CSV or PDF from a verified receipt and its evidence. Missing records are not silently replaced or treated as zero basis.
- **Manage inventory:** `GET /api/vault` shows custody, finalized sales and the end of each mint's 30-day hold. A resale review requires complete finalized seller history, refuses prior sellers of that mint and binds the buyer, whole vault balance and current price. Closing an empty vault is an admin action.
- **One-mint Action:** `GET /actions.json` discovers `/api/actions/sell`. OPTIONS supplies CORS and network headers, GET describes the selected mint, and POST returns an unsigned single-mint review. Do not equate that HTTP contract with adoption by a named external Blink client.

## Operating boundaries

- Mainnet stays disabled by default; local fake assets and registered Devnet fixtures do not satisfy the live market gate. Don't give a test deployment the Mainnet program ID, key, storage namespace or RPC.
- Production uses read-after-write verification in the durable evidence store. The same Redis service meters Pro CoinGecko calls across web instances, with separate allowances for sale verification and for scanning and reports. The counters never contain wallet data or provider keys. Hosted Pro traffic fails closed when Redis is missing or unavailable. Add deployment-level ingress and concurrency limits and upstream health checks before public exposure.
- The hosted CoinGecko limit includes up to 200,000 request admissions per lane across the current UTC day and the previous 31 days. All hosted workers using one CoinGecko key must share the same persistent, non-evicting budget database. Account for offline and unrelated requests separately, and disable provider overage before commissioning.
- Mainnet issuers share a program-scoped treasury ledger. Before signing or exposing an authentic packet to simulation, the issuer reserves each included sale’s gross posted price and the full quoted activity rent for mints without a finalized activity account. Redis atomically checks the approved price, daily debit and new-mint limits. An offer that can remain valid into the next UTC day is charged to both days. Attempts remain charged regardless of finalization. This limits issuance under the configured signer. Treasury funding and on-chain safety retain separate controls.
- Monitor source latency or 429s, unresolved signatures, fee mismatches, missing evidence after finality, and failed program/treasury reads. Don't log secrets or raw wallet histories. If a sale readback is uncertain, check the original signature and account state; never resend as a new sale merely because a request timed out.
- Pause new offers after any unexplained settlement, balance, program identity or storage mismatch. Restore evidence access without rewriting hashes. Qualify deployment, real funds, public release and submission under the [release runbook](launch-checklist.md). Production readiness requires the formal market decision, wallet interoperability, operational controls and the owner's sign-off.
