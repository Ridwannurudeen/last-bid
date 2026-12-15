'use client';
import {createContext,useContext,useEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import type {Cluster,RegisteredProvider} from './model';
import type {Wallet} from './wallet';
import type {WalletBrand} from './wallet-standard';
import {isWalletTimeout,timeoutMessage,withWalletTimeout,WALLET_CONNECT_MS} from './journey';

type BrowserWallets=Window & {phantom?:{solana?:Wallet};solflare?:Wallet;backpack?:{solana?:Wallet}|Wallet};
type Session={address:string;brand:WalletBrand;cluster:Cluster;provider:Wallet;registered?:RegisteredProvider};
const preference='last-bid:wallet-brand';
function remember(brand?:WalletBrand){
  try{if(brand)sessionStorage.setItem(preference,brand);else sessionStorage.removeItem(preference);}
  catch{return false;}
  return true;
}
function useSession(){
  const [session,setSession]=useState<Session|null>(null),[connecting,setConnecting]=useState(false);
  const [checkId,setCheckId]=useState(0),[dropped,setDropped]=useState(false);
  const walletProvider=useRef<Wallet|null>(null),saleLock=useRef(false),attempt=useRef(0);
  function clear(changed:boolean){
    attempt.current++;
    walletProvider.current=null;setSession(null);setConnecting(false);setDropped(changed);remember();
  }
  async function disconnect(){
    if(saleLock.current)throw Error('Wait for the current wallet request to finish.');
    const provider=walletProvider.current;
    clear(false);
    await provider?.disconnect?.();
  }
  async function connect(which:WalletBrand,cluster:Cluster,restore=false){
    if(saleLock.current||connecting)return;
    const id=++attempt.current;
    if(!restore)setConnecting(true);
    try{
      const [{pickAdapter,adaptRegistered},{getWallets},{validAddress}]=await Promise.all([import('./wallet-standard'),import('@wallet-standard/app'),import('./wallet')]);
      if(id!==attempt.current)return;
      const picked=pickAdapter(getWallets().get(),which,cluster);
      const w=window as BrowserWallets,bp=w.backpack;
      const injected=which==='Phantom'?w.phantom?.solana:which==='Solflare'?w.solflare:bp&&('connect' in bp?bp:bp.solana);
      // Only Wallet Standard's authorized accounts can restore a previous session. Never prompt on page load.
      const p=restore?(picked.entry&&adaptRegistered(picked.entry,cluster,true)):picked.adapter??(picked.named>1?undefined:injected);
      if(!p){
        if(restore)return;
        throw Error(picked.named>1?which+' is registered more than once in this browser and no entry can sign here. Turn off the extra wallet extensions, then try again. Nothing was signed.':which+' was not detected. Use a wallet-enabled browser or preview an address without connecting.');
      }
      const result=restore?undefined:await withWalletTimeout(()=>Promise.resolve(p.connect()),WALLET_CONNECT_MS);
      if(id!==attempt.current)return;
      const address=result?.publicKey?.toString()||p.publicKey?.toString()||'';
      if(!validAddress(address)||p.publicKey?.toString()!==address)throw Error('The wallet did not return a valid address.');
      walletProvider.current=p;setDropped(false);
      setSession({address,brand:which,cluster,provider:p,registered:picked.entry});
      remember(cluster==='mainnet-beta'?which:undefined);
    }catch(e){
      if(id!==attempt.current)return;
      if(restore){remember();return;}
      throw isWalletTimeout(e)?Error(timeoutMessage(which)):e;
    }finally{if(id===attempt.current)setConnecting(false);}
  }
  useEffect(()=>{
    let brand:string|null;
    try{brand=sessionStorage.getItem(preference);}catch{return;}
    if(brand==='Phantom'||brand==='Solflare'||brand==='Backpack')void connect(brand,'mainnet-beta',true);
    return ()=>{attempt.current++;};
  },[]);
  useEffect(()=>{
    if(!session)return;
    const provider=session.provider;
    const drop=()=>{if(walletProvider.current===provider)clear(true);};
    provider.on?.('disconnect',drop);provider.on?.('accountChanged',drop);
    if(provider.publicKey?.toString()!==session.address)drop();
    return ()=>{provider.off?.('disconnect',drop);provider.off?.('accountChanged',drop);};
  },[session]);
  return {session,walletProvider,saleLock,connect,disconnect,connecting,dropped,checkId,requestCheck:()=>setCheckId(id=>id+1)};
}
const WalletContext=createContext<ReturnType<typeof useSession>|null>(null);
export function WalletProvider({children}:{children:ReactNode}){
  return <WalletContext.Provider value={useSession()}>{children}</WalletContext.Provider>;
}
export function useWallet(){
  const value=useContext(WalletContext);
  if(!value)throw Error('The shared wallet provider is missing.');
  return value;
}
