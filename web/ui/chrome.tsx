'use client';
import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {useEffect,useState} from 'react';
import {EXIT_KEY} from './journey';
// The header and footer shared by every page.
const pages=[{href:'/check',label:'Check a wallet',short:'Check'},{href:'/receipts',label:'Receipts',short:'Receipts'},{href:'/how-it-works',label:'How it works',short:'How it works'}];
export function SiteHeader(){
  const path=usePathname(),[unfinished,setUnfinished]=useState(false);
  // A sale saved in this browser that still needs its receipt. Reading the key never touches the sale.
  useEffect(()=>{try{setUnfinished(localStorage.getItem(EXIT_KEY)!==null);}catch{setUnfinished(false);}},[path]);
  return <header className="site-head"><div className="shell head-inner">
    <Link className="brand" href="/" aria-label="Last Bid home"><img src="/brand.svg" alt="" width="34" height="34"/><span>Last Bid<small>BEFORE YOU BURN IT</small></span></Link>
    <nav className="head-nav" aria-label="Pages">{pages.map(p=><Link key={p.href} href={p.href} aria-current={path===p.href?'page':undefined}><span className="long">{p.label}</span><span className="short">{p.short}</span></Link>)}</nav>
    {unfinished&&<Link className="head-resume" href="/check?resume=1">Finish your sale</Link>}
  </div></header>;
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
