/**
 * Loads the WASM client (hsulab-connect-protocol `cmd/webterm`) once per page. Both files are
 * served from this origin (CSP `script-src 'self' 'wasm-unsafe-eval'`) and checked against the
 * SHA-384 the build computed (`webtermAssets` in vite.config.ts): a changed file does not run.
 */

import type { MemberKeys } from "./genesis";

export type WebtermState = "connecting" | "connected" | "closed";

export type WebtermConfig = {
  relayURL: string;
  userId: string;
  machineId: string;
  grantId: string;
  terminalKeyId: string;
  proof: string;
  targetNoiseKey: string;
  machinePublicKey: string;
  genesisKeyId: string;
  /** JSON of the machine's enrollment approval bundle (the version-1 genesis), as Connect returns it. */
  genesis: string;
  /** `sha256:` passkey key IDs from Portal for the genesis owner (and LAB administrators). */
  trustAnchors: string[];
  /** Portal's member keys as `GET /connect-bridge/stream-keys` lists them, unchanged. */
  memberKeys: MemberKeys;
  /** The page's host: the passkey RP ID the genesis signatures are checked against. */
  rpId: string;
  hostKeys: string;
  sshUser: string;
  sshCertificate: string;
  sshPublicKey: string;
  noisePublicKey: string;
  cols: number;
  rows: number;
  term: string;
  signHello(message: Uint8Array): Promise<Uint8Array>;
  noiseDH(peer: Uint8Array): Promise<Uint8Array>;
  sshSign(data: Uint8Array): Promise<Uint8Array>;
  onData(bytes: Uint8Array): void;
  onState(state: WebtermState, detail?: string): void;
  onLatency(ms: number): void;
};

/** Call the methods on the handle itself: after the session ends they are swapped for no-ops. */
export type WebtermHandle = {
  write(data: Uint8Array | string): void;
  resize(cols: number, rows: number): void;
  close(): void;
};

export type Webterm = { version: string; open(config: WebtermConfig): WebtermHandle };

declare global {
  // Set by wasm_exec.js and the WASM client.
  var Go: new () => {
    importObject: WebAssembly.Imports;
    run(instance: WebAssembly.Instance): Promise<void>;
  };
  var hsulabWebterm: Webterm | undefined;
}

let loading: Promise<Webterm> | null = null;

/** Null when this build has no client (the files were not built in). */
export const webtermAvailable = () => __WEBTERM__ !== null;

export function loadWebterm(): Promise<Webterm> {
  loading ??= load().catch((failure: unknown) => {
    loading = null;
    throw failure;
  });
  return loading;
}

async function load(): Promise<Webterm> {
  const assets = __WEBTERM__;
  if (!assets) throw new Error("webterm_unavailable");
  if (!globalThis.Go) await loadScript(assets.exec, assets.execIntegrity);
  const response = fetch(assets.wasm, {
    integrity: assets.wasmIntegrity,
    credentials: "same-origin",
  });
  const go = new Go();
  const { instance } = await WebAssembly.instantiateStreaming(response, go.importObject);
  void go.run(instance);
  // main() sets the global before it blocks; give the runtime a turn to get there.
  for (let tries = 0; tries < 50 && !globalThis.hsulabWebterm; tries++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  const api = globalThis.hsulabWebterm;
  if (!api) throw new Error("webterm_start_failed");
  return api;
}

function loadScript(src: string, integrity: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.integrity = integrity;
    script.crossOrigin = "anonymous";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("webterm_script_failed"));
    document.head.append(script);
  });
}
