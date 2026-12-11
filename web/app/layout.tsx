import type {Metadata} from 'next';
import './style.css';
export const metadata: Metadata = {
  title: 'Last Bid | Check the last bid before you burn it',
  icons: {icon: '/brand.svg'},
  description: 'Before a wallet cleaner burns a Solana token, check its live Jupiter bid, compare selling with burning, and keep an on-chain sale receipt.',
};
export default function Layout({children}:Readonly<{children:React.ReactNode}>) {
  return <html lang="en"><body>{children}</body></html>;
}
