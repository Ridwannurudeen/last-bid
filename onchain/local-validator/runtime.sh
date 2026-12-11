#!/usr/bin/env bash
# Do not allow caller-supplied Bash tracing to expose the disposable attestor.
set +x
set -euo pipefail
umask 077
r="$(cd "$(dirname "$0")" && pwd)"
profile="${1:?set by run.sh}"
base="${LAST_BID_LOCAL_VALIDATOR_TOOLCHAIN:?set by run.sh}"
export PATH="$base/agave-4.4.2/solana-release/bin:$PATH"
export NO_PROXY=127.0.0.1,localhost

# Run only where the network namespace truly has no interface but loopback.
test "$(ip -o link show | wc -l)" -eq 1
ip -o -4 addr show dev lo | grep -q '127.0.0.1/8'
rpc=http://127.0.0.1:24999
key="$r/fixture-keys"
proof="$r/proof"
export HOME="$r/runtime-home"
mkdir -p "$HOME" "$r/evidence"
test -f "$r/build/last_bid.so"
for name in genesis-funder admin buffer; do
  solana-keygen new --no-bip39-passphrase --silent --outfile "$key/$name.json" >/dev/null
done
setsid solana-test-validator --mint "$(solana-keygen pubkey "$key/genesis-funder.json")" --ledger "$r/ledger" --bind-address 127.0.0.1 --rpc-port 24999 --faucet-port 25070 --gossip-port 25001 --dynamic-port-range 25010-25060 >"$proof/validator.log" 2>&1 &
v=$!
trap '[[ -z "${w:-}" ]] || kill -- "-$w" 2>/dev/null || true; kill -- "-$v" 2>/dev/null || true' EXIT
for i in {1..30}; do
  kill -0 "$v" 2>/dev/null || { tail -25 "$proof/validator.log"; exit 1; }
  if curl -fsS --noproxy '*' -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"getGenesisHash"}' "$rpc" >"$proof/genesis.json" 2>/dev/null; then break; fi
  sleep 1
done
genesis="$(node -p "require(process.argv[1]).result" "$proof/genesis.json")"
[[ "$genesis" =~ ^[1-9A-HJ-NP-Za-km-z]{32,44}$ ]]
[[ "$genesis" != EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG && "$genesis" != 5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d ]]
# Keep the actual admin balance within JavaScript's exact integer range for pause verification.
solana --url "$rpc" --keypair "$key/genesis-funder.json" --commitment finalized transfer --allow-unfunded-recipient "$(solana-keygen pubkey "$key/admin.json")" 100 --output json >"$r/admin-funding.json"
solana --url "$rpc" --keypair "$key/admin.json" --commitment finalized program deploy "$r/build/last_bid.so" --program-id "$key/program.json" --buffer "$key/buffer.json" --upgrade-authority "$key/admin.json" --use-rpc --output json > "$proof/deploy.json" 2>"$r/deploy-private.stderr"
program="$(solana-keygen pubkey "$key/program.json")"
solana --url "$rpc" --keypair "$key/admin.json" --commitment finalized program dump "$program" "$proof/deployed.so" >/dev/null
cmp "$r/build/last_bid.so" "$proof/deployed.so"
sha256sum "$proof/deployed.so" >"$proof/deployed.sha256"
node "$r/source/onchain/validator-rehearsal.mjs" setup "$r" "$profile"
python3 "$r/overlay.py" "$r/source" "$genesis" 24999
mints="$(node -p "require(process.argv[1]).mintAddresses.join(',')" "$proof/fixture.json")"
lookup="$(node -p "require(process.argv[1]).lookupTable" "$proof/fixture.json")"
start_web() {
  local stage="$1" i
  (
    cd "$r/source/web"
    exec setsid env -i HOME="$HOME" PATH="$PATH" NO_PROXY='127.0.0.1,localhost' NEXT_TELEMETRY_DISABLED=1 \
      LAST_BID_LOCALNET_PROGRAM_ID="$program" NEXT_PUBLIC_LAST_BID_LOCALNET_PROGRAM_ID="$program" \
      LAST_BID_LOCALNET_RPC_URL="$rpc" LAST_BID_LOCALNET_FIXTURE_MINTS="$mints" LAST_BID_LOCALNET_ALT_ADDRESS="$lookup" \
      LAST_BID_LOCALNET_EVIDENCE_SIGNER_BASE64="$2" LAST_BID_EVIDENCE_DIRECTORY="$r/evidence" \
      node node_modules/next/dist/bin/next dev --webpack -H 127.0.0.1 -p 24888
  )> "$proof/web-$stage.log" 2>&1 &
  w=$!
  for i in {1..18}; do
    kill -0 "$w" 2>/dev/null || break
    if curl -fsS --noproxy '*' --max-time 8 http://127.0.0.1:24888/api/sell-tx >"$proof/$stage-readiness.json" 2>/dev/null; then return; fi
    sleep 2
  done
  tail -50 "$proof/web-$stage.log"
  return 1
}
start_web initial "$(node -p "Buffer.from(require(process.argv[1])).toString('base64')" "$key/attestor.json")"
node "$r/source/onchain/validator-pause-rehearsal.mjs" "$r" "$profile"
node "$r/source/onchain/validator-rehearsal.mjs" exercise "$r" "$profile"
kill -- "-$w"
wait "$w" || true
unset w
start_web restart ''
node "$r/source/onchain/validator-rehearsal.mjs" recover "$r" "$profile"
