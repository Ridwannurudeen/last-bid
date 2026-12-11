# Solana Foundation milestone grant draft · Public evidence for long-tail token balances

**Target application window · February 2027**

Solana wallets can resolve a mint and display a price while leaving the user with no evidence about the saleability of their own balance. We propose three open-source components that any wallet, explorer or data researcher can run independently. The components preserve the exact amount, source scope, time and failure state behind a market observation. Results can be reproduced without access to Last Bid's buyer or signer.

The work starts with a local implementation and a historical authenticated five-wallet probe. Of 354 balances, 38 had positive sub-cent quotes and zero met the corroborated true no-route definition. The formal gate was **INCONCLUSIVE**. Open infrastructure is useful even if a dedicated buyer never reaches a public pilot. Last Bid is the reference app and possible commercial buyer, managed separately from the grant. [Census methodology and replay](../census/REPORT.md) · [Evidence specification](EVIDENCE_SPEC.md)

| Milestone | Work and acceptance evidence |
| --- | --- |
| Weeks 1–4. Reproducible research | Release a public census runner, selection rules, replay fixtures and normalized results under approved terms. Begin with a preregistered cohort of at least 50 public wallets and report a longitudinal expansion to at least 150 where coverage permits. Publish count and known-cost dollars for every outcome, along with coverage failures and the exact observation dates. Schedule quarterly repeats using the same definitions. |
| Weeks 5–8. Portable attestations | Freeze the v1 evidence schema and crate API. Publish an interoperability suite and a process for reviewing signer and program policy. An independent integrator reproduces the package tests and validates at least one dated evidence record from the specification. Document the single-attester boundary and publish a multi-attester design for review. |
| Weeks 9–12. Independent readers | Release a documented free feed with a public replay set of at least 500 distinct mint observations, health and rate-limit behavior, and metrics without wallet telemetry. Demonstrate two independent consumer integrations or publish their reproducible blocker reports. Deliver a maintainer runbook so other operators can start a feed from approved observations. |

Publish wallet coverage and known-cost downside with denominators, distinct mints with attestations and distinct mints with feed observations, request counts and availability, and outside repositories using the crate. Track finalized test sales separately by cluster and surface pilot sales only after approval and finality. Grant milestones pay for public data methods, package verification, documentation, independent reuse and feed operations. They exclude purchase capital, treasury float and acquisition incentives. Follow-on work expands the research frame and independent adoption beyond the initial Superteam deliverables. [Foundation grants and funding](https://solana.org/grants-funding)

Data by CoinGecko API. Not tax advice.
