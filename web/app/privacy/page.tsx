import type {Metadata} from 'next';

export const metadata: Metadata = {title:'Privacy policy',description:'What Last Bid stores in your browser and sends when you check a wallet or request a receipt.'};

export default function Privacy(){
  return <main id="main" className="shell page-main legal-page">
    <template dangerouslySetInnerHTML={{__html:'<!-- DRAFT-FOR-OWNER-REVIEW -->'}}/>
    <h1 className="page-title">Privacy policy</h1>

    <section className="page-section" aria-labelledby="privacy-browser">
      <h2 id="privacy-browser">What your browser stores</h2>
      <p>Last Bid uses browser storage to save cost basis entries, including the amount, currency and any acquisition date you enter. It also saves recovery details for an unfinished sale receipt and the public signature of a pending deposit reclaim so you can check those transactions again. Clearing this site&apos;s browser data removes these local copies.</p>
    </section>

    <section className="page-section" aria-labelledby="privacy-server">
      <h2 id="privacy-server">What goes to Last Bid</h2>
      <p>Last Bid receives the public wallet addresses, token account addresses and transaction signatures you use to request checks, prepare transactions or look up receipts. A wallet history search also sends the year you selected. The service may use your IP address to limit requests.</p>
      <p>When you calculate a disposal packet, including after a wallet history search, your browser sends the selected receipt signatures, report settings and applicable saved cost basis entries to Last Bid. The server uses these to generate the packet. Downloading the calculated packet uses the copy already returned to your browser.</p>
      <p>Last Bid briefly caches wallet checks. During that time, someone with the evidence hash may retrieve the checked wallet address, token account, mint, balance and supporting observations. The public mint feed excludes wallet and token account addresses.</p>
      <p>When enabled, the evidence archive stores sale and burn preparation records in Upstash Redis, including public addresses and quote information. This can happen before you sign, even if you never complete the transaction. Archived records can be retrieved by their hash. Last Bid does not set an automatic expiration on these archive entries.</p>
      <p>Last Bid may also maintain an index of finalized program sales using public transaction and account information.</p>
    </section>

    <section className="page-section" aria-labelledby="privacy-providers">
      <h2 id="privacy-providers">Third-party services</h2>
      <p>Last Bid requests prices and market data from CoinGecko and GeckoTerminal. Where indexed history is available, checks and requested cost basis estimates can send public wallet addresses to CoinGecko. Jupiter receives token mints and amounts for quotes, including the public wallet address when requesting a quote for that holder.</p>
      <p>Solana RPC providers receive the account and transaction details needed for lookups and simulations. After you approve a transaction, Last Bid can relay the signed transaction to Solana RPC. Your wallet keeps its private keys and recovery phrase. Confirmed transactions and on-chain receipt details are public and remain available after you clear this site&apos;s browser data.</p>
    </section>
  </main>;
}
