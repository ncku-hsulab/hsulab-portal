import { installConstructedStyles } from "./csp-styles";

/**
 * The terminal document's entry (`terminal.html`, PROTOCOL.md 12.8). It is its own page under a
 * strict CSP and never framed; it loads only what the terminal needs, not the dashboard shell.
 * Its stylesheet is linked from terminal.html (render-blocking: the first frame has the
 * background, so opening and leaving never flash white).
 *
 * Constructed styles go in first, then the app is imported. A static import would not do: the
 * bundler runs shared chunks (Sonner inserts its <style> when evaluated) before the entry's own
 * code, and that insertion is a CSP violation.
 */
installConstructedStyles();
void import("./boot");
