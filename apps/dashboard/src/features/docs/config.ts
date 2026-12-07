/**
 * Where the docs live: the docs site (hsulab-docs), at one address behind the gateway's 單一登入
 * (2026-12-07). Portal keeps no docs of its own; ⓘ keeps one line and links there. `env` is
 * absent where tests bundle the code without Vite.
 */
export const DOCS_SITE = (import.meta.env?.VITE_DOCS_ORIGIN || "https://docs.hsulab.net").replace(
  /\/+$/,
  "",
);
