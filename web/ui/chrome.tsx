'use client';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {useEffect,useRef,useState} from 'react';
import {useWallet} from './wallet-provider';
import {Icon} from './icons';
import type {WalletBrand} from './wallet-standard';
import {EXIT_KEY} from './journey';
// The header and footer shared by every page.
const pages=[{href:'/check',label:'Check a wallet',short:'Check'},{href:'/receipts',label:'Receipts',short:'Receipts'},{href:'/how-it-works',label:'How it works',short:'How it works'}];
export function SiteHeader(){
  const path=usePathname(),[unfinished,setUnfinished]=useState(false);
  // A sale saved in this browser that still needs its receipt. Reading the key never touches the sale.
  useEffect(()=>{
    const update=()=>{try{setUnfinished(localStorage.getItem(EXIT_KEY)!==null);}catch{setUnfinished(false);}};
    update();
    window.addEventListener('storage',update);window.addEventListener('last-bid-sale',update);
    return ()=>{window.removeEventListener('storage',update);window.removeEventListener('last-bid-sale',update);};
  },[path]);
  return <header className={path==='/'?'site-head site-head-landing':'site-head'}><div className="shell head-inner">
    <Link className="brand" href="/" aria-label="Last Bid home"><img src="/brand.svg" alt="" width="34" height="34"/><span>Last Bid<small>BEFORE YOU BURN IT</small></span></Link>
    <nav className="head-nav" aria-label="Pages">{pages.map(p=><Link key={p.href} href={p.href} aria-current={path===p.href?'page':undefined}><span className="long">{p.label}</span><span className="short">{p.short}</span></Link>)}</nav>
    {unfinished&&<Link className="head-resume" href="/check?resume=1">Finish your sale</Link>}
    <div className="head-controls">
      {path==='/'&&<Link className="primary head-launch" href="/check">Launch app</Link>}
      <HeaderWallet key={path}/>
    </div>
  </div></header>;
}
function HeaderWallet(){
  const {session,connect,disconnect,connecting,requestCheck,saleLock}=useWallet();
  const [open,setOpen]=useState(false),[message,setMessage]=useState('');
  const root=useRef<HTMLDivElement>(null),button=useRef<HTMLButtonElement>(null);
  const address=session?.address;
  useEffect(()=>{
    if(!open)return;
    const outside=(event:Event)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape'){setOpen(false);button.current?.focus();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);document.addEventListener('keydown',close);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);document.removeEventListener('keydown',close);};
  },[open]);
  async function choose(brand?:WalletBrand){
    setMessage('');
    try{
      if(brand)await connect(brand,'mainnet-beta');else await disconnect();
      setOpen(false);button.current?.focus();
    }catch(e){setMessage(e instanceof Error?e.message:'The wallet request failed. Please try again.');}
  }
  async function copy(){
    if(!address)return;
    try{await navigator.clipboard.writeText(address);setMessage('Address copied.');}
    catch{setMessage('Select the address above to copy it.');}
  }
  return <div className="head-wallet" ref={root}>
    <button type="button" ref={button} className="secondary" aria-expanded={open} onClick={()=>{setMessage('');setOpen(!open);}}>
      <Icon name="wallet" size={16}/>{address?<>{address.slice(0,4)}…{address.slice(-4)}<Icon name="chevron" size={14}/></>:connecting?'Connecting…':<><span className="long">Connect wallet</span><span className="short">Connect</span></>}
    </button>
    {open&&<div className="wallet-menu">
      {address?<><code>{address}</code>
        <button type="button" onClick={()=>void copy()}>Copy address</button>
        <Link href="/check" onClick={event=>{
          if(saleLock.current){event.preventDefault();setMessage('Wait for the current wallet request to finish.');return;}
          requestCheck();setOpen(false);
        }}>Check my wallet</Link>
        <button type="button" onClick={()=>void choose()}>Disconnect</button>
      </>:(['Phantom','Solflare','Backpack'] as const).map(brand=><button type="button" key={brand} disabled={connecting} onClick={()=>void choose(brand)}>{brand}</button>)}
      {message&&<p role="status">{message}</p>}
    </div>}
  </div>;
}
export function SiteFooter(){
  return <footer className="shell footer"><Link className="brand" href="/"><img src="/brand.svg" alt="" width="27" height="27"/> Last Bid</Link>
    <p id="tax-note">Documentation only, not tax advice. Tax treatment depends on your jurisdiction and circumstances. Powered by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>.</p>
    <nav aria-label="Legal"><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link></nav><span className="micro">BUILT FOR LONG TAIL</span></footer>;
}
export function CopySignature({signature,label}:{signature:string;label:string}){
  const [status,setStatus]=useState<'copied'|'manual'|null>(null);
  async function copy(){
    try{await navigator.clipboard.writeText(signature);setStatus('copied');}
    catch{setStatus('manual');}
  }
  return <span className="proof-copy">
    <button type="button" className="inline-btn" onClick={()=>void copy()}>{label}</button>
    <span role="status" className="proof-copy-status">{status==='copied'?<span>Signature copied.</span>:status==='manual'?<span>Copy unavailable. Select the full signature to copy it.</span>:null}</span>
    {status==='manual'&&<input className="proof-copy-value" aria-label={label+' manually'} value={signature} readOnly onFocus={e=>e.currentTarget.select()}/>}
  </span>;
}
