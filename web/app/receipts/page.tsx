import type {Metadata} from 'next';
import ReceiptLookup from '../../ui/receipt-lookup';
export const dynamic = 'force-static';
export const metadata: Metadata = {title: 'Receipts', description: 'Look up a completed Last Bid sale or burn from its transaction signature. No wallet needed.'};
export default function ReceiptsPage() {
  return <main id="main" className="shell page-main">
    <div className="desk-head"><div><p className="micro section-index">RECEIPTS</p><h1 className="page-title">Receipts</h1></div></div>
    <ReceiptLookup/>
    <p className="transaction-note">Dated, verifiable on-chain disposal records for your tax adviser. Not tax advice. A completed sale or an optional Last Bid burn-and-close (one transaction: burn, close, Last Bid memo, and deposit returned to the holder; selling is still preferred when it beats burning) creates a Last Bid receipt. Price data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>.</p>
  </main>;
}
