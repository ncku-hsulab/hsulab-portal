import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { TERMINAL_COOP, TERMINAL_CSP } from "../terminal-headers";

// The terminal document's headers are set in three places (terminal-headers.ts, which dev and
// `vite preview` use; nginx; the Portal proxy's terminal-origin middleware). They must stay equal,
// and the document must keep revalidating so a new release reaches a fresh load.
const nginx = readFileSync(new URL("../../../deploy/dashboard.conf", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../../../deploy/k8s/render.mjs", import.meta.url), "utf8");

/** The body of nginx's `location = /terminal.html { … }` block. */
const nginxTerminalBlock = /location = \/terminal\.html \{([\s\S]*?)\n  \}/.exec(nginx)?.[1] ?? "";

function nginxHeader(name: string): string | undefined {
  const pattern = new RegExp(`add_header ${name} "([^"]+)" always;`);
  return pattern.exec(nginxTerminalBlock)?.[1];
}

test("nginx serves the terminal document with the same CSP and COOP", () => {
  expect(nginxHeader("Content-Security-Policy")).toBe(TERMINAL_CSP);
  expect(nginxHeader("Cross-Origin-Opener-Policy")).toBe(TERMINAL_COOP);
});

test("the Portal proxy's terminal-origin middleware sets the same CSP and COOP", () => {
  const csp = /const terminalCsp =\s*"([^"]+)"/.exec(proxy)?.[1];
  expect(csp).toBe(TERMINAL_CSP);
  expect(proxy).toContain('"Cross-Origin-Opener-Policy": "same-origin"');
  expect(TERMINAL_COOP).toBe("same-origin");
});

test("the terminal document revalidates on every load (hashed assets carry the cache)", () => {
  expect(nginxHeader("Cache-Control")).toBe("no-cache");
});

test("the strict CSP keeps scripts and styles to the same origin", () => {
  expect(TERMINAL_CSP).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(TERMINAL_CSP).toContain("style-src 'self'");
  expect(TERMINAL_CSP).not.toContain("unsafe-inline");
});
