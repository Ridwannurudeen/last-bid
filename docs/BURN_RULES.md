# How wallet cleaners decide a token is dead

Checked December 11, 2026, against code at the pinned commits below. Both open-source cleaners that apply a numeric rule decide "dead" from CoinGecko price, value or liquidity. Neither asks the exact-balance sale route before choosing the burn. [Raw audit with every row and source](research/burn-rule-audit-raw.md)

| Cleaner | Burns when | Asks for a sale route before burning? |
| --- | --- | --- |
| [last-call](https://github.com/LeonardoRyuta/last-call/blob/6468c47/src/core/analyze.ts#L182) @`6468c47` | No price, no reserve, or pool reserve under **$500** (`constants.ts:27`) | A route test exists (`analyze.ts:183`), but the app passes an empty map to it (`Results.tsx:37`). The live rule is the reserve test. |
| [sol-cleanup](https://github.com/spacesudo/sol-cleanup/blob/40b963e/backend/src/sol_cleanup/classify.py#L39-L52) @`40b963e` | Honeypot flag, no price, liquidity under **$1,000**, or holding value under **$0.10**, "less than a swap fee" (`config.py:20-21`) | No. A Jupiter quote is requested only for tokens already classified sellable. |
| [Sol Incinerator](https://docs.sol-incinerator.com/tool-guide/tokens) | Whatever the user selects. Frozen tokens are excluded. | No route check in the documented burn flow. |
| [lyric777/solana-dust-cleaner](https://github.com/lyric777/solana-dust-cleaner) @`fba5c86` | Any balance above zero (`main.rs:108`) | No. |

Last Bid inverts that order. It asks Jupiter for the exact full balance with the holder as taker and simulates the transaction first. Only then does it show selling against burning. The [execution check](../census/EXECUTION.md) found the gap is real:
- 222 of 225 unchanged balances executed in simulation.
- 26 executable balances quoted under $0.10 still returned more SOL than the swap's reported fees, 0.0103 SOL in total.

If a cleaner's value estimate matched the quote, a value-under-$0.10 rule would burn those 26 balances. Reported swap fees started at 5,048 lamports.

Both hackathon repositories were created on December 8 and 9, 2026, and may change. Re-check the pinned lines before citing them. Phantom, Solflare, Purge, haul and longtail could not be verified from a primary source and are left out.
