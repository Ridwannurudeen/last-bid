# Last Bid

**Last Bid checks whether a Solana balance can cover the cost of selling, and shows what the holder can document.**

Wallet cleaners burn tokens they call dead. Some decide from price, value or pool reserves alone. Last Bid asks Jupiter for the live bid on the exact balance, with the holder as the taker, and simulates that sale. It counts only the fees the holder pays and compares selling and closing the account against burning and closing it. The answer is sell, burn, tie, "depends on the fill" or "can't say". CoinGecko's on-chain data shows where a market-data rule would have called the balance dead, and it supplies the cost basis. If the holder sells, the emptied account is closed with a memo receipt. Anyone can reopen that receipt from its signature. Not tax advice.

**Live app:** <!-- LIVE-APP-URL --> · **Demo video:** <!-- VIDEO-URL --> · **Repository:** <!-- REPO-URL -->

**Status:** <!-- REAL-SALE --> The sell path is built and tested but not yet demonstrated with a real sale. The wallet-free check below works end to end: it reads live data, simulates the sale, and returns nothing that can be signed.

| Desktop: the fee question | Phone, 375 px | The three recorded cards |
| --- | --- | --- |
| ![Example mode on desktop: two recorded balances answer "Would this bid cover the fees?"](web/docs/screenshots/01-exit-desk.png) | ![The same view on a 375 px phone](web/docs/screenshots/02-exit-desk-mobile.png) | ![All three recorded cards, including the WarHound control and the method note](web/docs/screenshots/03-fee-question.png) |

## 60-second judge route

