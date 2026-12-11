# Last Bid SDK

`@last-bid/sdk` is a private ESM package for Last Bid integrations. It reads wallets and finalized receipts, checks archived evidence hashes, and verifies prepared transactions before displaying a sale for user approval.

From the Last Bid repository root, build and test the package, then pack it for a local consumer.

```sh
npm run setup
npm --prefix sdk ci --ignore-scripts
npm --prefix sdk test
npm pack --pack-destination sdk ./sdk
```

Install the resulting `sdk/last-bid-sdk-0.1.0.tgz` in the consumer with `npm install /path/to/last-bid-sdk-0.1.0.tgz`. Use Node 24.10 or later, or a browser bundler with Web Crypto in a secure context. The app’s read and review routes support same-origin browser requests. For an integration on another origin, call Last Bid from your trusted backend. Keep private RPC credentials there.

## Read a wallet

```ts
import { createLastBidClient } from '@last-bid/sdk';

const lastBid = createLastBidClient({ baseUrl: lastBidOrigin });
const page = await lastBid.scanWallet({ wallet, cluster: 'mainnet-beta' });
const nextPage = page.nextCursor
  ? await lastBid.scanWallet({ wallet, cluster: 'mainnet-beta', cursor: page.nextCursor })
  : null;
```

`baseUrl` is the deployment’s HTTPS origin. Local development may use a loopback HTTP origin. Pass `cluster: 'devnet'` for the deployment’s allowlisted test holdings. Devnet rows have `mode: 'devnet'` on their scan and `evidenceHash: null`. Mainnet amounts and financial values use decimal strings. Present `unknown` as unverified. An `eligible` scan row reports the observed checks and still requires a fresh server review.

## Verify an unsigned sale

```ts
import { Connection } from '@solana/web3.js';

const selected = page.rows.find(row => row.address === userSelectedSource);
if (selected?.status === 'eligible') {
  const review = await lastBid.reviewSale({
    wallet,
    cluster: 'mainnet-beta',
    assets: [selected],
    programId: independentlyPinnedProgramId,
    rpc: new Connection(trustedRpcUrl, 'confirmed'),
  });

  // Present review.items and their exact terms in the intended wallet flow.
  // review.transaction is still unsigned by the seller.
}
```

Use a program ID sourced from trusted deployment configuration and a separate trusted RPC. The SDK binds each transaction to the selected wallet, mint, source and raw amount. It checks the program, instructions, approval expiry, current balance and configuration, fee, blockhash, and simulation. It fetches the hash-matched evidence for each included item and validates it against the terms in the unsigned transaction. Devnet evidence explicitly has market and purchase checks disabled. Mainnet availability and fresh market approval stay under Last Bid’s server policy.

Each included sale transfers the full reviewed source balance and closes the token account when finalized. Set `versioned: true` only for a wallet that supports version 0 transactions. A grouped review includes two accounts atomically when the server provides the verified lookup table. A legacy review includes one. `remaining` holds the selections that require a fresh review after finalization. `items[].summary.feeLamports` is the maximum program charge, and `transactionNetworkFeeLamports` is the whole packet’s network fee. `items[].expiresAt` is the approval expiration in Unix seconds.

Your wallet integration owns consent, signing and broadcasting. Present the exact reviewed message and preserve it when signing. Recheck the approval, blockhash and current state at signing, especially after any delay. Retain the original review and signature together for receipt reconciliation and recovery.

## Read a receipt or evidence

```ts
const outcome = await lastBid.getReceipt({
  cluster: 'mainnet-beta',
  signature,
  review, // Pass the original review to reconcile the finalized events to it.
});

if (outcome.status === 'finalized') {
  const evidence = await lastBid.getEvidence(outcome.receipts[0].evidenceHash);
}
```

The SDK returns `pending` only for the API’s exact HTTP 202 response. A finalized response contains one or two reconciled events. For a single source within a grouped packet, pass `source`. When `review` is supplied, the SDK checks exact identity, evidence hash and terms. A realized program charge may be below the offered maximum. The SDK relies on the Last Bid deployment for finalized receipt reads. The SHA-256 check establishes the identity of the evidence JSON, which may represent a scan or an unsigned review. Scan evidence can expire from cache. Read the receipt separately for settlement.

`LastBidError` exposes a `code` and, when available, an HTTP `status`. A `404`, `429`, malformed response, or transport failure is distinguishable from a pending receipt. The SDK makes one Last Bid HTTP request per read or review request. A successful review also fetches the evidence for each included sale. Pass an `AbortSignal` to cancel the API reads. The API request timeout is 65 seconds. RPC deadlines and retries depend on your `Connection` transport.
