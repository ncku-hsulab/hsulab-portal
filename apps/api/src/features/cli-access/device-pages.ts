/**
 * Pages of the device authorization grant (RFC 8628) for `hsulab login --device`. They follow
 * the other identity pages: no scripts, no external assets, Traditional Chinese.
 */
import { escapeHtml, frame } from "../../idp/pages.ts";

export const DEVICE_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const field = (name: string, value: string) =>
  `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;

/** 連線裝置: enter (or confirm the prefilled) code shown by the CLI. */
export function deviceInputPage(options: {
  action: string;
  xsrf: string;
  userCode?: string | undefined;
  error?: string | undefined;
}): string {
  const value = options.userCode ? ` value="${escapeHtml(options.userCode)}"` : "";
  const error = options.error
    ? `<p class="error" role="alert">${escapeHtml(options.error)}</p>`
    : "";
  return frame(
    "連線裝置",
    `<h1>連線裝置</h1><p>輸入 HsuLab CLI 顯示的代碼。</p><form method="post" action="${escapeHtml(options.action)}">${field("xsrf", options.xsrf)}<label for="user_code">裝置代碼</label><input class="code" id="user_code" name="user_code" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="16" placeholder="XXXX-XXXX" required${value}>${error}<div class="actions"><button class="primary" type="submit">繼續</button></div></form>`,
  );
}

/**
 * 核准 HsuLab CLI？ with the request's device name, address and time, for both the browser
 * (loopback) and the device flow. Each button posts its own fields to `action`.
 */
export function cliConfirmPage(options: {
  action: string;
  approve: Record<string, string>;
  deny: Record<string, string>;
  deviceName: string | null;
  ipAddress: string | null;
  requestedAt: Date | null;
  username: string;
  userCode?: string | undefined;
  /** Requested with `max_age=0`: the approval also counts as a fresh verification. */
  stepUp?: boolean | undefined;
}): string {
  const fields = (values: Record<string, string>) =>
    Object.entries(values)
      .map(([name, value]) => field(name, value))
      .join("");
  const time = options.requestedAt
    ? options.requestedAt.toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })
    : "未記錄";
  const code = options.userCode ? `<dt>代碼</dt><dd>${escapeHtml(options.userCode)}</dd>` : "";
  const action = escapeHtml(options.action);
  return frame(
    "核准 HsuLab CLI？",
    `<h1>核准 HsuLab CLI？</h1><dl><dt>裝置名稱</dt><dd>${escapeHtml(options.deviceName ?? "未提供")}</dd><dt>要求來源</dt><dd>${escapeHtml(options.ipAddress ?? "未記錄")}</dd><dt>要求時間</dt><dd>${escapeHtml(time)}</dd><dt>登入帳號</dt><dd>${escapeHtml(options.username)}</dd>${code}</dl>${options.stepUp ? '<p class="note">這次核准是重新驗證：核准後 5 分鐘內，這個裝置可以執行需要確認本人的敏感操作（例如單一登入設定）。</p>' : ""}<p class="note">核准後，這個裝置可使用你在網頁上的所有權限。只在你自己啟動登入時核准。</p><div class="actions"><form method="post" action="${action}">${fields(options.approve)}<button class="primary" type="submit">核准</button></form><form method="post" action="${action}">${fields(options.deny)}<button class="ghost" type="submit">拒絕</button></form></div>`,
  );
}

/** A finished or failed device sign-in; nothing to submit. */
export function deviceResultPage(
  kind: "success" | "denied" | "expired" | "failed" | "limited",
): string {
  const [title, message]: [string, string] = {
    success: ["已核准", "HsuLab CLI 已登入，可以關閉這個頁面並回到終端機。"],
    denied: ["已拒絕", "這次登入要求已拒絕，裝置不會取得存取權。"],
    expired: ["代碼已過期", "這個代碼已過期，請在終端機重新執行登入。"],
    failed: ["無法完成連線", "這次登入要求無法完成，請在終端機重新執行登入。"],
    limited: ["嘗試次數過多", "請稍候一分鐘再輸入代碼。"],
  }[kind] as [string, string];
  return frame(title, `<h1>${title}</h1><p>${message}</p>`);
}
