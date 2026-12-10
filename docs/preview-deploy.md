# Protected judge preview

The app is a Next.js Node deployment, not a static export. It shares code with `src/` at the repository root. Hosting a fixture page does not certify live evidence or settlement.

1. Use an existing authorized Vercel project or a protected preview project. Do not make the GitHub repo public, create an external account, or disable deployment protection as part of setup without the owner's approval.
2. Select `web` as the root directory, enable **Include source files outside of the Root Directory in the Build Step**, and use Node 24, `npm ci`, and `npm run build`. Vercel's [monorepo settings](https://vercel.com/docs/monorepos/monorepo-faq) explain the source option. Do not deploy only the `web/` directory on its own.
3. Keep the first preview read-only with `LAST_BID_ENABLE_MAINNET` absent. Once through hosting protection, check the app with no wallet connected: the home example, paginated live preview, clear error states, vault and Action metadata. Add `COINGECKO_API_KEY` only to the project’s Preview environment via its sensitive environment-variable facility. Verify market and wallet endpoints server-side; never expose keys in response bodies, screenshots or URLs.
4. Commission Devnet only after a finalized disposable sale and both named wallets' real review are verified. Point Devnet to the actual verified program and test mint; use a separate Devnet-only attestor via Preview secrets and an approved durable evidence store. Do not upload a deployment payer, treasury admin, seller key, buyer key, `.env` file, or private cohort artifact.
5. After the owner approves judge access, test the exact link in a new signed-out browser. The URL must show the correct build mode clearly and work without a judge holding an illiquid token. Test the live preview, exact mint Action and receipt retrieval separately. An external Blink client must be checked independently and is not required for access to the ordinary web path.

No hosting or access change is implied by this runbook.
