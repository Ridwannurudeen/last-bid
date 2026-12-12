# Last Bid · demo video recording plan

**Target 2:40. The listing caps the video at 3:00**, hosted on YouTube, Loom or X and viewable by anyone with the link. The 20-second margin absorbs pacing. Record the real app at `localhost:3000`, in the owner's own voice. Every shot below works without a real sale. One optional insert replaces shot 6 when a sale exists. It replaces that shot and does not add time.

## Brief

| Field | Decision |
| --- | --- |
| Goal | A judge understands in the first 40 seconds what Last Bid answers. By the end they have seen a live, wallet-free check and know exactly what is proven and what is not. |
| Viewer | A Long Tail judge, possibly new to Solana dust and cleaners |
| Opening line | "Would this bid cover the fees?" (the app's own heading) |
| Closing action | Try the live app. Show its URL and the repository URL. |
| Output | 1920×1080, 30 fps, H.264 High, yuv420p, CRF 18, +faststart, AAC 48 kHz. Loudness −14 LUFS, peaks −1 dBTP. |
| Capture | OBS, display capture of one browser window at 1920×1080 and 100% zoom. Use a fresh browser profile: no extensions, bookmarks bar hidden, no personal tabs. Use a separate profile with a wallet only for the optional insert. |
| App config | Copy `.env.example` to `web/.env.local` with `COINGECKO_API_KEY` set, then run `npm --prefix web run dev`. `npm run dev:web` strips keys; the check still runs, but the video should show CoinGecko data, so use the keyed run. Never show `.env.local`, a terminal holding keys, or a key in the network panel. |
| Address | The owner's own public wallet, or another holder who has agreed in writing: <!-- DEMO-ADDRESS -->. Never show a wallet from the census or probe files. |
| Motion | Plain screen recording. Hard cuts. Zoom-ins are a 1.00→1.15 scale over 12 frames, ease-out cubic, held still while the viewer reads. No zoom while text is being read. |
| Banned | Spinners on screen longer than 1 s (cut them, and caption the cut). Invented numbers. Implying a real sale happened. Naming a wallet brand as supported. Grant or funding asks. Em dashes in captions. Music over narration louder than −24 LUFS. |
| QA | Before export, check three stills: 0:20 (pair readable), 1:20 (preview verdict readable), 2:35 (URLs readable). Run ffprobe for duration ≤ 2:50, and play the upload signed out. |

## Shot list

Times are global. Narration runs about 355 words at about 150 words a minute. Read it aloud once with a timer before recording, and cut words rather than speed up.

| # | Time | On screen (event, then result, then hold) | Narration | Capture |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:12 | Landing page, cursor still. At 0:04, click **See three real examples**. At 0:06, the heading **"Would this bid cover the fees?"** appears. Hold. | "Wallet cleaners burn Solana tokens they call dead. Last Bid asks a simpler question first. Would this bid cover the fees?" | Full window. |
| 2 | 0:12–0:38 | At 0:12, zoom onto the Solana Inu card ("Yes, by 41,544 lamports"). Hold 6 s. At 0:20, pan to Super Inu Protocol ("No, short by 6,663 lamports"). Hold 6 s. At 0:30, zoom out to both break-even lines and the "Recorded 10–11 Dec · unsigned" label. | "Two balances from one public wallet. Both worth under a cent. CoinGecko showed no price for either on the twelfth, so a rule that burns anything without a price would burn both. But on the eleventh, Solana Inu's quote beat Jupiter's reported swap fees by about forty-one thousand lamports. Super Inu fell short. The break-even line says how much hidden cost would flip each one." | Zoomed crops of each card, plus the method note under the pair. |
| 3 | 0:38–0:52 | At 0:38, scroll to the dashed **WarHound** control card. Zoom to "Not answered: this attempt failed simulation". Hold. | "The control is WarHound. It had the biggest bid of the three, and CoinGecko showed real reserves on the twelfth. Its sale on the eleventh failed simulation. A quote is not a sale. So Last Bid simulates first." | WarHound card. |
| 4 | 0:52–1:28 | At 0:52, click **Live scan** and paste the demo address. At 0:56, press scan. **Cut the wait** and caption it "Scan: about 12 s, cut". The holdings list appears. At 1:02, expand a holding with a Jupiter bid. At 1:05, press **Check the last bid (no wallet)**. **Cut the wait** and caption it. The panel appears with **Quote**, **Simulation** and **Missing evidence**, the comparison rows, Keep and the verdict sentence. Zoom on the verdict. Hold 6 s. | "Now a live wallet. No wallet connection, just a public address. I pick a holding and check the last bid. The server asks Jupiter for the exact balance, with this address as the taker, and simulates the sale. It counts only the fees the holder pays, and compares selling and closing the account against burning and closing it. The answer is sell, burn, tie, depends on the fill, or can't say. Nothing here can be signed." | The full panel, then a crop of the verdict sentence and the "Simulation" section. Read the live numbers on screen; never quote the recorded ones here. |
| 5 | 1:28–1:55 | At 1:28, point at the **Market view** line in the same panel (for example "A cleaner that burns tokens with no price or under $500 of reserves would burn this one"). At 1:36, press **Compare the market mark and cost basis**, cut the wait, then zoom on the mark against the bid and on the three cost-basis rows. At 1:50, hold on the credit line "Token data by CoinGecko API … Shown only: not saved, stored or exported." | "CoinGecko's on-chain data sits next to the bid. It shows where a market-data rule would call this balance dead, and the bid says otherwise. It also gives the cost basis, three ways, kept apart: a wallet estimate, a confirmed buy into this account, and the lots still held. Missing history stays unknown. These values are shown, not stored." | Market view sentence, the market evidence block and the credit line. In rehearsal, pick a holding whose Market view says a no-price or under-$500 rule would burn it while the bid says selling pays (on 12 Dec the recorded Solana Inu balance did). If the live holding differs, swap the second sentence: for a live market, "Here the market looks live, but what you receive is the bid." For a burn verdict, "Here the market data and the bid agree." |
| 6 | 1:55–2:20 | Click **Mainnet sell** and show the mode header without connecting. The wallet buttons are on screen; do not call any of them tested. Skip past the "Mainnet custody vault" block. Then scroll to **Find a finalized sale** and hold on its explainer text. Do not run a lookup. | "To sell, the holder connects their own wallet in Mainnet sell. They sign the Jupiter swap, then a second transaction that closes the empty account and writes a memo receipt. Anyone can reopen that receipt from its signature. <!-- REAL-SALE --> The sell path is built and tested but not yet demonstrated with a real sale." | Mainnet sell mode header, and the receipt lookup panel. |
| 7 | 2:20–2:40 | Cut to a plain card made from the README's evidence section. Then show the end card: the live app URL, the repository URL and "Powered by CoinGecko API". Hold 5 s. | "We rechecked two hundred thirty-four balances on the eleventh. Of forty quoted under ten cents that simulated cleanly, twenty-six beat the reported fees and fourteen fell short. No trades were sent. Last Bid. Try the check on any address, no wallet needed." | End card with `<!-- LIVE-APP-URL -->`, `<!-- REPO-URL -->` and the CoinGecko credit. |

<!-- STUDY-RESULTS --> If the holdout comparison has results before recording, replace the first two sentences of shot 7 with its headline figure and denominator from `docs/proof/comparison.md` results. Keep the 11 Dec line only if there is time.

## Optional insert: a real sale (replaces shot 6, same 25 s)

Use this only after the owner has signed a real sale they intended to make. Never stage one for the video.

| Time | On screen | Narration |
| --- | --- | --- |
| 1:55–2:05 | In the wallet profile, the **Mainnet sell** panel for the chosen holding, showing the verdict. Click to sell and approve the swap in the wallet. Cut the confirmation wait and caption it "Waited N s, cut". Approve the close. The panel shows the sale and the receipt. | "This is a real sale from my own wallet. First the swap, then the close that writes the memo receipt." |
| 2:05–2:20 | Switch to the clean profile, which is signed out and has no wallet. Paste the close signature into **Find a finalized sale** and press **Find sale**. The record shows both transactions, the wallet's SOL change in each, the net, and the evidence hash. Hold. | "In a fresh browser with no wallet, the receipt reopens from its signature. It shows both transactions and what the wallet actually received." |

When the insert is used, also swap the `<!-- REAL-SALE -->` line in `README.md`, `docs/SUBMISSION.md` and `docs/X_THREAD.md` for the sale and receipt links.

## Screens to capture

1. Landing, then example mode: the fee-question pair (desktop).
2. Zoomed Solana Inu and Super Inu cards, with their break-even lines.
3. The WarHound control card.
4. Live scan with the holdings list for the demo address.
5. The wallet-free check panel: Quote, Simulation, Missing evidence, comparison rows, Keep, verdict, and the Market view line.
6. Market mark and cost-basis block, with its credit line.
7. Mainnet sell mode header and the **Find a finalized sale** panel.
8. End card.
9. Insert only: the wallet approvals, and the reopened receipt in the signed-out profile.

## Sound cues

- Narration track: noise-reduced, peaks at −1 dBTP after limiting.
- Optional music bed: −24 LUFS under narration. Duck it to silence for the shot 4 verdict and the shot 7 figures.
- No sound effects on clicks.

## Before upload

- Check that the duration is ≤ 2:50 and that every caption over a cut is readable.
- Confirm no key, private address or personal tab appears in any frame.
- Upload, set the link so anyone can view it, open the link in a signed-out browser, and confirm the duration shown.
- Paste the link into `<!-- VIDEO-URL -->` in `README.md` and `docs/SUBMISSION.md`.
