type IconName='arrow'|'wallet'|'search'|'chevron'|'external'|'file'|'close'|'check'|'info'|'box'|'refresh'|'shield';
export function Icon({name,size=18}:{name:IconName;size?:number}) {
  const p:Record<IconName,React.ReactNode>={
    arrow:<><path d="M4 12h15m-6-6 6 6-6 6"/></>,
    wallet:<><path d="M19.5 8H5a2 2 0 0 1 0-4h13m1.5 4H21v11H5a2 2 0 0 1-2-2V6m18 6h-5a2 2 0 0 0 0 4h5"/><path d="M16 14h.1"/></>,
    search:<><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></>,
    chevron:<path d="m9 6 6 6-6 6"/>,
    external:<path d="M13 5h6v6m0-6-9 9m7-1v6H5V7h6"/>,
    file:<><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/></>,
    close:<path d="m6 6 12 12M18 6 6 18"/>,
    check:<path d="m5 12 4 4 10-10"/>,
    info:<><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.1"/></>,
    box:<><path d="m3 7 9-4 9 4-9 4-9-4v10l9 4 9-4V7m-9 4v10"/></>,
    refresh:<><path d="M20 11a8 8 0 1 0-2 7m2-12v5h-5"/></>,
    shield:<><path d="M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6l-8-3Z"/><path d="m9 12 2 2 4-4"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{p[name]}</svg>;
}

export function MarketGraphic(){
  return <svg className="market-graphic" width="510" height="244" viewBox="0 0 510 244" fill="none" aria-hidden="true">
    <defs>
      <pattern id="grid" width="29" height="29" patternUnits="userSpaceOnUse"><path d="M29 0H0V29" stroke="#525754" strokeOpacity=".4"/></pattern>
      <linearGradient id="signal" x1="0" x2="1" y2="0"><stop stopColor="#ee805f" stopOpacity=".25"/><stop offset="1" stopColor="#ee805f"/></linearGradient>
      <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#ee805f" stopOpacity=".18"/><stop offset="1" stopColor="#ee805f" stopOpacity="0"/></linearGradient>
    </defs>
    <rect x="1" y="1" width="508" height="242" rx="14" fill="#191f1e" stroke="#414641"/>
    <rect x="18" y="53" width="473" height="142" fill="url(#grid)"/>
    <path d="M20 111h471M20 169h471" stroke="#727169" strokeOpacity=".42" strokeDasharray="4 5"/>
    <path d="M24 89h51l14 5 27-9 23 23 14-9 36 24 20-10 30 33 22-7 32 19 24 3h146v32H24z" fill="url(#shade)"/>
    <path d="M24 89h51l14 5 27-9 23 23 14-9 36 24 20-10 30 33 22-7 32 19 24 3h146" stroke="url(#signal)" strokeWidth="2"/>
    <circle cx="387" cy="161" r="17" stroke="#ee805f" strokeOpacity=".35"/><circle cx="387" cy="161" r="9" stroke="#ee805f"/><circle cx="387" cy="161" r="3" fill="#ee805f"/>
    <path d="M387 144V84h65" stroke="#ee805f" strokeOpacity=".72" strokeDasharray="3 4"/>
    <rect x="300" y="58" width="177" height="32" rx="5" fill="#332722" stroke="#765343"/>
    <circle cx="317" cy="74" r="3" fill="#ee805f"/>
    <text x="329" y="78" fill="#efb59e" fontFamily="monospace" fontSize="10" letterSpacing=".8">NO ROUTE FOUND</text>
    <text x="21" y="30" fill="#c6c5b7" fontFamily="monospace" fontSize="10" letterSpacing="2">MARKET SIGNAL / EXPLANATORY</text>
    <text x="21" y="221" fill="#9b9d91" fontFamily="monospace" fontSize="10" letterSpacing="1.2">PREVIOUS TRADE</text>
    <text x="486" y="221" fill="#9b9d91" fontFamily="monospace" fontSize="10" letterSpacing="1.2" textAnchor="end">EVIDENCE CHECK</text>
  </svg>;
}
