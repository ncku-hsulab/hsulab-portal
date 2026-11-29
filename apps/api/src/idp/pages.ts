/**
 * Self-contained pages served by the identity endpoints (OIDC and SAML). They carry no
 * scripts and no external assets, so they work under `default-src 'none'` with inline
 * styles only. The look follows the portal dashboard: warm paper, white card, moss green.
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

const styles = `*{box-sizing:border-box}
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
:focus-visible{outline:2px solid #4b7a5c;outline-offset:3px}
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

const arrow = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`;

/** The shared page shell; `title` and `body` are trusted markup (callers escape values). */
export function frame(title: string, body: string): string {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} · HsuLab</title><style>${styles}</style></head><body><main class="card"><div class="brand"><span class="mark" aria-hidden="true">${brandMark}</span><b>HSULAB</b><span class="sub">單一入口</span></div>${body}</main></body></html>`;
}

/** The app a sign-in was for, when the page knows it: the way back into that app. */
export type ReturnApp = { name: string; url: string };

/** Only http(s) addresses become links; anything else leaves just the portal link. */
export function returnApp(
  app: { name: string; url: string } | null | undefined,
): ReturnApp | undefined {
  if (!app) return undefined;
  try {
    const url = new URL(app.url);
    return url.protocol === "https:" || url.protocol === "http:"
      ? { name: app.name, url: url.href }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A sign-in that cannot continue. `title` and `message` are trusted markup: callers escape
 * any values they interpolate. With `app`, the first way out is back into that app (an
 * installed app shows this page in its own window, so 「回到單一入口」 alone would lead into
 * a different app); the portal stays as the quiet second link.
 */
export function statusPage(
  title: string,
  message: string,
  portalOrigin: string,
  app?: ReturnApp,
): string {
  const portal = `${escapeHtml(portalOrigin)}/`;
  const actions = app
    ? `<a class="primary" href="${escapeHtml(app.url)}">回到 ${escapeHtml(app.name)} ${arrow}</a><a class="secondary" href="${portal}">回到單一入口</a>`
    : `<a class="primary" href="${portal}">回到單一入口 ${arrow}</a>`;
  return frame(title, `<h1>${title}</h1><p>${message}</p><div class="actions">${actions}</div>`);
}

/** Asks the signed-in person to continue to an app (a POST, so no request is replayed by GET). */
export function continuePage(options: {
  appName: string;
  action: string;
  hiddenFields?: Record<string, string>;
  note?: string;
}): string {
  const name = escapeHtml(options.appName);
  const fields = Object.entries(options.hiddenFields ?? {})
    .map(
      ([key, value]) =>
        `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`,
    )
    .join("");
  return frame(
    `繼續前往 ${name}`,
    `<h1>繼續前往 ${name}</h1><p>${options.note ?? "以 HsuLab 帳號登入此應用。"}</p><form method="post" action="${escapeHtml(options.action)}">${fields}<div class="actions"><button class="primary" type="submit">繼續前往 ${name} ${arrow}</button></div></form>`,
  );
}

/**
 * Sign-out page for OIDC RP-initiated logout. `form` is oidc-provider's own confirmation form
 * (with its XSRF field); the page submits it right away, and the button covers browsers that
 * block the script. `logout=yes` ends every app's sign-in, not just the requesting one.
 */
export function logoutPage(form: string, nonce: string): string {
  const fields = `<input type="hidden" name="logout" value="yes"><div class="actions"><button class="primary" type="submit">繼續登出 ${arrow}</button></div></form>`;
  return frame(
    "正在登出",
    `<h1>正在登出</h1><p>同時登出單一入口與所有應用。</p>${form.replace("</form>", fields)}<script nonce="${escapeHtml(nonce)}">document.getElementById("op.logoutForm").submit()</script>`,
  );
}

/** Shown after a logout that named no app to return to. */
export function loggedOutPage(portalOrigin: string): string {
  return frame(
    "已登出",
    `<h1>已登出</h1><p>單一入口與所有應用都已登出。</p><div class="actions"><a class="primary" href="${escapeHtml(portalOrigin)}/">重新登入 ${arrow}</a></div>`,
  );
}
