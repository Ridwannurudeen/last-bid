#!/usr/bin/env python3
"""Fast, offline credential guard. Use gitleaks as a separate pre-publish history scan."""
from pathlib import Path
import re, subprocess, sys
ROOT = Path(__file__).resolve().parents[1]
SKIP = {'.git','.next','target','node_modules','artifacts','__pycache__'}
NAME = re.compile(r'(?:^|/)(?:\.env(?:$|\.)|[^/]*-keypair\.json$|(?:id_rsa|id_ed25519)(?:$|\.))')
TOKEN = re.compile(rb'-----BEGIN (?:OPENSSH|RSA|EC|DSA|ENCRYPTED )?PRIVATE KEY-----|\bgh[pousr]_[A-Za-z0-9]{28,}\b|\bgithub_pat_[A-Za-z0-9_]{35,}\b|\bAKIA[A-Z0-9]{16}\b')
ASSIGN = re.compile(rb'^[ \t]*(?:export[ \t]+)?(?:COINGECKO_API_KEY|JUPITER_API_KEY|LAST_BID_(?:DEVNET|MAINNET)_EVIDENCE_SIGNER_BASE64|LAST_BID_KV_REST_TOKEN|LAST_BID_GATE_RECEIPT_BASE64)[ \t]*=[ \t]*["\']?[^\s"\'#$][^\s"\'#]{10,}',re.M)
KEYFILE = re.compile(rb'^\s*\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]\s*$')

def blocked(path, data):
    return not path.endswith('.env.example') and bool(NAME.search(path)) or bool(TOKEN.search(data) or ASSIGN.search(data) or (path.endswith('.json') and KEYFILE.search(data)))

def run():
    if '--cached' in sys.argv:
        entries=subprocess.check_output(['git','diff','--cached','--name-only','--diff-filter=ACMR','-z'],cwd=ROOT).split(b'\0')
        data=((n.decode(),subprocess.check_output(['git','show',':'+n.decode()],cwd=ROOT)) for n in entries if n)
    else:
        def src():
            import os
            for base,dirs,files in os.walk(ROOT):
                dirs[:]=[d for d in dirs if d not in SKIP]
                for f in files:
                    p=Path(base)/f
                    if p.is_file() and not p.is_symlink() and (p.stat().st_size<=5_000_000 or NAME.search(str(p.relative_to(ROOT)))):
                        yield p.relative_to(ROOT).as_posix(),p.read_bytes() if p.stat().st_size<=5_000_000 else b''
        data=src()
    bad=[n for n,b in data if blocked(n,b)]
    for p in bad: print('Potential credential material:',p,file=sys.stderr)
    print('Secret guard:', 'failed' if bad else 'passed')
    return bool(bad)
if __name__=='__main__': sys.exit(run())
