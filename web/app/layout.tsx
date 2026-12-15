import type {Metadata} from 'next';
import './style.css';
import {SiteHeader,SiteFooter} from '../ui/chrome';
import {WalletProvider} from '../ui/wallet-provider';
export const metadata: Metadata = {
  title: {default:'Last Bid | Check the last bid before you burn it',template:'%s | Last Bid'},
  icons: {icon: '/brand.svg'},
  description: 'Before a wallet cleaner burns a Solana token, check its live Jupiter bid, compare selling with burning, and keep an on-chain sale receipt.',
};
export default function Layout({children}:Readonly<{children:React.ReactNode}>) {
  return <html lang="en"><body><a className="skip-link" href="#main">Skip to content</a><WalletProvider><SiteHeader/>{children}<SiteFooter/></WalletProvider></body></html>;
}
