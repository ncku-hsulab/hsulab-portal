/**
 * zh-Hant words for Portal's audit events (稽核紀錄 and every 活動 tab), so people never read
 * raw keys like `auth.passkey` or `app_route.update`. Shared: any page that lists audit or
 * event rows uses these. Keys come from the API's `auditEvent.create` calls; one this map does
 * not know falls back to its area plus a generic verb (「自架服務 · 其他操作」), never the key.
 */

/** Exact keys. */
const actions: Record<string, string> = {
  // 登入
  "auth.email": "以 Email 驗證碼登入",
  "auth.email.send": "寄出登入驗證碼",
  "auth.device_approval.request": "請其他裝置核准登入",
  "auth.device_approval.approve": "在其他裝置核准登入",
  "auth.device_approval.deny": "在其他裝置拒絕登入",
  "auth.device_approval.mismatch": "核准登入時數字不符",
  "auth.device_approval.expire": "登入請求逾時",
  "auth.device_approval.cancel": "登入請求取消",
  "auth.device_approval.sign_in": "以其他裝置核准登入",
  "account.it_notifications": "變更 IT 通知",
  "account.device_approval": "變更用其他裝置核准登入",
  "session.sign_in_requests": "變更裝置是否接收登入請求",
  "auth.passkey": "以 Passkey 登入",
  "auth.mfa": "通過兩步驟驗證",
  "auth.reauth": "再次確認身分",
  "auth.saml": "以 SAML 登入應用",
  "auth.github": "以 GitHub 登入",
  "auth.discord": "以 Discord 登入",
  "auth.login": "登入",
  "auth.logout": "登出",
  "cli.authorize": "授權 hsulab-cli",
  "cli.session_revoked": "登出 CLI",
  "cli.scope_lowered": "CLI 登入改為只保留 Connect",
  // 自動化測試帳號
  "automation.create": "建立自動化測試帳號",
  "automation.sign_in": "自動化帳號以金鑰登入",
  "automation.key_replace": "更換自動化帳號金鑰",
  "automation.revoke": "撤銷自動化測試帳號",
  "connect.automation_signed": "自動化帳號在 Connect 簽署",
  // 登入方式與裝置
  "passkey.register": "新增 Passkey",
  "passkey.rename": "重新命名 Passkey",
  "passkey.revoke": "移除 Passkey",
  "passkey.chain_link": "開啟 Passkey 簽署",
  "identity.link": "連結外部帳號",
  "identity.unlink": "解除連結外部帳號",
  "mfa.totp.enable": "啟用驗證器",
  "mfa.totp.disable": "停用驗證器",
  "mfa.recovery_codes.regenerate": "重新產生復原碼",
  "mfa.recovery.complete": "重設後完成重新設定",
  "admin.mfa.reset": "管理員重設驗證器",
  "session.revoke": "登出一個裝置",
  "session.revoke_all": "登出所有裝置",
  // 帳號
  "user.create": "建立帳號",
  "user.update": "變更帳號",
  "user.invite": "要求寄出啟用通知",
  "user.invite.result": "啟用通知寄送結果",
  "user.username.change": "變更使用者名稱",
  "user.email.change": "變更 Email",
  "user.delete": "刪除成員",
  "user.delete.app_handover": "應用交給管理員",
  "user.delete.mailbox_handover": "信箱交給管理員",
  "user.delete.machine_owner_cleared": "清除機器負責人",
  "user.delete.nas_queued": "排定刪除 NAS 帳號",
  "user.email.change_request": "要求變更 Email",
  "user.email.change_send": "寄出 Email 變更確認信",
  "user.email.change_notice": "通知舊 Email 已變更",
  // 存取權杖
  "access_token.create": "建立路由存取權杖",
  "access_token.revoke": "撤銷路由存取權杖",
  "access_token.rotate": "輪替路由存取權杖",
  "access_token.revoke_previous": "撤銷路由存取權杖的舊密鑰",
  "access_token.limit": "變更路由存取權杖限流",
  "sign_in.block": "封鎖登入嘗試",
  "sign_in.unblock": "解除登入封鎖",
  "sign_in.trust_network": "新增信任網段",
  "sign_in.untrust_network": "移除信任網段",
  "api_token.create": "建立 API 權杖",
  "api_token.revoke": "撤銷 API 權杖",
  "api_token.rotate": "輪替 API 權杖",
  "api_token.revoke_previous": "撤銷 API 權杖的舊密鑰",
  "api_token.request": "以 API 權杖變更資料",
  "api.rate_limited": "API 反覆被限流",
  // 應用
  "application.create": "建立應用",
  "application.update": "變更應用",
  "application.delete": "刪除應用",
  "application.enable": "啟用應用",
  "application.disable": "停用應用",
  "application.icon.update": "更新應用圖示",
  "application.icon.remove": "移除應用圖示",
  "application.link.create": "新增應用連結",
  "application.link.update": "變更應用連結",
  "application.link.delete": "刪除應用連結",
  "application.link.reorder": "調整應用連結順序",
  "application.sso.request": "要求設定單一登入",
  "application.sso.save": "儲存登入設定",
  "application.sso.secret": "查看單一登入密鑰",
  "application.sso.secret.view": "查看單一登入密鑰",
  "application.sso.rotate": "更換單一登入密鑰",
  "application.sso.revoke": "撤銷單一登入",
  // 自架服務
  "app_route.create": "建立自架服務",
  "app_route.update": "變更自架服務",
  "app_route.delete": "刪除自架服務",
  "app_route.revert": "還原自架服務",
  "app_route.sessions_revoke": "登出自架服務的所有人",
  "app_route.probe": "檢測自架服務",
  "app_route.lease_expired": "臨時自架服務到期",
  "app_route.machine_address": "更新自架服務的機器位址",
  "app_route.machine_service": "更新自架服務的機器服務",
  "app_route.network.add": "新增網段",
  "app_route.network.remove": "移除網段",
  "app_route.sso.link": "自架服務附加單一登入",
  "app_route.sso.unlink": "自架服務解除單一登入",
  "personal_prefix.change": "變更個人網址",
  "personal_prefix.release": "釋放保留的個人網址",
  "personal_prefix.dns": "同步個人網址的 DNS",
  "proxy_route_draft.create": "建立自架服務草稿",
  "proxy_route_draft.update": "變更自架服務草稿",
  "gateway.restore_renumber": "閘道設定重新編號",
  // 信箱
  "mailbox.create": "建立信箱",
  "mailbox.update": "變更信箱",
  "mail.trash": "將信移到垃圾桶",
  "mail.restore": "從垃圾桶還原信件",
  "mail.purge": "永久刪除信件",
  "operator.mailbox.configure": "設定信箱服務",
  "operator.local-mailbox.configure": "設定本機信箱",
  "operator.admin.create": "由主機建立管理員",
  "bootstrap.admin": "初始化第一位管理員",
  // NAS
  "nas.sync": "同步 NAS 帳號",
  "nas.account_delete": "刪除 NAS 帳號",
  "nas.home_backup_remove": "清除家目錄備份",
  "nas.password": "設定 NAS 密碼",
  "nas.password.reveal": "查看 NAS 密碼",
  "nas.password.vault": "保存 NAS 密碼",
  // 同步
  "inventory.refresh": "要求更新同步資料",
  "github.member.add": "邀請加入 GitHub 組織",
  "github.member.remove": "移出 GitHub 組織",
  "github.team.add": "加入 GitHub 團隊",
  "github.team.remove": "移出 GitHub 團隊",
  // HsuLab Connect
  "connect_bridge.credential_create": "建立 Connect 連線憑證",
  "connect_bridge.credential_rotate": "更換 Connect 連線憑證",
  "connect_bridge.credential_revoke": "撤銷 Connect 連線憑證",
  "connect_bridge.auth_failed": "Connect 連線驗證失敗",
  // 其他
  "dashboard.route_error": "主控台頁面錯誤",
  "dashboard.slow_request": "主控台請求緩慢",
};

