/**
 * The HTML pages Portal serves outside the dashboard: sign-in and sign-out steps of the
 * identity endpoints, and the gateway's maintenance, callback and sign-out pages. They carry no
 * external assets and only inline styles (and, where a caller adds one, a nonce'd script), so
 * they work under `default-src 'none'; style-src 'unsafe-inline'`.
 *
 * Two layouts share one shell: `card` is the branded card of the identity pages (warm paper,
 * white card, moss green, like the dashboard); `notice` is the plain centered text the gateway
 * shows in place of an app.
 */
import { brandMark } from "./brand-mark.ts";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export type PageLayout = "card" | "notice";

const cardStyles = `*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:#f6f5f0;color:#191c18;font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang TC","Noto Sans TC",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.card{width:100%;max-width:440px;border:1px solid #e3e1d9;border-radius:24px;background:#fff;padding:28px;box-shadow:0 12px 32px -12px rgb(25 28 24/.18),0 2px 6px rgb(25 28 24/.05)}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:28px}
.mark{display:block;width:32px;height:32px;flex:none}
.mark svg{display:block;width:100%;height:100%}
.brand b{font-size:15px;letter-spacing:.08em}
.brand .sub{font-size:12px;color:#676c63}
h1{margin:0 0 6px;font-size:22px;line-height:1.35;font-weight:650;letter-spacing:-.01em}
p{margin:0;color:#676c63}
.actions{display:grid;gap:10px;margin-top:26px}
.primary{display:inline-flex;width:100%;min-height:48px;align-items:center;justify-content:center;gap:8px;border:0;border-radius:999px;background:#213c2e;color:#f6f5f0;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.primary:hover{background:#2c4d3b}
.secondary{justify-self:center;color:#676c63;font-size:14px;text-decoration:none}
.secondary:hover{color:#191c18;text-decoration:underline;text-underline-offset:4px}
:focus-visible{outline:2px solid #4b7a5c;outline-offset:-2px}
.primary:focus-visible{outline-color:#f6f5f0;outline-offset:-4px}
.secondary:focus-visible{outline:none;color:#191c18;text-decoration:underline 2px;text-underline-offset:4px}
.code:focus,.code:focus-visible{outline:none;border-color:#4b7a5c}
form{margin:0}
label{display:block;margin:22px 0 8px;font-size:14px;font-weight:600}
.code{width:100%;min-height:52px;border:1px solid #d6d3c8;border-radius:14px;padding:0 16px;font:600 22px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.12em;text-align:center;text-transform:uppercase;color:#191c18;background:#fbfaf7}
.error{margin-top:14px;color:#9b2c1f;font-size:14px}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:20px 0 0;font-size:14px}
dt{color:#676c63}
dd{margin:0;overflow-wrap:anywhere}
.note{margin-top:18px;font-size:14px}
.ghost{display:inline-flex;width:100%;min-height:48px;align-items:center;justify-content:center;border:1px solid #d6d3c8;border-radius:999px;background:#fff;color:#191c18;font:inherit;font-weight:600;cursor:pointer}
.ghost:hover{background:#f6f5f0}`;

const noticeStyles = `body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f5f0;color:#191c18}
main{max-width:28rem;padding:2rem;text-align:center}
h1{font-size:1.4rem}
p{color:#5b6157}
button{font:inherit;padding:.6rem 1.4rem;border-radius:999px;border:0;background:#191c18;color:#fff}`;

const arrow = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`;

/**
 * The page shell. `title` and `body` are trusted markup (callers escape values). Card pages
 * carry the HsuLab mark and name, and so does their tab title.
 */
export function htmlPage(title: string, body: string, layout: PageLayout = "card"): string {
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`;
  if (layout === "notice")
    return `<!doctype html><html lang="zh-Hant"><head>${head}<title>${title}</title><style>${noticeStyles}</style></head><body><main>${body}</main></body></html>`;
  return `<!doctype html><html lang="zh-Hant"><head>${head}<meta name="robots" content="noindex"><title>${title} · HsuLab</title><style>${cardStyles}</style></head><body><main class="card"><div class="brand"><span class="mark" aria-hidden="true">${brandMark}</span><b>HSULAB</b><span class="sub">單一入口</span></div>${body}</main></body></html>`;
}

/** A link out of a page; the first primary one is the way forward. Label and href are plain text. */
export type PageAction = { label: string; href: string; secondary?: boolean };

/** The primary submit button of a form on a card page. `label` is plain text. */
export function submitButton(label: string): string {
  return `<div class="actions"><button class="primary" type="submit">${escapeHtml(label)} ${arrow}</button></div>`;
}

/**
 * A page that says one thing: a heading (the title unless given), a message and optional links.
 * `title`, `heading` and `message` are trusted markup: callers escape values they interpolate.
 */
export function messagePage(options: {
  title: string;
  heading?: string;
  message: string;
  actions?: readonly PageAction[];
  layout?: PageLayout;
}): string {
  const links = (options.actions ?? [])
    .map((action) =>
      action.secondary
        ? `<a class="secondary" href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a>`
        : `<a class="primary" href="${escapeHtml(action.href)}">${escapeHtml(action.label)} ${arrow}</a>`,
    )
    .join("");
  return htmlPage(
    options.title,
    `<h1>${options.heading ?? options.title}</h1><p>${options.message}</p>${links ? `<div class="actions">${links}</div>` : ""}`,
    options.layout,
  );
}
