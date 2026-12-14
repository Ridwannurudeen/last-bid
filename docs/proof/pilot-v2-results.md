# Holder pilot, protocol v2: results (14 Dec 2026)

A small, pre-registered pilot with five Solana holders. It is a usability check and a look at real wallets, not statistical proof.

## Registration

- [Protocol v2](comparison.md) was committed and pushed as `cd7c9e412a90b20dd8eb21e32839996b2023717b` at 12:25:29 UTC on 14 Dec, before anyone enrolled. The protocol file's SHA-256 is `30393107ea8fb1c608f8eea2c5be7e2cfe723a3dee5698d4a8bb7fe25522cead`.
- Protocol v1 (`95328bd`, 12 Dec) closed at 08:00 UTC on 14 Dec with zero holders enrolled. Under its own rule it is reported as zero enrolment and was never run. v2 kept every v1 rule and changed only the deadlines.

## Who took part

- Five adults, each the sole controller of a Solana wallet. They were invited one-to-one on WhatsApp with the same neutral text, and the first five to consent were enrolled. They consented between 12:45 and 13:04 UTC.
- Three are strangers to the builder and two are people the builder knows. Nobody was screened by holdings.
- The roster was frozen at 13:07:49 UTC. No enrolled wallet is the builder's or comes from an earlier study.
- Wallet addresses, consent records and per-row observations stay private. Answers are recorded without names.

## Part 1: holders' own wallets (automated, read-only)

The [runner](../../scripts/execution-check.ts) read all five wallets at 13:16 UTC. Nothing was signed or sent.

| Token accounts sampled | Not supported (Token-2022 or frozen) | Jupiter returned no quote | Had a bid |
| --- | --- | --- | --- |
| 19 | 4 | 13 | 2 |

- For 13 accounts, Jupiter returned a generic `Failed to get quotes` error. Our [earlier diagnostic](../seasoned-wallet-diagnostic.md) notes that this error is not proof that no route exists.
- Of the two accounts with a bid:
  - **one was worth selling:** a bid of 15,692,095 lamports (0.0157 SOL) against 17,647 lamports of holder fees. Every baseline rule says sell. Selling and then closing the empty account came to +17,157,146 lamports for the holder, against +1,483,440 for burning and closing.
  - **one was not:** a bid of 791 lamports against 12,553 lamports of fees. Every baseline rule says burn.
- **No row produced a numeric comparison.** For both accounts with a bid, the full comparison abstained: the runner could not read the source account's state from the burn simulation. The holder's lamport changes (+749,475 and +1,483,440) suggest the burns and closes succeeded, so this is probably a runner parsing bug. The protocol forbids retries, so these rows stand as they are.

## Part 2: walkthroughs (one voice call each)

**Cases.** Two cases with matched answers were taken from the [recorded check](../../web/ui/recorded-check.json) and locked before any call. Both are refund traps where the correct answer is **burn**:

| Case | Bid | Holder fees | Sale vs burn | Unrelated refund in the simulated wallet change |
| --- | --- | --- | --- | --- |
| A: The Bull Toad | 2,758 | 5,248 | −144,115 | 1,346,200 (pump.fun, claimable without selling) |
| B: wifbiketyson | 95 | 5,283 | −5,188 | 682,375 (separate account) |

All amounts are in lamports.

**Views.**
- **Plain:** the bid, the fees, bid minus fees and "sale simulation passed". These are the inputs of a fee-sign-plus-simulation rule.
- **Last Bid:** the live result row, which gives the verdict, the reason and the refund line.

The order was counterbalanced. Positions 1, 3 and 5 saw the plain view on A and the Last Bid view on B; positions 2 and 4 saw the reverse. Each holder had 60 seconds per picture and was timed with a phone stopwatch.

| Holder | "Usually sell or burn?" | Plain view | Last Bid view | Found their reason again after 5 minutes |
| --- | --- | --- | --- | --- |
| 1 | sell | A: sell (10 s) | B: **burn** (3 s) | yes |
| 2 | burn | B: sell (2 s) | A: sell (5 s) | yes |
| 3 | sell | A: **burn** (2 s) | B: **burn** (2 s) | yes |
| 4 | sell | B: sell (2 s) | A: **burn** (2 s) | yes |
| 5 | sell | A: sell (2 s) | B: **burn** (2 s) | yes |

- **Correct (burn): plain view 1 of 5, Last Bid view 4 of 5.**
- Three holders improved with the Last Bid view, one was correct with both views, one was wrong with both, and nobody did better with the plain view.
- Before seeing anything, four of five said they would usually sell a leftover token.
- In the recall question, two holders pointed to the line saying CoinGecko had no reported price, and the others pointed to the bid, fees or balance lines.

## Limits

- **Five people is a small sample.** The paired result (3 improved, 0 got worse) has an exact McNemar p of 0.25. It is directional, not statistically significant.
- **Both cases had the answer "burn",** and only the Last Bid view states a verdict. A sceptic can read the result as people repeating the verdict. That gap is the point: wallets today show raw numbers and "simulation passed", not a burn-versus-sell answer. Separating the verdict from comprehension would need mixed sell and burn cases.
- **The recall answers show where people found their reasons, not that they understood the refund arithmetic.**
- **Most answers came within about 2 seconds,** timed by hand.
- **The cases came from the builder's recorded wallet, not the holders' own wallets.**
- **The builder ran the calls.** Two of the five know the builder.
- **Deviations:**
  - The builder sent voice notes introducing the request to holder 1 before the invitation.
  - The private holder list from the earliest 10 Dec probe was lost, so those wallets were excluded by the other recorded lists only.
  - Consent times have minute precision.
  - Holder 1 was asked one follow-up on the recall question.
