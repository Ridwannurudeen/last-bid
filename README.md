# Last Bid

**Last Bid checks whether a Solana balance can cover the cost of selling, and shows what the holder can document.**

Wallet cleaners burn tokens they call dead. Some decide from price, value or pool reserves alone. Last Bid asks Jupiter for the live bid on the exact balance, with the holder as the taker, and simulates that sale. It compares selling and closing against burning and closing, using the holder's fees and provisionally counting charges with an unknown payer. CoinGecko helps check unusual balances first, including tokens without a reported price and balances that look valuable but have no buyer. If the holder sells, a memo receipt records the sale. Anyone can reopen it from the receipt signature. Not tax advice.

**Live app:** <!-- LIVE-APP-URL --> · **Demo video:** <!-- VIDEO-URL --> · **Repository:** <!-- REPO-URL -->

**Status:** <!-- REAL-SALE --> The sell path is tested on fixtures. A complete journey with a real wallet is still pending. The wallet-free check below works end to end: it reads live data, simulates the sale, and returns nothing that can be signed.

| Desktop: the fee question | Phone, 375 px | The three recorded cards |
| --- | --- | --- |
| ![Example mode on desktop: two recorded balances answer "Would this bid cover the fees?"](web/docs/screenshots/01-exit-desk.png) | ![The same view on a 375 px phone](web/docs/screenshots/02-exit-desk-mobile.png) | ![All three recorded cards, including the WarHound control and the method note](web/docs/screenshots/03-fee-question.png) |

## Judge route

