import {redirect} from 'next/navigation';
export default async function VaultPage(props:{searchParams:Promise<{cluster?:string}>}){
  const p=await props.searchParams;
  redirect('/?view=vault'+(p.cluster==='devnet'?'&cluster=devnet':'')+'#vault');
}
