# Last Bid - demo video recording plan

**Title:** The wallet gained SOL. Why did Last Bid say burn?

**Length:** 135 seconds (2:15). The listing caps the video at 3:00, hosted on YouTube, Loom or X and viewable by anyone with the link.

**The one sentence to remember:** A wallet gain is not always a good sale.

**Style:** the real app, the owner's own voice, deliberate cursor movement, readable text, subtitles. No long introduction, stock animation, architecture slide or general talk about crypto. Hard cuts. No zoom while text is being read.

## Numbers the script uses (recorded 13 December 2026)

All come from the stored recording in `web/ui/recorded-check.json`, shown by **Try a real example**. If the file changes, re-read these from the screen before recording.

| Fact | Value on screen |
| --- | --- |
| Scope | 8 of 6,280 token accounts loaded, one public wallet, nothing sold |
| Balances with no reported price | 7 (all 7 also had a buyer) |
| Clear benefit from selling | 4 |
| Selling not ahead | 3 (uncertain: 0) |
| Estimated total | 0.011497297 SOL, about $0.66 at the stored rate of $57.35 per SOL |
| Largest | UpsidedownAnsem, +0.010070373 SOL, about +$0.58, 87.6% of the total |
| "Small markets (under $500 in pools)" | 2 balances. Headline: "Of 2 balances with under $500 in indexed pools, 1 was worth a second look." (Stockcat, +$0.05) |
| Wallet-wide deposits (measured 14 Dec) | 9.54934083 SOL in token-account deposits, 4.685379555 SOL above today's minimum |
| Shown minimum difference | $0.10 keeps 1 and hides 3. $1 keeps 0 |

## Script

### 0-10 s: the problem

**Screen:** the first screen, cursor still. The recorded teaser reads "7 tokens had no reported price. 4 still showed a clear benefit from selling."

**Voice:** "Imagine you're cleaning up an old Solana wallet. You find seven tokens with no reported price. Would you throw them away?" (pause) "I checked what someone would still bid for them."

### 10-23 s: the product

**Screen:** the address field and **Check** button, then press **Try a real example**. The tag reads "Recorded check - 13 December 2026 - 8 of 6,280 accounts loaded - Nothing sold".

**Voice:** "This is Last Bid. Paste a public wallet address and it checks the balances you're thinking of removing. You don't need to connect a wallet or sign anything."

### 23-42 s: the moment

**Screen:** the headline "4 balances were worth a second look." and "about $0.66 more than burning". Then the leader card, UpsidedownAnsem, with "CoinGecko had no reported token price. A buyer was available for the whole balance." Hold.

**Voice:** "All seven had a buyer. Selling four of them was estimated to leave the holder about sixty-six cents better off than burning. One account was almost ninety percent of that. CoinGecko had no price for it. Someone was still willing to pay for the whole balance."

### 42-60 s: why CoinGecko matters

**Screen:** click **Small markets (under $500 in pools)**. The headline changes to 2 balances, 1 worth a second look. Click **All with a buyer** and return to the leader. Point to the CoinGecko line in its reason.

**Voice:** "CoinGecko shows where the market has no price, where pools are small and where a price disagrees with an offer. Looking only at the smallest markets would have missed the biggest result here."

### 60-78 s: why the answer can be trusted

**Screen:** open **How this was counted**, then the group "3 results where selling wasn't ahead". Press **Show**.

**Voice:** "Last Bid gets an offer for the exact amount, simulates the transaction on Solana and compares the cost of both choices. You get the account deposit back either way, so it is kept separate. Three of these results were not ahead of burning, and they're left out of the total."

### 78-93 s: the BUAD reversal (15 seconds)

**Screen:** stay on **All with a buyer**. Show **The Bull Toad (BUAD)** under **3 results where selling wasn't ahead**. Hold the burn verdict. Cut to a large, three-line overlay using the [recorded simulation](../web/ui/recorded-check.json), not a mock confirmation:

| Time | Overlay (lamports) |
| --- | --- |
| 78-82 s | Simulated wallet change: +1,202,085 |
| 82-87 s | Less independent pump.fun refund: 1,346,200 |
| 87-93 s | Sale alone: −144,115 · Burning came out ahead |

**Voice:** "Look at BUAD. The wallet gained SOL, but a separate refund hid a loss. We simulated that refund without a trade. Take it out and burning beats selling."

**Direction:** mark the overlay "Simulation · 13 Dec". For the separate close, use a small inset from the [proof script](../scripts/verify-proof.mjs) labeled "14 Dec · no trade · 1,346,200 gross, 1,341,200 after fees". Crop to the actual output and keep it legible. Do not show a reclaim button or claim a live withdrawal. The pump.fun refund and token deposit are different.

