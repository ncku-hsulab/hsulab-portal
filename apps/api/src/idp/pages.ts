/**
 * Self-contained pages served by the identity endpoints (OIDC and SAML). They carry no
 * scripts and no external assets, so they work under `default-src 'none'` with inline
 * styles only. The look follows the portal dashboard: warm paper, white card, moss green.
 */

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
.mark{position:relative;display:grid;place-items:center;width:32px;height:32px;border-radius:9px;background:#213c2e;color:#f6f5f0;font-weight:700;font-size:13px}
.mark::after{content:"";position:absolute;right:4px;bottom:4px;width:6px;height:6px;border-radius:50%;background:#cdf04f}
.brand b{font-size:15px;letter-spacing:.08em}
.brand .sub{font-size:12px;color:#676c63}
.icon{display:grid;place-items:center;width:48px;height:48px;border-radius:50%;margin-bottom:18px}
.icon svg{width:22px;height:22px}
.icon.warn{background:#f7ecd6;color:#97600f}
.icon.go{background:#e8eee1;color:#1d3528}
h1{margin:0 0 6px;font-size:22px;line-height:1.35;font-weight:650;letter-spacing:-.01em}
p{margin:0;color:#676c63}
.actions{display:grid;gap:10px;margin-top:26px}
.primary{display:inline-flex;width:100%;min-height:48px;align-items:center;justify-content:center;gap:8px;border:0;border-radius:999px;background:#213c2e;color:#f6f5f0;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.primary:hover{background:#2c4d3b}
.secondary{justify-self:center;color:#676c63;font-size:14px;text-decoration:none}
.secondary:hover{color:#191c18;text-decoration:underline;text-underline-offset:4px}
:focus-visible{outline:2px solid #4b7a5c;outline-offset:3px}
form{margin:0}`;

const warnIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`;
const keyIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/></svg>`;
const arrow = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`;

function frame(title: string, body: string): string {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} · HsuLab</title><style>${styles}</style></head><body><main class="card"><div class="brand"><span class="mark" aria-hidden="true">H</span><b>HSULAB</b><span class="sub">單一入口</span></div>${body}</main></body></html>`;
}

/**
 * A sign-in that cannot continue. `title` and `message` are trusted markup: callers escape
 * any values they interpolate.
 */
export function statusPage(title: string, message: string, portalOrigin: string): string {
  return frame(
    title,
    `<div class="icon warn">${warnIcon}</div><h1>${title}</h1><p>${message}</p><div class="actions"><a class="primary" href="${escapeHtml(portalOrigin)}/">回到單一入口 ${arrow}</a></div>`,
  );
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
    `<div class="icon go">${keyIcon}</div><h1>繼續前往 ${name}</h1><p>${options.note ?? "以 HsuLab 帳號登入此應用。"}</p><form method="post" action="${escapeHtml(options.action)}">${fields}<div class="actions"><button class="primary" type="submit">繼續前往 ${name} ${arrow}</button></div></form>`,
  );
}