No wallet needed. Use the live app or a local run (see [Run it locally](#run-it-locally)).

1. **Example (10 s).** Open the app and press **See three real examples**. The page asks one question: **"Would this bid cover the fees?"** It shows two balances from one public wallet, recorded on 10 and 11 Dec, both unsigned. These cards need no key:
   - **Solana Inu:** the 11 Dec quote beat Jupiter's reported swap fees by an estimated **+41,544 lamports**.
   - **Super Inu Protocol:** the quote fell short by **−6,663 lamports**.

   Each card has a break-even line: how much unstated cost would flip the answer. A third card, **WarHound**, is the control. It had the largest bid of the three, and its sale still failed simulation. A quote alone is not a sale.
2. **Live scan (40 s).** Switch to **Live scan** and paste any public Solana address, such as your own. <!-- DEMO-ADDRESS -->
   - Without a CoinGecko key on the server, the bid's dollar value shows as unknown, but the check still runs. Market data then comes from public GeckoTerminal.
   - Expand a holding that has a Jupiter bid and press **Check the last bid (no wallet)**. The server asks Jupiter for the exact balance with that address as taker and simulates the sale over read-only RPC. It shows the quote, the fees the holder pays, the simulation result, the verdict and any missing evidence, each separately.
   - Press **Compare the market mark and cost basis** to see CoinGecko's mark beside the bid and three kinds of cost basis.
   - Nothing returned can be signed. Signing happens only in **Mainnet sell**, with the holder's own wallet.
3. **Receipt lookup (10 s).** Scroll to **Find a finalized sale**, paste a receipt signature and press **Find sale**. <!-- REAL-SALE --> No mainnet receipt exists yet, so there is nothing to reopen until the first real sale is signed. The reader and its CSV, PDF and JSON exports are tested on fixtures.

## How it works

1. **Read the account.** Last Bid reads every token account from RPC under both token programs. It checks the exact raw balance and refuses frozen, delegated or unsupported accounts.
2. **Ask for the bid.** It requests a Jupiter Swap v2 order to SOL for the full balance, with the holder as taker. JupiterZ quotes are excluded, because they need a market maker's co-signature.
3. **Count what the holder pays.** Charges paid by someone else are left out. A positive charge with no stated payer is counted against the holder, and like a charge with no amount, it marks the fees incomplete, so the answer becomes "can't say".
4. **Compare two exits.** Selling then closing the account is compared with burning then closing it. Both closes are assumed to cost one 5,000-lamport signature. The account deposit comes back either way, so it cancels out. **Keep** is shown as a third option and is not ranked.
5. **Simulate.** The unsigned transaction is simulated with `sigVerify: false` and a replaced blockhash. The token account must be shown empty afterwards; if the simulation cannot show that, it counts as unavailable, not passed. A failed simulation is never shown as a win, and the sale is refused before the wallet opens. If the simulated wallet change disagrees with the quote, the simulation wins, but a simulated win that loses at Jupiter's minimum output still reads "depends on the fill". The wallet-free check and the signing screen show the same simulation.
6. **Give one answer:**

| Verdict | When |
| --- | --- |
| Sell | Selling beats burning after the holder's fees, at the quote and, when Jupiter states one, at the minimum output |
| Burn | Burning leaves the holder better off |
| Tie | The two exits come out exactly even |
| Depends on the fill | Selling wins at the quote but not at Jupiter's minimum output after slippage |
| Can't say | The fees are incomplete. The break-even line shows what would decide it |

7. **Sell and keep a receipt (Mainnet sell only).** The holder signs the Jupiter swap. Then the holder signs a second transaction that closes the emptied account and writes a memo. The memo holds the evidence hash and the swap signature. The browser checks both transactions before the wallet is asked: the holder must be the only signer and payer, and the close may only return the deposit to the holder. The server never signs your Jupiter swap or close. If the page reloads between the two steps, the saved record lets the holder finish the close without selling twice.

## How CoinGecko API is used

**Powered by [CoinGecko API](https://www.coingecko.com/en/api).** Jupiter supplies the bid. CoinGecko says what the market and the holder's history show about the same balance.

| Endpoint | What it does in Last Bid |
| --- | --- |
| `/simple/price?ids=solana` | Converts the Jupiter SOL bid to dollars. Without a fresh rate, the scan leaves the bid's dollar value unknown. |
| `/onchain/networks/solana/tokens/{mint}` | The market mark beside the bid: `price_usd` × the decimal-adjusted balance, reserves summed across indexed pools, 24-hour volume and last trade. This drives the line "A cleaner that burns tokens with no price or under $500 of reserves would burn this one." |
| `/onchain/networks/solana/tokens/{mint}/pools` | Checks indexed pool reserves, but only after a dust or no-route quote. |
| `/onchain/networks/solana/tokens/{mint}/trades`, `/onchain/networks/solana/pools/{pool}/trades` | Seven-day activity, checked only when pool reserves are low. Missing coverage stays unknown. It never counts as inactive. |
| `/onchain/networks/solana/wallets/{address}/trades` | Wallet trades for the **wallet estimate**, and for a **confirmed buy** into the exact account. |
| `/coins/{id}/history` | The SOL or USDC price on the purchase date, which prices the **remaining lots** reconciled from the account's Solana history. |
| `/onchain/wallets/{address}/pnl?networks=solana` | A coverage check only. It is never used as the cost basis. |
| `/coins/solana/market_chart/range`, `/onchain/networks/solana/pools/{pool}/ohlcv/day` | Dated SOL conversion and pool context in Devnet program-sale reports only (appendix). Mainnet exit records are in lamports. |

The three kinds of cost basis are shown apart and never merged. A buy into one account never supplies another account's cost. Missing history shows as unknown, never as zero.

**What is stored.** In the bid check and the Mainnet sell path, CoinGecko values appear on screen only. They are not in the hashed evidence, the memo, the exit exports or the record saved for recovery. Three exceptions:
- The three recorded examples carry a dated CoinGecko read from 12 Dec in the source code.
- The Live scan's own evidence record includes CoinGecko-derived checks. It is held in memory for the mint feed, for up to 10 minutes.
- The Devnet program path (appendix) hashes and anchors evidence that includes provider inputs.

Without a key, token data falls back to public [GeckoTerminal](https://www.geckoterminal.com/), and the app credits it by name.

## How Solana is used

- Reads token accounts and raw balances under both the SPL Token and Token-2022 programs, with exact mint and account identity.
- Simulates the holder's own unsigned Jupiter transaction on mainnet before any approval.
- Mainnet sell: the holder signs two transactions with a Wallet Standard browser wallet. The first is the Jupiter swap. The second closes the empty token account and writes a Memo program receipt: `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`. No wallet has yet been tested end to end by a person.
- Receipt lookup starts from the close signature. It rereads the memo, the close and the referenced swap at finalized commitment. Then it reports the wallet's observed SOL change in each transaction and the net change across both.

## Others in this space

Several tools already sell small balances instead of burning them. The rules below are summarised from pinned code or the products' own docs. [Sources and dates](docs/BURN_RULES.md)

- **Sol Incinerator** has a burn tool and a separate Tax Loss Harvester. The harvester buys eligible assets for one lamport each and has a v2 batch sale API.
- **Pristine** builds Jupiter sales with the owner as taker, above a 20,000-lamport gross floor, and simulates them.
- **TailSweep** quotes selected small balances through Jupiter, with a 100,000-lamport gross floor and CoinGecko data.
- **SOLTidy** quotes full balances through Jupiter and hides outputs below 25,000 lamports, which its home cleanup offers to burn. Its Sell Dust tool shows estimated net proceeds and simulates the sale and close together.
- **last-call** and **sol-cleanup** classify balances for burn from reserves under $500, or liquidity under $1,000 or value under $0.10.

Last Bid compares sell against burn per exact balance, counting only the fees the holder pays. It shows the break-even and simulates the sale, all without a wallet. Its receipt can be reopened from one signature.

## Evidence and limits

**11 Dec execution study** ([report](census/EXECUTION.md) · [rows](census/execution-check-2026-12-11.json)). On 11 Dec we rechecked 234 balances from four selected public wallets. 225 amounts still matched, and 222 of those produced clean unsigned simulations. 40 of the 222 had been quoted under $0.10 on 10 Dec. Of those, 26 beat Jupiter's reported swap fees and 14 fell short. The 26 added up to 10,306,615 lamports and the 14 to −645,679. No trades were sent in this study. Limits:
- The wallets were deliberately selected, so the study is not a prevalence sample.
- "Beat the fees" means quoted output minus reported swap fees. Close and burn costs are not included.
- That run did not check signer count or the source account's end state. The current check does both.

**Recorded examples** ([source rows](census/execution-check-2026-12-11.json), [model](web/ui/model.ts)). The +41,544 and −6,663 lamport figures are estimated margins: the 11 Dec quoted output minus Jupiter's reported swap fees. They are not payouts. WarHound's bid is the largest of these three examples, not of the study.

**Holdout comparison** ([protocol](docs/proof/comparison.md)). The protocol was written and committed before any holdout observation. It compares the full rule with simpler gross floors and fee rules, on up to five independent consenting holders. Recruitment runs until 14 Dec 08:00 UTC. <!-- STUDY-RESULTS --> The study has not run yet, so there are no results to report.

**Earlier five-wallet gate** ([report](census/REPORT.md)). The result is INCONCLUSIVE. It is kept for the record, and it does not support any claim here.

## Built during Long Tail

The repository's first commit is dated 9 Dec 2026, inside the hackathon window. <!-- OWNER-CONFIRM: no earlier project or code was reused --> Everything below was built in this repository:
- the bid check, simulation and verdicts;
- the CoinGecko market mark and cost basis;
- the sell-and-close receipt with resume after reload;
- the receipt reader and exports;
- the studies.

## Run it locally

Use Node 24.10 or later and npm. From the repository root:

```sh
npm run setup
npm run dev:web
```

In Windows PowerShell, use `npm.cmd run setup` and `npm.cmd run dev:web` if execution policy blocks the npm shim. Open [localhost:3000](http://localhost:3000).

- **`dev:web` strips every provider key.** Example mode and the wallet-free check work. Without a CoinGecko key the bid's dollar value shows as unknown and market data comes from public GeckoTerminal.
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

On 12 Dec at commit `7caffbe`:
- `npm test` passed 112 of 112.
- `npm --prefix web test` passed 98 of 98.

`npm run test:ci` also builds the web app and runs a loopback HTTP smoke. The browser smoke (`web/tests/browser-smoke.cjs`) covers these cases against a running server:
- cold entry, keyboard use and a 375 px layout;
- provider failure;
- that the wallet-free check never offers a signing button.

## Appendix: Devnet program

An earlier design used an Anchor vault program. It sits outside the judged flow:
- It is deployed on Devnet only, at [`8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB`](https://explorer.solana.com/address/8ySp7EjBYBpbpNV1LcLgBXJTkcbXCKdnvSGXpGCSZjwB?cluster=devnet), for test fixtures.
- It uses a server evidence signer.
- It is not deployed on mainnet.

[On-chain build and tests](onchain/README.md) · [Local validator stack](docs/local-stack.md) · [Windows and WSL](docs/windows-local.md) · [Architecture](docs/architecture.md) · [Evidence specification](docs/EVIDENCE_SPEC.md) · [Report method](docs/reporting.md)

Not tax advice. Records are documentation only.