/** Areas, by the key's first part (and a few two-part areas), for unknown keys and filters. */
const areas: Record<string, string> = {
  auth: "登入",
  cli: "hsulab-cli",
  passkey: "Passkey",
  identity: "外部帳號",
  mfa: "兩步驟驗證",
  admin: "管理",
  session: "登入裝置",
  user: "帳號",
  access_token: "路由存取權杖",
  api_token: "API 權杖",
  api_client: "API 呼叫者",
  sign_in: "登入防護",
  application: "應用",
  app_route: "自架服務",
  proxy_route_draft: "自架服務",
  gateway: "閘道",
  mailbox: "信箱",
  mail: "信件",
  operator: "系統設定",
  bootstrap: "系統設定",
  nas: "NAS",
  inventory: "同步",
  github: "GitHub",
  connect_bridge: "HsuLab Connect",
  connect: "HsuLab Connect",
  dashboard: "主控台",
  notification: "通知",
};

/** Last words of a key, for unknown keys within a known area. */
const verbs: Record<string, string> = {
  create: "建立",
  add: "新增",
  update: "變更",
  change: "變更",
  delete: "刪除",
  remove: "移除",
  revoke: "撤銷",
  enable: "啟用",
  disable: "停用",
  rename: "重新命名",
  send: "寄出",
  sync: "同步",
  refresh: "更新",
  view: "查看",
  reveal: "查看",
};