No wallet needed. Use the live app or a local run (see [Run it locally](#run-it-locally)).

0. **Wallet-free example.** Press **Try a real example** on the first screen. It opens a recording of a read-only check captured on 13 December 2026 from the public cohort wallet, with its date, partial coverage (8 of 6,280 token accounts), the SOL/USD rate stored with it and nothing sold. Four of its seven balances show a clear benefit from selling, worth an estimated 0.011497297 SOL (about $0.66) after other accounts in the same transaction are set aside: a refund from a closed account is subtracted only when it reached the holder, and a new account is credited back only when the holder paid for it and can close it. When the simulation's accounts cannot be attributed with certainty the answer is unknown, never a win from the raw wallet change. It starts no request, wallet connection or transaction.
1. **Earlier recorded cases.** Scroll to **Earlier recorded checks**. Each card leads with the answer, estimated difference in SOL, and simulation status. The estimates below use the 11 Dec quotes and reported fees. The cards show the difference in SOL because the repository has no dated SOL/USD rate for those examples.
   - **Solana Inu:** the 11 Dec quote beat Jupiter's reported swap fees by an estimated **+41,544 lamports**.
   - **Super Inu Protocol:** the quote fell short by **−6,663 lamports**.

   A third card, **WarHound**, had the largest bid of the three and failed simulation. **Show comparison details** opens the evidence and break-even calculation. Developer tools and the synthetic portfolio are available under **Developer**.
2. **Live scan.** Paste any public Solana address, such as your own, into the first screen and press **Check**. <!-- DEMO-ADDRESS -->
   - The balances worth checking arrive pre-ticked; untick any, then press **Check N balances**. Using market data already loaded by the scan, Last Bid starts with balances valued at $0.10 or more with no buyer, then prioritizes missing token prices, at least a twofold gap between market value and bid, and trading pools under $500. Up to eight checks run one at a time within per-wallet and per-IP limits. Results appear as they arrive. Press **Stop checks** to let the current check finish and skip the rest.
   - Market questions above the list change which balances are ticked, why, and in what order: **No reported price**, **Small markets (under $500 in pools)**, **Price differs from offer** (bid at least 2× or at most ½ of the market estimate) and **Previously bought**. Only questions with evidence are shown, and the counts overlap. **All with a buyer** is the default. "Market unknown" (the market read failed), "no reported price", a small market, a route refusal and a price gap are kept apart. **Only show differences of at least** ($0.10, $0.50, $1) hides clear sells below an exact-lamport equivalent of that amount. It needs a fresh SOL/USD rate and never changes what can be signed. The recorded example supports the same questions from its stored rows.
   - **Look for tokens you bought before** calls `GET /api/scan?wallet=…&discover=purchased`, a read separate from the address-ordered pages (it takes no cursor). It matches the wallet's own SOL/USDC buys in CoinGecko wallet trades (last 90 days, up to four pages per 30-day window) against held mints and returns up to eight accounts, most recently bought first. A match means the wallet bought that mint, not that this account received it: only a reconciled purchase says so, and none is reconciled by this read. Its coverage limits are shown.
   - The summary counts balances flagged by an illustrative rule for missing prices or pools under $500. It totals the estimated margin for flagged balances where selling comes out ahead and counts apparently valuable balances that cannot sell now because there is no buyer or the simulation failed. Missing market or simulation evidence stays unknown.
   - Expand a holding with a buyer and press **Check the last bid (no wallet)** for its answer. **Show comparison details** opens the quote, fees, simulation and missing evidence. **Compare the market price and what you paid** uses the holder check's quote, converted bid and share of the market mark when available, alongside three kinds of cost basis. Before a holder check, the detailed comparison labels its Jupiter scan bid.
   - A valid SOL route can be checked and sold when dollar conversion is unavailable. Without a CoinGecko key, the initial holdings scan uses public GeckoTerminal for token market data and can leave dollar bid values unknown. The live comparison, batch and signing review keep SOL primary and add an estimated dollar difference when a fresh CoinGecko SOL/USD rate is available.
   - Nothing returned can be signed. Signing happens only after **Review this balance** or **Sell with a wallet**, with the holder's own wallet.
3. **Receipt lookup.** Scroll to **Find a completed sale**, paste a receipt signature and press **Find sale**. <!-- REAL-SALE --> The reader and its CSV, PDF and JSON exports are tested on fixtures. A real mainnet receipt signature is still pending.

## How it works

1. **Read the account.** Last Bid reads every token account from RPC under both token programs. It checks the exact raw balance and refuses frozen, delegated or unsupported accounts.
2. **Ask for the bid.** It requests a Jupiter Swap v2 order to SOL for the full balance, with the holder as taker. JupiterZ quotes are excluded, because they need a market maker's co-signature.
3. **Count what the holder pays.** Charges paid by someone else are left out. A positive charge with no stated payer is counted against the holder, and like a charge with no amount, it marks the fees incomplete, so the answer becomes "can't say".
4. **Compare two exits.** The app compares selling and recording a receipt with burning and closing the account. Each path budgets one 5,000-lamport signature after the swap or for the combined burn and close. When the swap closes the account, the comparison deducts the deposit from the simulated change before comparing it with burning. **Keep** is shown as a third option and is not ranked.
5. **Simulate.** The unsigned transaction is simulated with `sigVerify: false` and a replaced blockhash. The result must show the source account empty or closed. A failure is shown explicitly and blocks that sale before the wallet opens. An unavailable simulation or missing simulated wallet change leaves the decision unknown. The wallet-free check and signing review use the same decision logic on their respective orders.
6. **Give one answer.** There are five economic outcomes and a separate failed-sale state.

| Verdict | When |
| --- | --- |
| Sell | Simulation estimates that selling beats burning after fees, including at the minimum output when Jupiter states one |
| Burn | Simulation estimates that burning leaves the holder better off |
| Tie | Simulation estimates the same outcome for both exits |
| Depends on the fill | Simulation favours selling and the stated minimum output erases its advantage |
| Can't say | The fees or simulation evidence are incomplete |
| Failed sale | The unsigned sale failed simulation and selling is blocked |

7. **Sell and keep a receipt.** When the answer is Burn, Depends on the fill or Can't say, the review explains why and requires **Sell anyway** before opening the wallet. The holder signs the Jupiter swap, then a receipt transaction. The receipt closes an emptied account and returns the deposit to the holder, or writes only a memo when the swap already closed the account. The memo anchors the evidence hash and swap signature. The browser checks the signers, fee payer and receipt instructions before opening the wallet. After a reload, the saved record lets the holder finish the receipt without selling twice.

## How CoinGecko API is used

**Powered by [CoinGecko API](https://www.coingecko.com/en/api).** Jupiter supplies the bid. CoinGecko says what the market and the holder's history show about the same balance.

| Endpoint | What it does in Last Bid |
| --- | --- |
| `/simple/price?ids=solana` | Converts the Jupiter SOL bid and estimated sale-versus-burn difference to dollars using a timestamp-checked rate. A missing or stale rate leaves the dollar values unknown. |
| `/onchain/networks/solana/tokens/{mint}` | Provides the market mark for the exact balance, reserves summed across indexed pools, 24-hour volume and last trade. Price and reserves drive the batch order and the illustrative rule used in the wallet-wide comparison. |
| `/onchain/networks/solana/tokens/{mint}/pools` | Checks indexed pool reserves, but only after a dust or no-route quote. |
| `/onchain/networks/solana/tokens/{mint}/trades`, `/onchain/networks/solana/pools/{pool}/trades` | Seven-day activity, checked only when pool reserves are low. Missing coverage stays unknown. It never counts as inactive. |
| `/onchain/networks/solana/wallets/{address}/trades` | Wallet trades for the **wallet estimate**, and for a **confirmed buy** into the exact account. |
| `/coins/{id}/history` | The SOL or USDC price on the purchase date, which prices the **remaining lots** reconciled from the account's Solana history. |
| `/onchain/wallets/{address}/pnl?networks=solana` | A coverage check only. It is never used as the cost basis. |
| `/coins/solana/market_chart/range`, `/onchain/networks/solana/pools/{pool}/ohlcv/day` | Dated SOL conversion and pool context in Devnet program-sale reports only (appendix). Mainnet exit records are in lamports. |

The three kinds of cost basis are shown apart and never merged. A buy into one account never supplies another account's cost. Missing history shows as unknown, never as zero.

**What is stored.** In the bid check and the **Sell for SOL** path, CoinGecko values are display-only and stay outside the hashed exit evidence, memo, exports and recovery record. Related uses elsewhere in the app include the following.
- The three recorded examples carry a dated CoinGecko read from 12 Dec in the source code.
- The Live scan's own evidence record includes CoinGecko-derived checks. It is held in memory for the mint feed, for up to 10 minutes.
- The Devnet program path (appendix) hashes and anchors evidence that includes provider inputs.

Without a key, token data falls back to public [GeckoTerminal](https://www.geckoterminal.com/), and the app credits it by name.

## How Solana is used

- Reads token accounts and raw balances under both the SPL Token and Token-2022 programs, with exact mint and account identity.
- Simulates the holder's own unsigned Jupiter transaction on mainnet before any approval.
- **Sell for SOL** uses a Wallet Standard browser wallet for the swap and the receipt. The receipt uses the Memo program `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`. Fixtures cover both a separate close and a memo-only receipt when the swap closes the source account.
- Receipt lookup starts from the receipt signature and reads both finalized transactions. It verifies the exact account and balance, reports the observed SOL change in each transaction and identifies a close performed by the swap, including the destination of the account deposit. CSV, PDF and JSON label the venue **Jupiter sale (order evidence matched)** when archived Jupiter order evidence matches the receipt hash and scope. Otherwise they show **Swap (venue not verified)**.

## Others in this space

Several tools already sell small balances instead of burning them. The rules below are summarised from pinned code or the products' own docs. [Sources and dates](docs/BURN_RULES.md)

- **Sol Incinerator** has a burn tool and a separate Tax Loss Harvester. The harvester buys eligible assets for one lamport each and has a v2 batch sale API.
- **Pristine** builds Jupiter sales with the owner as taker, above a 20,000-lamport gross floor, and simulates them.
- **TailSweep** quotes selected small balances through Jupiter, with a 100,000-lamport gross floor and CoinGecko data.
- **SOLTidy** quotes full balances through Jupiter and hides outputs below 25,000 lamports, which its home cleanup offers to burn. Its Sell Dust tool shows estimated net proceeds and simulates the sale and close together.
- **last-call** and **sol-cleanup** classify balances for burn from reserves under $500, or liquidity under $1,000 or value under $0.10.

Last Bid compares sell against burn per exact balance, excluding charges attributed to another payer and treating unattributed positive charges as provisional. It shows the break-even and simulates the sale, all without a wallet. The fixture-tested receipt lookup starts from one receipt signature.

## Evidence and limits

**11 Dec execution study** ([report](census/EXECUTION.md) · [rows](census/execution-check-2026-12-11.json)). On 11 Dec we rechecked 234 balances from four selected public wallets. 225 amounts still matched, and 222 of those produced clean unsigned simulations. The recheck produced 40 clean simulations from 42 quoted under $0.10 on 10 Dec. Of those, 26 beat Jupiter's reported swap fees and 14 fell short. The 26 added up to 10,306,615 lamports and the 14 to −645,679. No trades were sent in this study. Limits:
- The wallets were deliberately selected, so the study is not a prevalence sample.
- "Beat the fees" means quoted output minus reported swap fees. Close and burn costs are not included.
- That run did not check signer count or the source account's end state. The current check does both.

**Recorded examples** ([source rows](census/execution-check-2026-12-11.json), [model](web/ui/model.ts)). The sub-cent quotes are from 10 Dec. The new quotes, reported swap fees and unsigned simulations are from 11 Dec. The +41,544 and −6,663 lamport margins use those 11 Dec estimates. WarHound had the largest bid of the three examples. The CoinGecko values are separate 12 Dec observations recorded in the model. The census retains the earlier quote and simulation records.

**Holdout comparison** ([protocol](docs/proof/comparison.md)). The protocol was written and committed before any holdout observation. It compares the full rule with simpler gross floors and fee rules, on up to five independent consenting holders. Recruitment runs until 14 Dec 08:00 UTC. <!-- STUDY-RESULTS --> The study has not run yet, so there are no results to report.

**Earlier five-wallet gate** ([report](census/REPORT.md)). The result is INCONCLUSIVE. It is kept for the record, and it does not support any claim here.

## Built during Long Tail

The repository's first commit is dated 9 Dec 2026, inside the hackathon window. <!-- OWNER-CONFIRM: no earlier project or code was reused --> Everything below was built in this repository:
- the bid check, simulation and verdicts;
- the CoinGecko market mark and cost basis;
- the sale receipt with resume after reload;
- the receipt reader and exports;
- the studies.

## Run it locally

Use Node 24.10 or later and npm. From the repository root:

```sh
npm run setup
npm run dev:web
```

In Windows PowerShell, use `npm.cmd run setup` and `npm.cmd run dev:web` if execution policy blocks the npm shim. Open [localhost:3000](http://localhost:3000).

- **`dev:web` strips provider keys.** Example and the wallet-free check are available. Keyless inventory dollar values stay unknown. Token market data uses GeckoTerminal, and the detailed comparison and holder check can convert a bid with a fresh public CoinGecko SOL/USD rate.
- **For CoinGecko data and cost basis**, copy [`.env.example`](.env.example) to `web/.env.local` and set `COINGECKO_API_KEY` (a Pro or Analyst key). `JUPITER_API_KEY` and `MAINNET_RPC_URL` are optional. Then run `npm --prefix web run dev`.

Never commit keys. The template holds names only.

## Tests

```sh
git config --local core.hooksPath .githooks
python scripts/check-secrets.py
npm test
npm --prefix web test
npm run test:ci
```

Test results at the submission commit were 113 of 113 for `npm test` and 115 of 115 for `npm --prefix web test`.

`npm run test:ci` also builds the web app and runs a loopback HTTP smoke. The browser smoke (`web/tests/browser-smoke.cjs`) covers these cases against a running server:
- cold entry, keyboard use and a 375 px layout;
- provider failure;
- ranked batch results as they arrive, stop, market classifications and unavailable outcomes;
- answer-first review, confirmation for incomplete fees or a missing simulated wallet change, a blocked failed simulation, and keyboard access to comparison details and Developer tools;
- the wallet-free check's holder-specific market comparison and absence of signing controls.

## Appendix: Devnet program

An earlier design used an Anchor vault program. It sits outside the judged flow:
- It is deployed on Devnet only, at [`8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB`](https://explorer.solana.com/address/8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB?cluster=devnet), for test fixtures.
- It uses a server evidence signer.
- It is not deployed on mainnet.

[On-chain build and tests](onchain/README.md) · [Local validator stack](docs/local-stack.md) · [Windows and WSL](docs/windows-local.md) · [Architecture](docs/architecture.md) · [Evidence specification](docs/EVIDENCE_SPEC.md) · [Report method](docs/reporting.md)

Not tax advice. Records are documentation only.
