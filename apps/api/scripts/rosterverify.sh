#!/bin/sh
# Builds the admin-roster verifier (hsulab-connect-protocol cmd/rosterverify) as WASI into apps/api/wasm/.
#   scripts/rosterverify.sh                      the version pinned in rosterverify.version, from the Go module proxy
#   ROSTERVERIFY_SRC=../path scripts/rosterverify.sh   a local checkout (development): it must be clean and at that tag
# Output: wasm/rosterverify.wasm, which apps/api/src/lib/admin-roster-chain.ts runs with node:wasi.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
out="$here/wasm"
version=$(tr -d '[:space:]' < "$here/rosterverify.version")
mkdir -p "$out"
flags="-s -w -X main.version=$version"

fail() {
  echo "rosterverify: $*" >&2
  exit 1
}

check_checkout() {
  dir=$1
  git -C "$dir" rev-parse --git-dir >/dev/null 2>&1 || fail "$dir is not a git checkout"
  [ -z "$(git -C "$dir" status --porcelain)" ] || fail "$dir has uncommitted or untracked changes"
  head=$(git -C "$dir" rev-parse HEAD)
  tagged=$(git -C "$dir" rev-parse -q --verify "refs/tags/$version^{commit}" 2>/dev/null || true)
  [ -n "$tagged" ] || fail "$dir has no tag $version (rosterverify.version)"
  [ "$head" = "$tagged" ] || fail "$dir is at $head, not at tag $version ($tagged)"
}

if [ -n "${ROSTERVERIFY_SRC:-}" ]; then
  check_checkout "$ROSTERVERIFY_SRC"
  (cd "$ROSTERVERIFY_SRC" && GOOS=wasip1 GOARCH=wasm go build -trimpath -ldflags="$flags" -o "$out/rosterverify.wasm" ./cmd/rosterverify)
else
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  (
    cd "$work"
    go mod init rosterverify-build >/dev/null 2>&1
    go get "github.com/ncku-hsulab/hsulab-connect-protocol/cmd/rosterverify@$version" >/dev/null 2>&1
    GOOS=wasip1 GOARCH=wasm go build -trimpath -ldflags="$flags" -o "$out/rosterverify.wasm" github.com/ncku-hsulab/hsulab-connect-protocol/cmd/rosterverify
  )
fi
echo "rosterverify $version: $(wc -c < "$out/rosterverify.wasm") bytes"
