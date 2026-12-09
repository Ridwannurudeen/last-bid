import type {Metadata} from 'next';
import './style.css';
export const metadata: Metadata = {
  title: 'Last Bid | Solana token exit desk',
  icons: {icon: '/brand.svg'},
  description: 'Check the market for unsellable Solana holdings and keep documented sale receipts.',
};
export default function Layout({children}:Readonly<{children:React.ReactNode}>) {
  return <html lang="en"><body>{children}</body></html>;
}