const areaOf = (key: string) => key.split(".")[0] ?? key;

/** Whether a key has its own words (not the area fallback). */
export const isKnownAuditAction = (key: string) => key in actions;

/** What happened, in words: the exact label, else the area and a verb, else 其他操作. */
export function auditActionLabel(key: string): string {
  const exact = actions[key];
  if (exact) return exact;
  const area = areas[areaOf(key)];
  const last = key.split(/[._]/).at(-1) ?? "";
  const verb = verbs[last];
  if (area) return `${area} · ${verb ?? "其他操作"}`;
  return verb ? `${verb}（其他項目）` : "其他操作";
}

/** The area a key belongs to (「自架服務」), for grouping and the action filter. */
export function auditAreaLabel(key: string): string {
  return areas[areaOf(key)] ?? "其他";
}

/** Targets, by the API's `targetType`. */
const targets: Record<string, string> = {
  user: "帳號",
  session: "登入裝置",
  passkey: "Passkey",
  identity: "外部帳號",
  "github-identity": "GitHub 帳號",
  access_token: "路由存取權杖",
  api_token: "API 權杖",
  api_client: "API 呼叫者",
  application: "應用",
  app_route: "自架服務",
  proxy_route_draft: "自架服務草稿",
  upstream_network: "網段",
  ip: "位址",
  account: "登入帳號",
  trusted_network: "信任網段",
  gateway_config: "閘道設定",
  gateway_probe: "閘道檢測",
  mailbox: "信箱",
  mail: "信件",
  nas: "NAS",
  "inventory-source": "同步來源",
  "dashboard-route": "主控台頁面",
  connect_bridge: "HsuLab Connect",
};

export function auditTargetLabel(type: string): string {
  return targets[type] ?? "其他項目";
}

export type AuditTone = "good" | "bad" | "warn" | "neutral";
/** Outcomes; the API writes a few fixed words. */
const outcomes: Record<string, [string, AuditTone]> = {
  success: ["成功", "good"],
  accepted: ["已接受", "good"],
  failure: ["失敗", "bad"],
  failed: ["失敗", "bad"],
  denied: ["已拒絕", "bad"],
  limited: ["已限流", "warn"],
  attempt: ["嘗試", "neutral"],
  requested: ["已要求", "neutral"],
  pending: ["處理中", "neutral"],
  queued: ["已排入", "neutral"],
  reported: ["已回報", "neutral"],
  removed: ["已移除", "neutral"],
  not_found: ["找不到對象", "warn"],
  sso_not_manageable: ["無法管理單一登入", "warn"],
};

export function auditOutcome(outcome: string): { label: string; tone: AuditTone } {
  const known = outcomes[outcome];
  return known ? { label: known[0], tone: known[1] } : { label: "其他結果", tone: "neutral" };
}

/** The action filter's choices: an area's prefix (the API matches `auth` to `auth.*`). */
export const auditActionGroups: { value: string; label: string }[] = [
  { value: "auth", label: "登入" },
  { value: "user", label: "帳號" },
  { value: "passkey", label: "Passkey" },
  { value: "mfa", label: "兩步驟驗證" },
  { value: "session", label: "登入裝置" },
  { value: "access_token", label: "路由存取權杖" },
  { value: "api_token", label: "API 權杖" },
  { value: "api", label: "API 限流" },
  { value: "sign_in", label: "登入防護" },
  { value: "application", label: "應用" },
  { value: "app_route", label: "自架服務" },
  { value: "mailbox", label: "信箱" },
  { value: "mail", label: "信件" },
  { value: "nas", label: "NAS" },
  { value: "github", label: "GitHub" },
  { value: "connect_bridge", label: "HsuLab Connect" },
];

/** The resource-type filter's choices. */
export const auditTargetTypes: { value: string; label: string }[] = [
  "user",
  "session",
  "passkey",
  "access_token",
  "api_token",
  "application",
  "app_route",
  "mailbox",
  "mail",
  "nas",
].map((value) => ({ value, label: targets[value]! }));
