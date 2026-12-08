import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/**
 * The web terminal's WASM client (hsulab-connect-protocol `cmd/webterm`), built into
 * `public/webterm/` by `scripts/webterm.sh` (the Docker build runs it from the pinned version in
 * `webterm.version`). This plugin defines `__WEBTERM__`: the two file paths with SHA-384
 * integrity values, so the page refuses a file that changed after the build. Without the files
 * the constant is null and the terminal says it is not available.
 */

const dir = fileURLToPath(new URL("./public/webterm/", import.meta.url));

export type WebtermAssets = {
  wasm: string;
  exec: string;
  wasmIntegrity: string;
  execIntegrity: string;
} | null;

function sri(bytes: Buffer) {
  return `sha384-${createHash("sha384").update(bytes).digest("base64")}`;
}

export function readWebtermAssets(): WebtermAssets {
  const wasm = `${dir}webterm.wasm`;
  const exec = `${dir}wasm_exec.js`;
  if (!existsSync(wasm) || !existsSync(exec)) return null;
  const wasmBytes = readFileSync(wasm);
  const execBytes = readFileSync(exec);
  // The query busts caches when the build changes; the integrity value is what protects.
  const tag = createHash("sha256").update(wasmBytes).update(execBytes).digest("hex").slice(0, 12);
  return {
    wasm: `/webterm/webterm.wasm?v=${tag}`,
    exec: `/webterm/wasm_exec.js?v=${tag}`,
    wasmIntegrity: sri(wasmBytes),
    execIntegrity: sri(execBytes),
  };
}

export function webtermAssets(): Plugin {
  return {
    name: "webterm-assets",
    config() {
      return { define: { __WEBTERM__: JSON.stringify(readWebtermAssets()) } };
    },
  };
}
