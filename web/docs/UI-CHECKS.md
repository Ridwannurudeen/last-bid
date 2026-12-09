# Last Bid browser checks
Use Node 24.10 or newer. From `web/`, run:

```sh
npm ci
npm test
npm run build
npm start
```

Open the root URL. The Example tab and its expandable evidence rows use clearly marked synthetic data and do not call any endpoint, connect a wallet, issue a signature, or request a transaction. Live Scan makes a read-only request for the public address you provide. Devnet sales are disabled without explicit fixture and program configuration. New wallet signatures are never requested for a mainnet sale.

The browser smoke test is optional. It requires an installed Playwright module and Chromium. Install Playwright in a separate tooling folder, set `PLAYWRIGHT_MODULE` to that module path, and use its installed browser or set `CHROMIUM_PATH` to a local Chromium executable. Run:

```sh
LAST_BID_TEST_URL=http://127.0.0.1:3000 node tests/browser-smoke.cjs
```

Use a default, unconfigured app for this smoke. The test mocks the read-only scan response to verify address plumbing, verifies the real unconfigured vault route, checks error handling and zero sample sale requests, and exercises the responsive UI at 390px. Set `SCREENSHOT_OUT` to capture desktop, mobile and expanded-evidence screenshots. There are no wallet signatures or transaction broadcasts in any browser test.

The receipt view and exports are intentionally absent in the synthetic sample. The UI only offers real devnet receipts once a finalized SaleEvent is independently retrieved from the configured devnet program.
