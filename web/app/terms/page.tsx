import type {Metadata} from 'next';

export const metadata: Metadata = {title:'Terms of use',description:'How Last Bid handles wallet approval, quotes and disposal records.'};

export default function Terms(){
  return <main id="main" className="shell page-main legal-page">
    <template dangerouslySetInnerHTML={{__html:'<!-- DRAFT-FOR-OWNER-REVIEW -->'}}/>
    <h1 className="page-title">Terms of use</h1>

    <section className="page-section" aria-labelledby="terms-wallet">
      <h2 id="terms-wallet">You control your wallet</h2>
      <p>Last Bid checks Solana token balances, compares selling with burning, and helps prepare transactions and disposal records. Checking a public address, looking up a receipt and downloading a record are read-only. Last Bid does not take custody of your wallet or hold funds on your behalf.</p>
      <p>You approve and sign every transaction that uses your wallet. Review the token, amount, fees and destination before signing. A sale or burn applies to the entire selected token account balance. A Jupiter sale and its receipt require separate approvals. The second approval records the receipt and closes the token account only if the swap left it open. If you decline the receipt, a completed sale still stands. A confirmed sale or burn cannot be undone through Last Bid.</p>
    </section>

    <section className="page-section" aria-labelledby="terms-estimates">
      <h2 id="terms-estimates">Quotes and estimates</h2>
      <p>Last Bid uses third-party data and services, including CoinGecko, GeckoTerminal, Jupiter and Solana RPC providers. Quotes can expire, a transaction can fail and prices, fees and market availability can change. A comparison or simulation does not guarantee the amount you will receive. Recorded examples describe past observations.</p>
    </section>

    <section className="page-section" aria-labelledby="terms-records">
      <h2 id="terms-records">Disposal records</h2>
      <p>Receipts, exports and worksheets are documentation only. They are not tax advice or filed tax forms. Review the dates, prices, fees and cost basis before relying on an export. Tax treatment depends on your jurisdiction and circumstances.</p>
    </section>
  </main>;
}
