import type {Metadata} from 'next';
import ReceiptLookup from '../../ui/receipt-lookup';
export const dynamic = 'force-static';
export const metadata: Metadata = {title: 'Receipts', description: 'Look up a completed Last Bid sale or burn from its transaction signature. No wallet needed.'};
export default function ReceiptsPage() {
  return <main id="main" className="shell page-main receipts-page">
    <div className="desk-head"><div><p className="micro section-index">RECEIPTS</p><h1 className="page-title">Receipts</h1></div></div>
    <ReceiptLookup/>
    <p className="transaction-note"><a className="data-attribution" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data: CoinGecko</a> for fiat values. Verifiable on-chain records with disposal dates when available. Share them with your tax adviser. Not tax advice. After a Jupiter sale, approve the separate receipt. An optional Last Bid burn-and-close burns the balance, closes the account, returns the deposit to the holder, and records the burn in one transaction. Selling is preferred when it beats burning after fees.</p>
  </main>;
}
