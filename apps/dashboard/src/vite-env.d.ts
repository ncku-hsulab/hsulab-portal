/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The release tag the dashboard was built from (Dockerfile); absent in development. */
  readonly VITE_PORTAL_VERSION?: string;
}
