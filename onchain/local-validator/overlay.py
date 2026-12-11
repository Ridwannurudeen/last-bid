from pathlib import Path
import re,sys,json,difflib
root,genesis,port=Path(sys.argv[1]),sys.argv[2],sys.argv[3]
assert re.fullmatch(r'[1-9A-HJ-NP-Za-km-z]{32,44}',genesis)
assert port=='24999'
dev=root/'web/lib/server/devnet.ts'
original=dev.read_text()
originals={dev:original}
changes={
"const DEVNET=clusterApiUrl('devnet');":"const DEVNET='http://127.0.0.1:24999';",
"  devnet:'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',":f"  localnet:'{genesis}',",
"return u.protocol==='https:'?u.href:null;":"return u.href===DEVNET+'/'?u.href:null;",
"  const main=cluster==='mainnet-beta';\n  const program=":"  if(cluster!=='localnet')return null;\n  const main=String(cluster)==='mainnet-beta';\n  const program=",
"return {clusters:{devnet:d,":"return {clusters:{localnet:d,",
}
for a,b in changes.items():
    assert original.count(a)==1,a
    original=original.replace(a,b)
dev.write_text(original)
paths=[dev,root/'web/lib/server/evidence-store.ts',root/'web/app/api/actions/sell/route.ts',root/'web/app/api/receipt/route.ts',root/'web/app/api/vault/route.ts']
for p in paths:
    if p not in originals: originals[p]=p.read_text()
    s=p.read_text().replace("'devnet'","'localnet'").replace('LAST_BID_DEVNET_', 'LAST_BID_LOCALNET_').replace('Devnet','Localnet').replace('devnet-fixture','localnet-fixture').replace('devnet fixtures','localnet fixtures')
    p.write_text(s)
report_modules=[root/'web/lib/server/report-handler.ts',root/'web/lib/server/report-sources.ts',root/'src/report.ts',root/'src/report-pdf.ts']
for p in report_modules:
    originals[p]=p.read_text()
    s=originals[p].replace("'devnet'","'localnet'").replace('Devnet','Localnet').replace('DEVNET','LOCALNET').replace('devnet-fixture','localnet-fixture').replace('devnet-test-receipts','localnet-test-receipts')
    if p.name=='report.ts':
        a="    chainExplorerUrl:'https://explorer.solana.com/tx/'+receipt.signature+(devnet?'?cluster=devnet':''),"
        b="    chainExplorerUrl:devnet?('/api/receipt?cluster=localnet&signature='+encodeURIComponent(receipt.signature)):('https://explorer.solana.com/tx/'+receipt.signature),"
        assert s.count(a)==1
        s=s.replace(a,b)
    p.write_text(s)
patch=[]
for p,prev in originals.items():
    rel=str(p.relative_to(root))
    patch.extend(difflib.unified_diff(prev.splitlines(True),p.read_text().splitlines(True),fromfile='a/'+rel,tofile='b/'+rel))
(root.parent/'proof/local-http-overlay.patch').write_text(''.join(patch))
