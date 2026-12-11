#!/usr/bin/env bash
# Committed source only. The validator and web service run in a private loopback-only namespace.
set -euo pipefail
umask 077
die() { printf '%s\n' "$*" >&2; exit 1; }
script="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
repo="$(cd "$script/../.." && pwd -P)"
base="$HOME/.local/opt/last-bid-toolchain"
test "$(uname -s):$(uname -m)" = Linux:x86_64 || die 'Run with x86_64 Linux or the existing x86_64 WSL2 Ubuntu distro.'
for exe in git node npm rustc rustup cargo python3 curl tar bzip2 sha256sum readelf flock unshare ip setsid; do
  command -v "$exe" >/dev/null || die "Required on-device prerequisite not installed: $exe"
done
node -e 'const [major,minor]=process.versions.node.split(".").map(Number);process.exit(major>24||major===24&&minor>=10?0:1)' || die 'This project requires Node 24.10 or later.'
unshare --user --map-root-user --net sh -c 'ip link set lo up' || die 'Local network-namespace isolation is unavailable; refusing to run any validator.'
[[ $# -le 2 ]] || die 'Usage: bash onchain/local-validator/run.sh [commit [hold|sales-only]]'
profile="${2:-hold}"
[[ "$profile" == hold || "$profile" == sales-only ]] || die 'Use hold or sales-only for the rehearsal profile.'
g() { git -c safe.directory="$repo" -C "$repo" "$@"; }
revision="$(g rev-parse --verify --end-of-options "${1:-HEAD}^{commit}")"
harness=onchain/local-validator
g cat-file blob "$revision:$harness/run.sh" 2>/dev/null | cmp --silent - "$script/run.sh" ||
  die 'Validator runner differs from the selected commit. Run the runner from a checkout of that commit.'
for name in runtime.sh overlay.py rehearsal.mjs pause-rehearsal.mjs; do
  [[ "$(g cat-file -t "$revision:$harness/$name" 2>/dev/null)" == blob ]] ||
    die "Selected commit does not contain $harness/$name."
done
mkdir -p "$base/agave-4.4.2" "$base/platform-1.57" "$base/platform-cache/v1.57"
exec 9>"$base/toolchain-install.lock"
flock 9
dl() {
  local url="$1" path="$2" digest="$3"
  if [[ ! -f "$path" ]]; then
    curl --proto '=https' --fail --location --silent --show-error --retry 2 --max-time 240 "$url" -o "$path.part"
    printf '%s  %s\n' "$digest" "$path.part" | sha256sum --check
    mv -- "$path.part" "$path"
  fi
  printf '%s  %s\n' "$digest" "$path" | sha256sum --check
}
verify() { printf '%s  %s\n' "$1" "$2" | sha256sum --check; }
agave="$base/agave-4.4.2"
abin="$agave/solana-release/bin"
a=solana-release-x86_64-unknown-linux-gnu.tar.bz2
dl "https://github.com/anza-xyz/agave/releases/download/v4.4.2/$a" "$agave/$a" 165d29fa81f8a0bce57c647124e38b3e0f1a03fedbb29c2d197df1a780467b1b
[[ -x "$abin/solana-test-validator" ]] || tar -xjf "$agave/$a" -C "$agave"
verify 155a5b35c8bf9601c84b968ed657383c03a77fd40b558ab9362a1d611ff9c5be "$abin/solana"
verify 0aa5970730b3f085b2fc38b60a602f5650ad220f9352b4416b46109cb53d7864 "$abin/solana-test-validator"
verify 473b2d09efa9a952eed1fa3784e6cd00730c8ddefe66938e35ba59ddedb0a8f2 "$abin/solana-keygen"
verify a5ca2a5f9489656171d6ec8308cf77197ba99452d9672496757880d66870e98f "$abin/cargo-build-sbf"
platform="$base/platform-1.57"
p=platform-tools-linux-x86_64.tar.bz2
dl "https://github.com/anza-xyz/platform-tools/releases/download/v1.57/$p" "$platform/$p" b0f7af104adf726fff2a6a09ea2eb2f2d2965c92295f4d7388c08d140e0c2b00
if [[ ! -x "$platform/unpacked/llvm/bin/llvm-objcopy" ]]; then
  mkdir -p "$platform/unpacked"
  tar -xjf "$platform/$p" -C "$platform/unpacked"
fi
verify f7a4ec1b62e27fa990de4c9bd3c38eb7a5ba0a4f41b2e0929a0631c68c9c6e78 "$platform/unpacked/rust/bin/rustc"
destination="$base/platform-cache/v1.57/platform-tools"
[[ -e "$destination" ]] || ln -s "$platform/unpacked" "$destination"
[[ "$(realpath "$destination")" == "$(realpath "$platform/unpacked")" ]] || die 'Unexpected platform-tools installation target.'
flock -u 9
exec 9>&-
r="$(mktemp -d /tmp/lastbid-acceptance.XXXXXX)"
install -d -m 700 "$r/source" "$r/fixture-keys" "$r/proof"
printf 'Local fixture workspace (not safe to share wholesale): %s\n' "$r"
printf '%s\n' "$revision" > "$r/proof/source-commit.txt"
g archive "$revision" | tar -xf - -C "$r/source"
cp -- "$r/source/$harness/runtime.sh" "$r/runtime.sh"
cp -- "$r/source/$harness/overlay.py" "$r/overlay.py"
cp -- "$r/source/$harness/rehearsal.mjs" "$r/source/onchain/validator-rehearsal.mjs"
cp -- "$r/source/$harness/pause-rehearsal.mjs" "$r/source/onchain/validator-pause-rehearsal.mjs"
export PATH="$abin:$PATH"
solana-keygen new --no-bip39-passphrase --silent --outfile "$r/fixture-keys/program.json" >/dev/null
program="$(solana-keygen pubkey "$r/fixture-keys/program.json")"
python3 - "$r/source" "$program" <<'PY'
from pathlib import Path
import sys
a=Path(sys.argv[1])/'onchain'
old='Hob9aPi4eZqxYaCd8Mp5CHM6yHfrUy51itfjREr31yjt'
for f in [a/'Anchor.toml',a/'programs/last-bid/Cargo.toml',a/'programs/last-bid/src/lib.rs']:
    s=f.read_text()
    n=s.replace(old,sys.argv[2]).replace('0.31.1','0.31.3')
    assert s != n, f
    f.write_text(n)
# Pinned, minimal compiler compatibility overlay. No resolution/update is allowed.
lock=a/'Cargo.lock'
data=lock.read_text()
source='source = "registry+https://github.com/rust-lang/crates.io-index"'
for name,old_sum,new_sum in [
    ('anchor-lang','e6bab117055905e930f762c196e08f861f8dfe7241b92cee46677a3b15561a0a','6c4c1191b5346b219b20b11fa4afae47cde33e6a0cad502678e70039f5288099'),
    ('anchor-spl','3c08cb5d762c0694f74bd02c9a5b04ea53cefc496e2c27b3234acffca5cd076b','eaeb332bf97f9825d90dd580d868c47f0e34652e1886411346803fcba64c98fc'),
]:
    begin=f'[[package]]\nname = "{name}"\n'
    expect=begin+f'version = "0.31.1"\n{source}\nchecksum = "{old_sum}"\n'
    new=begin+f'version = "0.31.3"\n{source}\nchecksum = "{new_sum}"\n'
    if data.count(expect)!=1 or data.count(begin)!=1:
        raise SystemExit(f'Unexpected {name} Cargo.lock state; revalidate compiler overlay.')
    data=data.replace(expect,new)
lock.write_text(data)
PY
printf '%s\n' "$program" >"$r/proof/program-address.txt"
(
  cd "$r/source/onchain"
  host="$(rustc --print sysroot)"
  export SOLANA_PLATFORM_TOOLS_DIR="$base/platform-cache" RUSTUP_HOME="$r/rustup" RUSTUP_TOOLCHAIN=host-last-bid
  rustup toolchain link host-last-bid "$host"
  cargo-build-sbf --arch v3 --tools-version v1.57 --skip-tools-install --jobs 4 --sbf-out-dir "$r/build" -- --locked > "$r/proof/sbf-build.log" 2>&1 || { tail -60 "$r/proof/sbf-build.log"; exit 1; }
)
readelf -h "$r/build/last_bid.so" | grep -Eq 'Flags:.*0x3,' || die 'Expected native SBPFv3 ELF.'
for target in onchain web; do
  npm --prefix "$r/source/$target" ci --no-audit --no-fund > "$r/proof/$target-npm-ci.log" 2>&1 || { tail -35 "$r/proof/$target-npm-ci.log"; exit 1; }
done
export LAST_BID_LOCAL_VALIDATOR_TOOLCHAIN="$base"
unshare --user --map-root-user --net bash -c '
  set -e
  ip link set lo up
  ip -brief addr >"$1/proof/network-interfaces.txt"
  test "$(ip -o link show | wc -l)" -eq 1
  exec bash "$1/runtime.sh" "$2"
' bash "$r" "$profile"
python3 - "$r" "$revision" "$(g rev-parse "$revision^{tree}")" "$profile" "$program" \
  "$(node --version)" "$(npm --version)" "$(rustc --version)" <<'PY'
from hashlib import sha256
import json
from pathlib import Path
import sys

root, revision, tree, profile, program, node, npm, rust = sys.argv[1:]
root = Path(root)
paths = [
    'source/onchain/local-validator/run.sh',
    'runtime.sh', 'overlay.py', 'source/onchain/validator-rehearsal.mjs',
    'source/onchain/validator-pause-rehearsal.mjs', 'source/web/lib/server/program-pause.ts',
    'source/onchain/Anchor.toml', 'source/onchain/programs/last-bid/Cargo.toml',
    'source/onchain/programs/last-bid/src/lib.rs',
    'source/onchain/Cargo.lock', 'source/onchain/package-lock.json',
    'source/web/package-lock.json', 'proof/local-http-overlay.patch',
    'build/last_bid.so', 'proof/deployed.so', 'proof/network-interfaces.txt',
    'proof/settlement-result.json', 'proof/restart-result.json', 'proof/pause-result.json',
    'proof/report.json', 'proof/report.csv', 'proof/report.pdf',
]
inputs_and_outputs = {}
for name in paths:
    data = (root / name).read_bytes()
    inputs_and_outputs[name] = {'sha256': sha256(data).hexdigest(), 'bytes': len(data)}
if inputs_and_outputs['build/last_bid.so'] != inputs_and_outputs['proof/deployed.so']:
    raise SystemExit('Deployed program differs from the built ELF.')
manifest = {
    'schema': 'last-bid-local-acceptance/1',
    'source': {'commit': revision, 'tree': tree},
    'profile': profile,
    'program': program,
    'toolchain': {'agave': '4.4.2', 'sbfPlatformTools': '1.57',
                  'node': node, 'npm': npm, 'hostRust': rust},
    'files': inputs_and_outputs,
}
(root / 'proof/manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
PY
printf 'Local proof: %s\n' "$r/proof/settlement-result.json"
printf 'Archive restart proof: %s\n' "$r/proof/restart-result.json"
printf 'Program pause proof: %s\n' "$r/proof/pause-result.json"
printf 'Acceptance manifest: %s\n' "$r/proof/manifest.json"
