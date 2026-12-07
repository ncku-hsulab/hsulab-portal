/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The release tag the dashboard was built from (Dockerfile); absent in development. */
  readonly VITE_PORTAL_VERSION?: string;
  /** The docs site; https://docs.hsulab.net when unset (features/docs/config.ts). */
  readonly VITE_DOCS_ORIGIN?: string;
}
