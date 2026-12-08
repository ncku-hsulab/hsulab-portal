#!/bin/sh
# Builds the web terminal's WASM client (hsulab-connect-protocol cmd/webterm) into public/webterm/.
#   scripts/webterm.sh                 the version pinned in webterm.version, from the Go module proxy
#   WEBTERM_SRC=../path scripts/webterm.sh   a local hsulab-connect-protocol checkout (development):
#                                      it must be clean and checked out at the tag webterm.version names
# Output: webterm.wasm, webterm.wasm.gz (nginx gzip_static) and the Go toolchain's wasm_exec.js.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
out="$here/public/webterm"
version=$(tr -d '[:space:]' < "$here/webterm.version")
mkdir -p "$out"
flags="-s -w -X main.version=$version"

fail() {
  echo "webterm: $*" >&2
  exit 1
}

# A local checkout is built only when it is exactly the pinned release: no uncommitted or untracked
# changes, and HEAD is the commit the version tag names.
check_checkout() {
  dir=$1
  git -C "$dir" rev-parse --git-dir >/dev/null 2>&1 || fail "$dir is not a git checkout"
  [ -z "$(git -C "$dir" status --porcelain)" ] || fail "$dir has uncommitted or untracked changes"
  head=$(git -C "$dir" rev-parse HEAD)
  tagged=$(git -C "$dir" rev-parse -q --verify "refs/tags/$version^{commit}" 2>/dev/null || true)
  [ -n "$tagged" ] || fail "$dir has no tag $version (webterm.version)"
  [ "$head" = "$tagged" ] || fail "$dir is at $head, not at tag $version ($tagged)"
}

if [ -n "${WEBTERM_SRC:-}" ]; then
  build_dir="$WEBTERM_SRC"
  check_checkout "$build_dir"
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

# The toolchain that built the module (its go.mod may select a newer one) supplies wasm_exec.js,
# and the wasm must carry that toolchain's runtime version. `go version -m` cannot read a wasm
# file ("unrecognized file format"), so the version string the Go runtime compiles in is checked.
toolchain=$(cd "$build_dir" && go env GOVERSION)
root=$(cd "$build_dir" && go env GOROOT)
case "$toolchain" in go1.*) ;; *) fail "unexpected Go toolchain version: $toolchain" ;; esac
grep -a -q -F "$toolchain" "$out/webterm.wasm" || fail "webterm.wasm was not built by $toolchain"
if [ -f "$root/lib/wasm/wasm_exec.js" ]; then cp "$root/lib/wasm/wasm_exec.js" "$out/"; else cp "$root/misc/wasm/wasm_exec.js" "$out/"; fi
gzip -9 -k -f "$out/webterm.wasm"
echo "webterm $version ($toolchain): $(wc -c < "$out/webterm.wasm") bytes, $(wc -c < "$out/webterm.wasm.gz") gzip"
