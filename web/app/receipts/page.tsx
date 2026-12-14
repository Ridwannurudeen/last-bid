import type {Metadata} from 'next';
import ReceiptLookup from '../../ui/receipt-lookup';
export const metadata: Metadata = {title: 'Receipts', description: 'Look up a completed Last Bid sale from its transaction signature. No wallet needed.'};
export default function ReceiptsPage() {
  return <main id="main" className="shell page-main">
    <div className="desk-head"><div><p className="micro section-index">RECEIPTS</p><h1 className="page-title">Receipts</h1></div></div>
    <ReceiptLookup/>
    <p className="transaction-note">A burn does not create a Last Bid receipt. A completed sale does. Records are documentation only, not tax advice. Token data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>.</p>
  </main>;
}
