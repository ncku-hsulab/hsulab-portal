#!/bin/sh
# Builds the web terminal's WASM client (hsulab-connect-protocol cmd/webterm) into public/webterm/.
#   scripts/webterm.sh                 the version pinned in webterm.version, from the Go module proxy
#   WEBTERM_SRC=../path scripts/webterm.sh   a local hsulab-connect-protocol checkout (development)
# Output: webterm.wasm, webterm.wasm.gz (nginx gzip_static) and the Go toolchain's wasm_exec.js.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
out="$here/public/webterm"
version=$(tr -d '[:space:]' < "$here/webterm.version")
mkdir -p "$out"
flags="-s -w -X main.version=$version"
if [ -n "${WEBTERM_SRC:-}" ]; then
  build_dir="$WEBTERM_SRC"
  (cd "$build_dir" && GOOS=js GOARCH=wasm go build -trimpath -ldflags="$flags -X main.version=$version+local" -o "$out/webterm.wasm" ./cmd/webterm)
else
  work=$(mktemp -d)
  build_dir="$work"
  trap 'rm -rf "$work"' EXIT
  (
    cd "$work"
    go mod init webterm-build >/dev/null 2>&1
    go get "github.com/ncku-hsulab/hsulab-connect-protocol/cmd/webterm@$version" >/dev/null 2>&1
    GOOS=js GOARCH=wasm go build -trimpath -ldflags="$flags" -o "$out/webterm.wasm" github.com/ncku-hsulab/hsulab-connect-protocol/cmd/webterm
  )
fi
# wasm_exec.js must come from the toolchain that built the module (its go.mod may select a newer one).
root=$(cd "$build_dir" && go env GOROOT)
if [ -f "$root/lib/wasm/wasm_exec.js" ]; then cp "$root/lib/wasm/wasm_exec.js" "$out/"; else cp "$root/misc/wasm/wasm_exec.js" "$out/"; fi
gzip -9 -k -f "$out/webterm.wasm"
echo "webterm $version: $(wc -c < "$out/webterm.wasm") bytes, $(wc -c < "$out/webterm.wasm.gz") gzip"
