import { randomBytes } from "node:crypto";
import type { Plugin } from "vite";

/**
 * Response headers of the terminal document only (PROTOCOL.md 12.8). Production sets the same
 * values twice: nginx (`deploy/dashboard.conf`) and the Portal proxy's `terminal-origin`
 * middleware (`deploy/k8s/render.mjs`), which would otherwise replace the CSP with the site-wide
 * one. `test/terminal-headers.test.ts` keeps the three copies equal.
 */

export const TERMINAL_DOCUMENT = "/terminal.html";

export const TERMINAL_CSP =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://connect.hsulab.net wss://connect.hsulab.net; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export const TERMINAL_COOP = "same-origin";

/** The CSP with extra sources added to directives (development only). */
export function extendCsp(csp: string, extra: Record<string, string[]>): string {
  return csp
    .split(";")
    .map((part) => part.trim())
    .map((part) => {
      const [name = ""] = part.split(" ");
      const more = extra[name];
      return more?.length ? `${part} ${more.join(" ")}` : part;
    })
    .join("; ");
}

/**
 * Serves `/terminal.html` with its headers in `vite` and `vite preview`.
 *
 * - `vite preview` (a production build): exactly the production CSP, plus the mock Connect
 *   origin in connect-src when `VITE_CONNECT_ORIGIN` points at one.
 * - `vite` (dev): the same, plus a per-run nonce for the scripts and styles Vite itself inlines
 *   (its client and React Refresh), set through `html.cspNonce` for dev only.
 */
export function terminalHeaders(): Plugin {
  const nonce = randomBytes(16).toString("base64");
  const mockConnect = process.env.VITE_CONNECT_ORIGIN;
  const connectExtra = mockConnect ? [new URL(mockConnect).origin] : [];
  const previewCsp = extendCsp(TERMINAL_CSP, { "connect-src": connectExtra });
  const devCsp = extendCsp(TERMINAL_CSP, {
    "script-src": [`'nonce-${nonce}'`],
    "style-src": [`'nonce-${nonce}'`],
    "connect-src": connectExtra,
  });
  const headers =
    (csp: string) =>
    (
      req: { url?: string },
      res: { setHeader: (name: string, value: string) => void },
      next: () => void,
    ) => {
      if (new URL(req.url ?? "/", "http://localhost").pathname === TERMINAL_DOCUMENT) {
        res.setHeader("Content-Security-Policy", csp);
        res.setHeader("Cross-Origin-Opener-Policy", TERMINAL_COOP);
      }
      next();
    };
  return {
    name: "terminal-headers",
    config: (_, { command }) => (command === "serve" ? { html: { cspNonce: nonce } } : {}),
    configureServer: (server) => void server.middlewares.use(headers(devCsp)),
    configurePreviewServer: (server) => void server.middlewares.use(headers(previewCsp)),
  };
}
