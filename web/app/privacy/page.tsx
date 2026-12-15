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
      <p>When you build or export a disposal packet, the browser sends the selected signatures, report settings and valid saved cost basis entries to the server. The report service uses the entries associated with the requested receipts to calculate and generate the packet. Those entries can appear in the downloaded file.</p>
      <p>The service briefly caches wallet checks. Its public mint feed can show a checked token and balance size without including the wallet or token account address. When the evidence archive is enabled, Last Bid can save sale and burn preparation evidence, including public addresses and quote information, in Upstash Redis. Archived evidence can be retrieved by its hash.</p>
    </section>

    <section className="page-section" aria-labelledby="privacy-providers">
      <h2 id="privacy-providers">Third-party services</h2>
      <p>Last Bid requests prices and market data from CoinGecko and GeckoTerminal. Where indexed history is available, checks and requested cost basis estimates can send public wallet addresses to CoinGecko. Jupiter receives token mints and amounts for quotes, including the public wallet address when requesting a quote for that holder.</p>
      <p>Solana RPC providers receive the account and transaction details needed for lookups and simulations. After you approve a transaction, Last Bid can relay the signed transaction to Solana RPC. Your wallet keeps its private keys and recovery phrase. Confirmed transactions and on-chain receipt details are public and remain available after you clear this site&apos;s browser data.</p>
    </section>
  </main>;
}
