#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
python3 scripts/check-secrets.py
npm run test:ci
npm run test:program