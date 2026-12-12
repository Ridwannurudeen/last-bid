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
| QA | Before export, check three stills at 0:20 (pair readable), 1:15 (batch summary readable) and 2:35 (URLs readable). Run ffprobe for duration ≤ 2:50, and play the upload signed out. |

## Shot list

Times are global. Rehearse the narration at about 150 words a minute, with time for holds on the verdicts and live summary.

| # | Time | On screen (event, then result, then hold) | Narration | Capture |
| --- | --- | --- | --- | --- |
| 1 | 0:00–0:12 | Landing page, cursor still. At 0:04, click **See three real examples**. At 0:06, the heading **"Would this bid cover the fees?"** appears. Hold. | "Wallet cleaners burn Solana tokens they call dead. Last Bid asks a simpler question first. Would this bid cover the fees?" | Full window. |
| 2 | 0:12–0:38 | Zoom onto Solana Inu, then Super Inu Protocol. Hold on each verdict, estimated SOL difference and simulation status. At 0:30, open **Show comparison details** to reveal the dates and break-even calculation. | "The tenth of December quotes put both balances below a cent. On the eleventh, new quotes and unsigned simulations gave opposite answers. Solana Inu's quote covered the reported fees. Super Inu's fell short. A separate CoinGecko observation on the twelfth showed no reported price for either. These are three different dates." | Each card and its dated detail rows. The model records the 12 Dec observations. The census retains the 10 and 11 Dec records. |
| 3 | 0:38–0:52 | Scroll to the dashed **WarHound** card and hold on "This sale failed simulation." | "WarHound had the biggest bid of these three on the eleventh. The unsigned simulation failed that day. The separate market observation on the twelfth still showed indexed reserves." | WarHound card. |
| 4 | 0:52–1:28 | Click **Live scan**, enter the demo address and press **Scan holdings**. Cut the wait and caption the actual elapsed time. Press **Check these balances**, show a row arriving, then cut to the completed summary and caption the elapsed time. Hold on the counts and SOL estimate. | "I start with a public address. CoinGecko helps put unusual balances first: missing prices, small trading pools, gaps between price and bid, or something valuable with no buyer. Each unsigned result appears as it comes in. The summary shows the estimated advantage from selling and highlights apparently valuable balances that can't sell now." | Show the progress, summary and rows. Read only the counts and estimated SOL actually displayed. Read a dollar equivalent if a fresh rate is shown. |
| 5 | 1:28–1:55 | Expand one of the checked holdings to show its answer, SOL difference and certainty. Open **Show comparison details**, then **Compare the market price and what you paid**. Caption any cut wait and hold on the provider credit. | "Each check asks Jupiter for the full amount with this address as taker. The verdict shows the estimated difference in SOL, an approximate dollar amount when a fresh rate is available, and whether the simulation passed. The detailed market view uses that same quote and shows the wallet estimate, confirmed buy and remaining lots separately." | Show the live result even if fees, the simulation, or market data are unavailable. Use the actual provider credit. |
| 6 | 1:55–2:20 | Click **Sell for SOL** and show the mode header without connecting. Scroll to **Find a completed sale** and hold on the receipt instructions. | "The holder approves the swap, then its receipt. If the swap closed the account, the receipt only adds a memo. Anyone can reopen it from its signature. <!-- REAL-SALE --> The sell path is tested on fixtures. A real wallet journey is pending." | Sell for SOL mode header and receipt lookup panel. |
| 7 | 2:20–2:40 | Cut to a plain card made from the README's evidence section. Show “40 clean simulations from 42 quoted under $0.10”. Then show the end card: the live app URL, the repository URL and "Powered by CoinGecko API". Hold 5 s. | "We rechecked two hundred thirty-four balances on the eleventh. Forty of the forty-two quoted under ten cents simulated cleanly. Twenty-six beat the reported fees and fourteen fell short. No trades were sent. Last Bid. Try the check on any address, no wallet needed." | End card with `<!-- LIVE-APP-URL -->`, `<!-- REPO-URL -->` and the CoinGecko credit. |

<!-- STUDY-RESULTS --> If the holdout comparison has results before recording, replace the first two sentences of shot 7 with its headline figure and denominator from `docs/proof/comparison.md` results. Keep the 11 Dec line only if there is time.

## Optional insert: a real sale (replaces shot 6, same 25 s)

Use this only after the owner has signed a real sale they intended to make. Never stage one for the video.

| Time | On screen | Narration |
| --- | --- | --- |
| 1:55–2:05 | In the wallet profile, the **Sell for SOL** panel for the chosen holding, showing the verdict. If the review explains an uncertain or unfavourable verdict and the holder still intends to sell, choose **Sell anyway**. Approve the swap in the wallet. Cut the confirmation wait and caption it "Waited N s, cut". Approve the receipt. The panel shows the sale and the receipt. | "This is a real sale from my own wallet. I approve the swap and then its receipt." |
| 2:05–2:20 | Switch to the clean profile, which is signed out and has no wallet. Paste the receipt signature into **Find a completed sale** and press **Find sale**. The record shows both transactions, the wallet's SOL change in each, the net, and the evidence hash. If the swap closed the account, point to that label. Hold. | "In a fresh browser with no wallet, the receipt reopens from its signature. It shows both transactions and what the wallet actually received." |

When the insert is used, also swap the `<!-- REAL-SALE -->` line in `README.md`, `docs/SUBMISSION.md` and `docs/X_THREAD.md` for the sale and receipt links.

## Screens to capture

1. Landing, then example mode: the fee-question pair (desktop).
2. Zoomed Solana Inu and Super Inu cards, with SOL amounts and the opened break-even details.
3. The WarHound control card.
4. Live scan with batch progress, the completed summary and the per-balance rows for the demo address.
5. The wallet-free check's three verdict lines, followed by its opened quote, simulation and missing evidence details.
6. Market price and purchase history, with its credit line.
7. Sell for SOL mode header and the **Find a completed sale** panel.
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
