# Superteam Consumer Apps draft (private; verify before submitting)

**Last Bid — a receipt for the Solana tokens your wallet cannot sell**

A token can stay in your wallet after buyers disappear. Last Bid checks whether Jupiter can quote the entire balance, then checks CoinGecko’s indexed pools, recent trades and purchase history. If the reviewed evidence supports a disposal, it prepares a sale into a public vault. This is a transfer for a disclosed price, not a burn. Nominal Solana sales already exist; the product’s focus is a conservative market and purchase gate, visibly refusing unverifiable holdings, and tying a finalized receipt to the evidence behind that sale.

**What CoinGecko does:** Exact-mint pool reserves and seven-day trading can stop a sale even if Jupiter quotes less than a cent. Wallet trade data supports purchase verification. Missing data is shown as unknown and cannot authorize a sale. Historical SOL prices and exact pool candles add context to the report. Devnet fixtures skip live market and purchase checks and are labeled as tests.

**What Solana does:** The program matches the seller, exact token account, full amount, evidence hash and price before moving inventory and closing the empty account. A finalized sale event anchors the receipt. Inspect the vault; export evidence JSON and a PDF/CSV with sale price, fees and rent separated. The same token is held, not destroyed. The wallet's approvals and on-chain finality are distinct.

**Verified market probe:** The authenticated owner-inclusive five-wallet probe was inconclusive. Of 354 token accounts, none met every market and purchase-history requirement; 38 ambiguous Jupiter HTTP 400 responses left four wallets unusable for the formal gate. Mainnet sales remain disabled. This establishes refusal behavior, not product-market viability.

**Verified Devnet setup:** Program `8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB` is deployed, initialized and funded. Three test mints and a frozen lookup table support unsigned legacy and atomic two-sale v0 reviews. These checks do not establish human wallet acceptance or a finalized seller receipt.

**Fill from the actual release:** [signed-out judge URL], [public source revision], [video], [finalized devnet receipt and matching evidence], [mainnet receipt only after a real approved sale], [exact supported Blink client only if tested]. Do not publish this draft with placeholders or describe an emulator packet as mainnet activity.

Report values are documentation, not a tax entitlement or filing instructions. Keep the limits visible in the written entry and wherever estimates appear.
