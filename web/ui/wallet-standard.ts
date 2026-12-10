import {getWallets} from '@wallet-standard/app';
import {StandardConnect,StandardDisconnect,StandardEvents} from '@wallet-standard/features';
import type {StandardConnectFeature,StandardDisconnectFeature,StandardEventsFeature} from '@wallet-standard/features';
import {SolanaSignTransaction} from '@solana/wallet-standard-features';
import type {SolanaSignTransactionFeature} from '@solana/wallet-standard-features';
import {PublicKey,Transaction,VersionedTransaction} from '@solana/web3.js';
import {Buffer} from 'buffer';
import type {Cluster} from './model.ts';
import type {Wallet} from './wallet.ts';

type RegisteredWallet=ReturnType<ReturnType<typeof getWallets>['get']>[number];
type ConnectedAccount=Awaited<ReturnType<StandardConnectFeature[typeof StandardConnect]['connect']>>['accounts'][number];
export type WalletBrand='Phantom'|'Solflare'|'Backpack';
export const chainFor=(cluster:Cluster):'solana:devnet'|'solana:mainnet'=>cluster==='devnet'?'solana:devnet':'solana:mainnet';

export function adaptRegistered(wallet:RegisteredWallet,cluster:Cluster):Wallet|undefined{
  const chain=chainFor(cluster);
  const capabilities=()=>wallet.features as Partial<StandardConnectFeature&StandardDisconnectFeature&StandardEventsFeature&SolanaSignTransactionFeature>;
  const initial=capabilities();
  if(!wallet.chains.includes(chain)||!initial[StandardConnect]?.connect||!initial[StandardEvents]?.on||
    !initial[SolanaSignTransaction]?.supportedTransactionVersions.includes('legacy'))return;
  let active:ConnectedAccount|undefined;
  const listeners=new Map<()=>void,()=>void>();
  const eligible=(a:ConnectedAccount)=>a.chains.includes(chain)&&a.features.includes(SolanaSignTransaction);
  const connected=(accounts=wallet.accounts)=>active&&wallet.chains.includes(chain)&&accounts.find(eligible)?.address===active.address;
  async function signAllTransactions(txs:Transaction[]){
    const feature=capabilities()[SolanaSignTransaction];
    if(!active||!connected()||!feature?.supportedTransactionVersions.includes('legacy'))throw Error('The selected account no longer supports wallet signing on this network.');
    const account=active;
    const out=await feature.signTransaction(...txs.map(tx=>({account,chain,transaction:tx.serialize({requireAllSignatures:false,verifySignatures:false})})));
    if(!connected()||out.length!==txs.length)throw Error('The wallet account changed or did not return every requested transaction.');
    return out.map(item=>Transaction.from(Buffer.from(item.signedTransaction)));
  }
  return {
    get publicKey(){return active&&connected()?new PublicKey(active.publicKey):null;},
    async connect(){
      const result=await initial[StandardConnect]!.connect();
      active=result.accounts.find(eligible);
      if(!active||!connected())throw Error('The wallet did not return an account that can sign on the selected network.');
      const publicKey=new PublicKey(active.publicKey);
      if(publicKey.toBase58()!==active.address)throw Error('The wallet account address could not be verified.');
      return {publicKey};
    },
    async disconnect(){
      active=undefined;
      const feature=capabilities()[StandardDisconnect];
      if(feature)await feature.disconnect();
    },
    signAllTransactions,
    get supportsV0(){return Boolean(capabilities()[SolanaSignTransaction]?.supportedTransactionVersions.includes(0));},
    async signVersionedTransaction(tx){
      const feature=capabilities()[SolanaSignTransaction];
      if(!active||!connected()||!feature?.supportedTransactionVersions.includes(0)||tx.version!==0)throw Error('The wallet does not advertise v0 signing on this network.');
      const account=active;
      const out=await feature.signTransaction({account,chain,transaction:tx.serialize()});
      if(!connected()||out.length!==1)throw Error('The wallet account changed or did not return the requested v0 transaction.');
      return VersionedTransaction.deserialize(out[0].signedTransaction);
    },
    async signTransaction(tx){return (await signAllTransactions([tx]))[0];},
    on(event,callback){
      // A single subscription is enough when the caller uses one callback for both events.
      if((event==='accountChanged'||event==='disconnect')&&!listeners.has(callback)){
        const stop=initial[StandardEvents]!.on('change',change=>{
          if(!connected(change.accounts??wallet.accounts)||!capabilities()[SolanaSignTransaction]?.supportedTransactionVersions.includes('legacy')){
            active=undefined;callback();
          }
        });
        listeners.set(callback,stop);
      }
    },
    off(_event,callback){listeners.get(callback)?.();listeners.delete(callback);},
  };
}

export function standardWallet(which:WalletBrand,cluster:Cluster){
  const found=getWallets().get().filter(w=>w.name===which);
  return found.length===1?adaptRegistered(found[0],cluster):undefined;
}