### 93-103 s: keep the token, reclaim the surplus (10 seconds)

**Screen:** scroll back to the line "Wallet-wide deposits, measured 14 Dec 2026" in the recorded example, then the "Keep it and reclaim the surplus" line under the leader.

**Voice:** "There's a third answer. Older accounts hold more SOL than today's minimum. You can take that surplus back and keep the token. For this wallet that's 4.68 SOL, measured, not withdrawn."

**Direction:** do not show or imply a completed reclaim. Nothing was withdrawn.

### 103-124 s: real execution (choose one version)

**Version A: only after a real, owner-controlled sale has succeeded.**

**Screen:** a clearly identified live example in the owner's own wallet. Press **Review this balance**, connect, read the explanation screen (burn and sell side by side), press **Review sale in my wallet**, approve the swap and the receipt in the wallet. Cut the confirmation wait and caption "Waited N s, cut". Then in a signed-out browser with no wallet, paste the receipt signature into **Find a completed sale** and show what was received, the fees and the deposit.

**Voice:** "Here I'm checking a balance in my own wallet. I read the current offer and approve the transaction myself. The sale has confirmed. Last Bid records what actually happened, and I can reopen the receipt in another browser without connecting a wallet."

Do not imply this sale belongs to the recorded public wallet. Use only a sale the owner meant to make.

**Version B: no real sale has been completed.**

**Screen:** a fresh live check. Paste the demo address (<!-- DEMO-ADDRESS -->), press **Check**, let results arrive (cut the wait and caption the real elapsed time), and open one result. Show the live timestamp, the simulation line and "Nothing was signed or sent". Do not show the sale or receipt screens. If a fixture screen appears, caption it 'Fixture, not a real sale'.

**Voice:** "Here's a fresh live check. Last Bid reads the actual account and simulates the proposed sale without asking for a signature. You can inspect the result and decide whether to go further. This check didn't move any funds."

If a real sale is still pending when you record, say nothing that implies one happened. <!-- REAL-SALE -->

### 124-135 s: close

**Screen:** back to the recorded leader and the first screen, then the end card.

**Voice:** "Know what the buyer pays. Before you burn, check the last bid."

**End card (hold 5 s):**

```text
Last Bid
lastbid.gudman.xyz
Powered by CoinGecko API
Built on Solana
```

## Recording rules

- Use the real interface for every claim. Keep the recorded observation visibly dated (13 December 2026).
- Include a fresh live check somewhere in the recording.
- Say the scope: one public wallet, 8 of 6,280 accounts. Do not call it representative.
- Do not claim anyone lost or recovered $0.66. Nothing was sold.
- No simulated confirmation presented as a completed transaction.
- Show CoinGecko attribution on every results screen shown.
- Never show a seed phrase, key, `.env` file or a terminal holding keys. Never show any other wallet from the census or probe files. The recorded public wallet may appear only in its shortened form (Be24Gb…ZnRR6).
- Without a key, the app falls back to GeckoTerminal for token data. For the video use the keyed run (`web/.env.local` with `COINGECKO_API_KEY`, then `npm --prefix web run dev`) so CoinGecko data is on screen. The recorded example needs no key.

## Technical

| Field | Decision |
| --- | --- |
| Output | 1920x1080, 30 fps, H.264 High, yuv420p, CRF 18, +faststart, AAC 48 kHz. Loudness -14 LUFS, peaks -1 dBTP |
| Capture | OBS, one browser window at 1920x1080 and 100% zoom, fresh profile with no extensions or personal tabs. A separate profile with a wallet only for Version A |
| Narration | About 150 words a minute. No music louder than -24 LUFS under it, none over the key figures |
| Captions | Subtitles on. Caption every cut wait with its real duration |

## Before upload

- Check duration (target 2:15, never above 2:50) and readability at 0:20 (recorded tag), 0:50 (market question), 1:30 (BUAD arithmetic) 1:40 (wallet-wide surplus) and 2:12 (end card URL).
- Check no key, private address or personal tab is in any frame.
- Upload, set the link so anyone can view it, open it in a signed-out browser and confirm the duration.
- Paste the link into `<!-- VIDEO-URL -->` in `README.md` and `docs/SUBMISSION.md`. For Version A, replace the `<!-- REAL-SALE -->` lines in `README.md`, `docs/SUBMISSION.md` and `docs/X_THREAD.md` with the sale and receipt links.
