# Last Bid - demo video recording plan

**Title:** The wallet gained SOL. Why did Last Bid say burn?

**Length:** 150 seconds (2:30). The listing caps the video at 3:00, hosted on YouTube, Loom or X and viewable by anyone with the link.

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

The real sale (Version A) uses these figures, finalized on Solana mainnet on 14 December 2026 and read from the receipt lookup:

| Fact | Value |
| --- | --- |
| Token sold | deBridge, full balance 22.308083, 14:25 UTC, Jupiter Swap v2 routed via DFlow, owner's own wallet |
| Estimate before the sale | selling 0.005331805 SOL ahead of burning (about $0.31) |
| Received | 0.005338698 SOL |
| Fees | -0.000086895 SOL |
| Deposit returned | 0.00203928 SOL |
| Total wallet change | +0.007291083 SOL |
| Receipt lookup | https://lastbid.gudman.xyz/receipts?signature=ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba |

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

### 103-124 s: real execution (Version A, the real sale)

**Screen:** caption "Real mainnet sale, owner's own wallet, 14 Dec 2026, one small sale". In a signed-out browser with no wallet, open **Receipts**, paste the receipt signature (`ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba`) into **Find a completed sale** and show what was received (0.005338698 SOL), the fees (-0.000086895 SOL), the deposit returned (0.00203928 SOL) and the total wallet change (+0.007291083 SOL). Then show the sale and receipt transactions in the Solana Explorer for two seconds each.

**Voice:** "This one is real. On the fourteenth of December I sold my own leftover deBridge balance through Jupiter on mainnet. Last Bid estimated about thirty cents ahead of burning. The receipt shows what actually happened, and anyone can reopen it without connecting a wallet. It's one small sale, not a market-wide result."

**Direction:** do not imply this sale belongs to the recorded public wallet. Do not present it as more than one owner-run sale. The fresh-sale wait does not need to be recorded; the sale already finalized.

**Version B (fallback, not used now that a real sale exists):** a fresh live check of the demo address (<!-- DEMO-ADDRESS -->) with the simulation line and "Nothing was signed or sent". Do not show fixture screens as a sale.

### 124-139 s: holder pilot (15 seconds)

**Screen:** the results in [docs/proof/pilot-v2-results.md](proof/pilot-v2-results.md): Last Bid's view 4/5 correct, plain bid 1/5.

**Voice:** "We also tested it with five Solana holders on two cases where burning was right. With the plain bid, one of five chose burn. With Last Bid's view, four of five did. Five people is a small sample."

### 139-150 s: close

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
- Include a fresh live check somewhere in the recording. In Version A the signed-out receipt lookup of the real sale counts.
- Say the scope: one public wallet, 8 of 6,280 accounts. Do not call it representative.
- Do not claim anyone lost or recovered $0.66. Nothing was sold in the recorded public wallet.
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

- Check duration (target 2:30, never above 2:50) and readability at 0:20 (recorded tag), 0:50 (market question), 1:30 (BUAD arithmetic) 1:40 (wallet-wide surplus), 1:50 (real receipt) and 2:27 (end card URL).
- Check no key, private address or personal tab is in any frame.
- Upload, set the link so anyone can view it, open it in a signed-out browser and confirm the duration.
- Paste the link into `<!-- VIDEO-URL -->` in `README.md` and `docs/SUBMISSION.md`. The sale and receipt links are already in `README.md`, `docs/SUBMISSION.md` and `docs/X_THREAD.md`.
