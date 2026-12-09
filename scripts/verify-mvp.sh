#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
python3 scripts/check-secrets.py
npm run check
npm test
npm --prefix web test
npm --prefix web run build
test -s onchain/target/deploy/last_bid.so || { printf '%s\n' 'Build the SBF from onchain/README.md, or use the exact checked emulator binary in the private package.' >&2; exit 1; }
npm --prefix onchain test
