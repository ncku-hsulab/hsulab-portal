/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The release tag the dashboard was built from (Dockerfile); absent in development. */
  readonly VITE_PORTAL_VERSION?: string;
  /** The docs site; https://docs.hsulab.net when unset (features/docs/config.ts). */
  readonly VITE_DOCS_ORIGIN?: string;
}

/** The web terminal's WASM files and their SRI values (webterm-assets.ts); null when not built in. */
declare const __WEBTERM__: {
  wasm: string;
  exec: string;
  wasmIntegrity: string;
  execIntegrity: string;
} | null;
