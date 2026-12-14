import type {Metadata} from 'next';
import Workbench from '../../ui/workbench';
export const metadata: Metadata = {title: 'Check a wallet', description: 'Paste a public Solana address or connect a wallet. See what each balance could sell for and whether selling beats burning after fees.'};
export default function CheckPage() {
  return <Workbench/>;
}
