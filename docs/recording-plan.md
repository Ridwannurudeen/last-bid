# Last Bid - final demo video recording plan

**Title:** Check before you clean a Solana wallet

**Target length:** 2:35 (155 seconds; hard cap <= 2:45, listing cap 3:00). Hosted on YouTube, Loom, or X, viewable by anyone with the link.

**Lead line:** "Check before you clean a Solana wallet, and get disposal records automatically."

**Style:** Live app (`https://lastbid.gudman.xyz`), owner's voice, 1920x1080 at 100% zoom, signed-out browser profile with no extensions or personal tabs. Deliberate cursor movement, readable text, subtitles on. No long intro, no stock animation, no architecture slides.

## Verified numbers on screen

- **Recorded example wallet (`/check?example=1`, 13 Dec 2026 replay):** 8 of 6,280 accounts loaded; 7 balances with no reported CoinGecko price; 4 beat burning by `0.011497297 SOL` (~`$0.66` at `$57.35/SOL`); UpsidedownAnsem is `+0.010070373 SOL` (`+$0.58`, `87.6%`). **Small markets (under $500 in pools)** narrows 7 balances to 2 (1 worth a second look).
- **Wallet-wide surplus (`recorded example wallet`, measured 14 Dec 2026):** `4.685 SOL` (~`$269` at the stored rate) across 6,280 surplus accounts out of 6,342, before fees, without burning.
- **BUAD proof case (recorded simulation, 13 Dec 2026):** Whole-wallet change `+1,202,085` lamports; independent pump.fun volume-account refund `1,346,200` lamports (available without a trade); sale alone `−144,115` lamports (`burn` wins).
- **Holder pilot (pre-registered, 14 Dec 2026):** 5 Solana holders on two burn cases: `1 of 5` chose burn from plain bid/fees/simulation; `4 of 5` chose burn with Last Bid's view (`docs/proof/pilot-v2-results.md`).
- **Real mainnet sale (owner's own wallet, 14 Dec 2026):** deBridge (`22.308083`), `0.005338698 SOL` received, `0.000086895 SOL` fees, `0.00203928 SOL` deposit returned, `+0.007291083 SOL` total wallet change. Receipt: `ZGA7yXgze2vwooDDTTr7s1kHdc197ZBGYZNtH8hS7KQuvkJhkAm1GGLo3j9SH8TP1jYYF3FhFYfUR9ByfVu5fba`.

## Beat-by-beat script (2:35)

### 1. Hook (0:00–0:20)
- **Screen / URL:** `https://lastbid.gudman.xyz/`
- **Clicks:** Keep cursor still on the hero and stakes card (`WHAT IS AT STAKE`), then click **Try a real example** at 0:18.
- **Voiceover:** "Check before you clean a Solana wallet, and get disposal records automatically. People lose money three ways when cleaning a wallet: burning tokens that still have buyers, taking sales that lose after fees, or burning just to get a deposit back. Paste any public address—no wallet connection needed."
- **On-screen caption:** `No wallet connected · Sell, burn, or reclaim surplus · Automatic disposal records`

### 2. CoinGecko discovery & row badges (0:20–0:55)
- **Screen / URL:** `https://lastbid.gudman.xyz/check?example=1`
- **Clicks:** Hold on `Recorded check · 13 December 2026 · 8 of 6,280 accounts loaded · Nothing sold` and the leader card (**UpsidedownAnsem**, badge `coingecko: unpriced · Jupiter: +$0.58`). Click **Small markets (under $500 in pools)** (7 narrows to 2). Click **All with a buyer** to return.
- **Voiceover:** "In this recorded example wallet, CoinGecko had no reported price for seven tokens, so a blind burn rule would throw them away. Last Bid checked live Jupiter bids on the exact balances—four beat burning. Toggle Small markets, and CoinGecko filters the list down to two small-pool tokens. Every row shows CoinGecko's market view right beside Jupiter's live offer."
- **On-screen caption:** `Recorded example wallet (13 Dec 2026) · 7 unpriced tokens → 4 beat burning · Small markets: 7 → 2`

### 3. Refund trap & holder pilot (0:55–1:20)
- **Screen / URL:** `https://lastbid.gudman.xyz/check?example=1` → scroll to **3 results where selling wasn't ahead**, then cut briefly to `/` **HOLDER PILOT** section (or `docs/proof/pilot-v2-results.md`).
- **Clicks:** Click **Show** on **3 results where selling wasn't ahead**, hover **The Bull Toad (BUAD)**, then cut to the `4 of 5` vs `1 of 5` pilot numbers.
- **Voiceover:** "Sometimes selling looks profitable only because an unrelated refund landed in the same transaction. On BUAD, stripping out a separate pump.fun refund flips the sale to a loss, so burning wins. When we tested five Solana holders on two refund traps, only one of five caught it from a plain quote—four of five got it right with Last Bid."
- **On-screen caption:** `BUAD: unrelated refund stripped → burn wins · Holder pilot: 4/5 vs 1/5 (small sample, n=5)`

### 4. Keep & reclaim surplus (1:20–1:40)
- **Screen / URL:** `https://lastbid.gudman.xyz/check?example=1` (scroll to **Wallet-wide deposits, measured 14 Dec 2026**).
- **Clicks:** Highlight the `4.685 SOL` (~`$269`) surplus line. *(Include real reclaim tx beat **only if the owner's real reclaim tx exists** before recording; otherwise stay on the measured example.)*
- **Voiceover (default fallback):** "Older Solana token accounts also hold extra SOL above today's minimum. In the recorded example wallet, that is 4.685 SOL—about 269 dollars at the stored rate—recoverable in simulated batches while keeping every token."
- **Voiceover (if owner's real reclaim tx exists):** "Older Solana token accounts also hold extra SOL above today's minimum—4.685 SOL in the recorded example wallet—and here is a real surplus reclaim on mainnet, keeping the tokens intact."
- **On-screen caption (fallback):** `Recorded example wallet: 4.685 SOL (~$269) surplus measured · Simulated batches, not withdrawn`
- **On-screen caption (if real reclaim tx exists):** `4.685 SOL (~$269) in recorded example · Real mainnet reclaim verified`

### 5. Live mainnet proof & 2026 year-end packet (1:40–2:25)
- **Screen / URL:** `https://lastbid.gudman.xyz/receipts` (signed-out browser).
- **Clicks:**
  1. Under **YEAR-END PACKET**, click **Load real 2026 mainnet packet**.
  2. Switch **Currency** between `USD`, `EUR`, and `GBP` to show CoinGecko settlement prices.
  3. Check **Use CoinGecko wallet-estimate basis where available (labelled "estimate")**, or type a sample browser-only cost basis in **Your basis (browser-only)** and click **Recalculate with entered basis**.
  4. Click **Form 8949-style worksheet PDF** (or CSV) and show the generated file briefly.
  *(Include a real burn-with-memo row **only if the owner's real burn/reclaim tx exists**; otherwise show the real 14 Dec 2026 deBridge mainnet sale.)*
- **Voiceover (default fallback):** "Here is live mainnet proof in a signed-out browser. One click loads the real 2026 mainnet packet—starting with our verified deBridge sale on mainnet. CoinGecko prices proceeds, fees, and returned deposits separately in dollars, euros, or pounds. You can opt into CoinGecko wallet-estimate basis or enter your own in the browser, then export a Form 8949-style worksheet for your tax adviser."
- **Voiceover (if owner's real burn tx exists):** "...loading both the verified deBridge mainnet sale and the real burn-and-close memo receipt in one 2026 packet..."
- **On-screen caption:** `Signed-out live check · Real 2026 mainnet packet · CoinGecko USD/EUR/GBP · Worksheet for your tax adviser, not tax advice`

### 6. Close (2:25–2:35)
- **Screen / URL:** Return to `https://lastbid.gudman.xyz/` or static end card (hold 5 s).
- **Clicks:** None.
- **Voiceover:** "Check before you clean a Solana wallet, and get disposal records automatically. Try Last Bid live at lastbid.gudman.xyz."
- **On-screen caption:** `lastbid.gudman.xyz · github.com/Ridwannurudeen/last-bid · Powered by CoinGecko API · Built on Solana`

## Recording rules & pre-upload check
- Never show `.env`, API keys, private addresses, or personal browser tabs. Shorten the recorded public wallet to `Be24Gb…ZnRR6`.
- Keep CoinGecko attribution visible on every results/receipts screen and export.
- Verify duration is `<= 2:45`, open the uploaded link in a signed-out browser, and paste it into `<!-- VIDEO-URL -->` in `README.md` and `docs/SUBMISSION.md`.
