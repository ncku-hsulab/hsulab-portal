import { rateLimit, type RateLimit } from "./rate-limit.ts";

/**
 * The Portal API's one policy table: which category each operation belongs to, who may call
 * it, which API-token scope (if any) it accepts, and its rate limits. Only operations that send
 * mail, push or inbox notifications to people are rate-limited (plus the few limits features
 * already had); everything else is not. The API middleware enforces it (API-token scopes, policy
 * limits) and the OpenAPI document is written from it, so the docs never disagree with what
 * runs. Tune limits here.
 */

// ── Rate limits ──────────────────────────────────────────────────────────────────────────

/** What a limit counts by, as the docs say it. */
export type LimitKey = "user" | "ip" | "token" | "site" | "route" | "email";
export type Limit = RateLimit & {
  key: LimitKey;
  /**
   * "policy": the API middleware counts it before the handler runs (keys user, ip, token, site,
   * route). "handler": the feature counts it itself (it needs the body or a lookup); listed here
   * so the number lives in one place and the docs can show it.
   */
  enforce: "policy" | "handler";
  /**
   * It guards something that sends mail, push or inbox notifications: being stopped by it again
   * and again is audited and, past a point, administrators are told.
   */
  sends?: boolean;
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const limit = (
  name: string,
  max: number,
  windowMs: number,
  key: LimitKey,
  enforce: Limit["enforce"] = "handler",
  sends = false,
): Limit => ({ ...rateLimit(name, max, windowMs), key, enforce, ...(sends ? { sends } : {}) });
/** A limit on something that sends mail, push or inbox notifications. */
const sending = (
  name: string,
  max: number,
  windowMs: number,
  key: LimitKey,
  enforce: Limit["enforce"] = "handler",
) => limit(name, max, windowMs, key, enforce, true);

export const LIMITS = {
  // Sends mail, push or inbox notifications. The announcements feature counts its three itself,
  // from successful posts in the audit log (a failed post never counts).
  // Members and administrators have separate budgets, so members can never use up the administrators'
  // (2026-12-09): a member posts 5 a day and all members 60 a day together; an administrator 10 an hour
  // and 30 a day, with no shared ceiling.
  announcementMemberDay: sending("announcement-member-day", 5, DAY, "user"),
  announcementMembers: sending("announcement-members-day", 60, DAY, "site"),
  announcementAdminHour: sending("announcement-admin-hour", 10, HOUR, "user"),
  announcementAdminDay: sending("announcement-admin-day", 30, DAY, "user"),
  guestInvite: sending("guest-invite", 20, HOUR, "user", "policy"),
  guestInviteRoute: sending("guest-invite-route", 50, DAY, "route", "policy"),
  accessRequest: sending("access-request", 20, HOUR, "ip"),
  memberInvite: sending("member-invite", 20, HOUR, "user", "policy"),
  /** Administrator changes that notify the people affected (roles, owners, accounts, keys). */
  adminNotice: sending("admin-notice", 120, HOUR, "user", "policy"),
  emailStart: sending("email-start", 30, 10 * MINUTE, "ip"),
  emailVerify: sending("email-verify", 60, 10 * MINUTE, "ip"),
  emailLink: sending("email-link", 30, 10 * MINUTE, "ip"),
  emailLinkAll: sending("email-link-all", 600, 10 * MINUTE, "site"),
  guestStart: sending("guest-start", 10, 10 * MINUTE, "ip"),
  /** A member sign-in after the email step; then 寄送驗證碼 (mail) or 用其他裝置核准 (ask). */
  signInApprovalStart: sending("signin-approval-start", 30, 10 * MINUTE, "ip"),
  signInApprovalMail: sending("signin-approval-mail", 30, 10 * MINUTE, "ip"),
  signInApprovalAsk: sending("signin-approval-ask", 30, 10 * MINUTE, "ip"),
  // Starting an OAuth sign-in or link, per address (L2, 2026-12-09).
  oauthStart: limit("oauth-start", 30, 10 * MINUTE, "ip"),
  guestCheck: sending("guest-check", 30, 10 * MINUTE, "ip"),
  notificationTest: sending("notification-test", 5, MINUTE, "user"),
  cliDeviceAddress: sending("cli-device-address", 10, MINUTE, "ip"),
  cliDeviceSession: sending("cli-device-session", 10, MINUTE, "user"),

  // Sign-in protection (features/sign-in-protection): per-address limits count only addresses
  // outside the trusted networks; going past one blocks the address for 15 min, then 1 h, then
  // 24 h. When Turnstile cannot be checked, SIGN_IN_STRICT_DIVISOR divides them.
  /** Wrong codes for one typed email or username, across codes: past it the account waits. */
  signInAccountFailures: sending("sign-in-account-failures", 10, HOUR, "email"),

  // Limits features already had, kept as they were.
  notificationAct: limit("notification-act", 30, 10 * MINUTE, "ip"),
  notificationActAll: limit("notification-act-all", 600, 10 * MINUTE, "site"),
  notificationDelete: limit("notification-delete", 60, MINUTE, "user"),
  iconUpload: limit("icon-upload", 60, MINUTE, "user"),
  iconUploadAll: limit("icon-upload-all", 300, MINUTE, "site"),
  ssoRequest: limit("sso-request", 10, MINUTE, "user"),
  destination: limit("destination", 60, MINUTE, "ip"),
  clientError: limit("client-error", 30, MINUTE, "user"),
  connectToken: limit("connect-token", 120, MINUTE, "user"),
  /** The web terminal reads trust anchors once per session open: a runaway loop is all it stops. */
  trustAnchors: limit("connect-trust-anchors", 120, MINUTE, "user", "policy"),
  nasRequest: limit("nas-request", 12, MINUTE, "user"),
  nasStrength: limit("nas-strength", 120, MINUTE, "user"),
  /** The new device waits on its request (long poll, up to 25 s each). */
  signInApprovalPoll: limit("signin-approval-poll", 600, 10 * MINUTE, "ip"),
  /** 輪替 and 立即撤銷舊密鑰, for every kind of token. */
  tokenRotate: limit("token-rotate", 30, HOUR, "user", "policy"),
  /** Passkey challenges for approving a sign-in. */
  signInApprovalOptions: limit("signin-approval-options", 10, MINUTE, "user"),
  /**
   * Passkey sign-in challenges, per visitor address only: the options request names no account. Loose
   * (the sign-in page asks for two at once), and it counts one address, so no visitor can block others.
   */
  passkeyOptions: limit("passkey-options", 600, MINUTE, "ip"),
  /** 重新檢查 a custom domain: each one asks public DNS resolvers. */
  customHostCheck: limit("custom-host-check", 30, MINUTE, "user", "policy"),
  /** Key sign-in challenges per automation test account (counted from the stored challenges). */
  automationChallenge: limit("automation-challenge", 30, MINUTE, "user"),

  // Stopped by a sending limit again and again: an audit event, then administrators are told.
  limitedAudit: limit("api-limited-audit", 20, 10 * MINUTE, "user", "policy"),
  limitedAlert: limit("api-limited-alert", 100, HOUR, "user", "policy"),
  limitedAlertToken: limit("api-limited-alert-token", 50, HOUR, "token", "policy"),
} as const satisfies Record<string, Limit>;

/** Per-address sign-in limits are divided by this while Turnstile cannot be checked. */
export const SIGN_IN_STRICT_DIVISOR = 3;
/** How long a block lasts: the first in 24 hours, the second, the third and later. */
export const SIGN_IN_BLOCK_STEPS_MS = [15 * MINUTE, HOUR, DAY] as const;
export type LimitName = keyof typeof LIMITS;

// ── API token scopes ─────────────────────────────────────────────────────────────────────

export const API_SCOPES = [
  "profile:read",
  "apps:read",
  "apps:write",
  "guests:write",
  "notifications:read",
  "notifications:write",
  "announcements:read",
  "announcements:write",
  "status:read",
  // CLI sessions only (never a personal API token): HsuLab Connect tokens and the CLI's own status.
  "connect",
] as const;
export type ApiScopeName = (typeof API_SCOPES)[number];
/** The scopes a personal API token may have: every scope except the CLI-only ones. */
export const TOKEN_SCOPES = API_SCOPES.filter((scope) => scope !== "connect");
export type TokenScopeName = Exclude<ApiScopeName, "connect">;

/** What each scope allows, for the docs and the token screens. */
export const SCOPE_LABELS: Record<ApiScopeName, { label: string; detail: string }> = {
  "profile:read": { label: "讀取個人資料", detail: "我的帳號資料與登入裝置清單" },
  "apps:read": { label: "讀取應用", detail: "我能開啟與我負責的應用，包含自架服務" },
  "apps:write": {
    label: "管理我負責的應用",
    detail: "修改我負責的應用、自架服務、連結與圖示；不含 SSO 密鑰與服務權杖",
  },
  "guests:write": {
    label: "管理外部人員",
    detail: "訪客名單、邀請、申請與規則；邀請會寄信給對方",
  },
  "notifications:read": { label: "讀取通知", detail: "通知清單、未讀數與通知紀錄" },
  "notifications:write": { label: "標示通知", detail: "標為已讀、封存、移回收件匣" },
  "announcements:read": { label: "讀取公告", detail: "公告清單與內容" },
  "announcements:write": { label: "發佈公告", detail: "發佈、修改、刪除公告；仍需有發佈權限" },
  "status:read": { label: "讀取服務狀態", detail: "監控項目與事件" },
  connect: {
    label: "HsuLab Connect 登入（CLI）",
    detail: "建立 HsuLab Connect 登入權杖，以及 CLI 查詢自己的登入狀態；只給 CLI 登入使用",
  },
};

/** Stored enum values (Prisma ApiScope) ↔ the names people and docs use. */
export const scopeToDb = (scope: ApiScopeName) =>
  scope.toUpperCase().replace(":", "_") as Uppercase<string>;
export const scopeFromDb = (value: string): TokenScopeName | null => {
  const name = value.toLowerCase().replace("_", ":");
  return (TOKEN_SCOPES as readonly string[]).includes(name) ? (name as TokenScopeName) : null;
};

// ── Categories ───────────────────────────────────────────────────────────────────────────

/** OpenAPI tags in the order the docs list them. */
export const TAGS = [
  { name: "帳號", description: "自己的帳號資料、登入裝置與登入方式。" },
  { name: "應用", description: "我能開啟的應用，以及我負責的應用的設定。" },
  { name: "自架服務與閘道", description: "自架服務：建立、修改、發佈、探測與歷史。" },
  { name: "外部人員", description: "讓 HsuLab 以外的人登入自架服務：名單、邀請、申請與規則。" },
  {
    name: "權杖",
    description:
      "API 權杖讓腳本呼叫這份 API；路由存取權杖讓程式使用需要登入的自架服務。兩者都可以在瀏覽器或用 CLI 建立。",
  },
  { name: "目錄 API", description: "自架服務以服務權杖查詢誰能使用它。" },
  { name: "通知", description: "站內通知、通知偏好與推播訂閱。" },
  { name: "公告", description: "實驗室公告。" },
  { name: "服務狀態", description: "監控項目與事件。" },
  { name: "信箱", description: "實驗室共用信箱。" },
  { name: "Connect 橋接", description: "HsuLab Connect 的登入權杖與驗證金鑰。" },
  { name: "管理", description: "管理員專用：成員、角色、稽核、同步與系統設定。" },
  { name: "內部", description: "Portal 自己的頁面與服務使用，不在公開文件中。" },
] as const;
export type TagName = (typeof TAGS)[number]["name"];

// ── Callers ──────────────────────────────────────────────────────────────────────────────

/** How an operation can be called; the docs name each one. */
export type Caller =
  | "browser" // the Portal session cookie
  | "cli" // HsuLab CLI (OAuth): the same rights as the browser
  | "api_token" // a personal API token with the operation's scope
  | "route_token" // a route's service token (DIRECTORY)
  | "gateway_agent"
  | "bridge" // HsuLab Connect bridge credential
  | "action_link" // a one-time link from a notification
  | "guest" // someone signing in to a route from outside
  | "webhook" // a shared-secret webhook (alerts, mail ingest)
  | "anyone";

export const CALLER_LABELS: Record<Caller, string> = {
  browser: "瀏覽器",
  cli: "CLI",
  api_token: "API 權杖",
  route_token: "服務權杖",
  gateway_agent: "閘道代理",
  bridge: "Connect 橋接",
  action_link: "通知中的一次性連結",
  guest: "外部人員",
  webhook: "Webhook",
  anyone: "不需登入",
};

export type Policy = {
  tag: TagName;
  callers: readonly Caller[];
  /** The API-token scope it accepts; without one, API tokens are refused. */
  scope?: ApiScopeName;
  limits?: readonly LimitName[];
  /** Left out of the public docs. */
  internal?: boolean;
  /**
   * A CLI session limited to the `connect` scope may call it (the CLI's own identity and status
   * only). Without it, such a session is refused; a full CLI session and the browser are not limited.
   */
  cliConnect?: true;
};

/** Whether a CLI session that has only the `connect` scope may call an operation. */
export function connectSessionMayCall(policy: Policy | undefined): boolean {
  return policy?.scope === "connect" || policy?.cliConnect === true;
}

const S = ["browser", "cli"] as const;
const p = (
  tag: TagName,
  callers: readonly Caller[],
  extra: Omit<Policy, "tag" | "callers"> = {},
): Policy => ({ tag, callers, ...extra });
/** Browser and CLI, plus API tokens with `scope`. */
const scoped = (tag: TagName, scope: ApiScopeName, extra: Omit<Policy, "tag" | "callers"> = {}) =>
  p(tag, [...S, "api_token"], { scope, ...extra });
const internal = (callers: readonly Caller[], extra: Omit<Policy, "tag" | "callers"> = {}) =>
  p("內部", callers, { internal: true, ...extra });

/** Every operation, as "METHOD /path" with OpenAPI path parameters. */
export const POLICIES: Record<string, Policy> = {
  "GET /health": internal(["anyone"]),
  "GET /api/v1/version": scoped("帳號", "profile:read", { cliConnect: true }),
  // CLI sign-in: hsulab reads these before it has a token, so they are in the public contract.
  "GET /api/v1/cli/config": p("帳號", ["anyone"]),
  "POST /api/v1/cli/automation/challenge": p("帳號", ["anyone"], {
    limits: ["automationChallenge"],
  }),

  // Sign-in: the Portal pages only.
  "POST /api/v1/auth/email/start": internal(["browser"], { limits: ["emailStart"] }),
  "GET /api/v1/auth/challenge": internal(["anyone"]),
  "POST /api/v1/auth/email/verify": internal(["browser"], { limits: ["emailVerify"] }),
  // 用其他裝置核准登入: the new device's side.
  "POST /api/v1/auth/sign-in/start": internal(["browser"], { limits: ["signInApprovalStart"] }),
  "GET /api/v1/auth/sign-in/requests/{id}": internal(["browser"], {
    limits: ["signInApprovalPoll"],
  }),
  "POST /api/v1/auth/sign-in/requests/{id}/email": internal(["browser"], {
    limits: ["signInApprovalMail"],
  }),
  "POST /api/v1/auth/sign-in/requests/{id}/devices": internal(["browser"], {
    limits: ["signInApprovalAsk"],
  }),
  "POST /api/v1/auth/logout": internal(["browser"]),
  "POST /api/v1/auth/passkey/options": internal(["browser"]),
  "POST /api/v1/auth/passkey/verify": internal(["browser"]),
  "POST /api/v1/auth/mfa/verify": internal(["browser"]),
  "GET /api/v1/auth/oauth/providers": internal(["anyone"]),
  "POST /api/v1/auth/oauth/{provider}/start": internal(["browser"]),
  "GET /api/v1/auth/destination": internal(["anyone"], { limits: ["destination"] }),
  "GET /api/v1/auth/destination/icon": internal(["anyone"], { limits: ["destination"] }),
  "POST /api/v1/email-change/preview": internal(["anyone"], { limits: ["emailLink"] }),
  "POST /api/v1/email-change/confirm": internal(["anyone"], { limits: ["emailLink"] }),

  // 帳號
  "GET /api/v1/me": scoped("帳號", "profile:read", { cliConnect: true }),
  "GET /api/v1/me/sessions": scoped("帳號", "profile:read"),
  "POST /api/v1/me/sessions/revoke-all": p("帳號", S),
  "POST /api/v1/me/sessions/{id}/revoke": p("帳號", S),
  "GET /api/v1/me/cli-sessions": p("帳號", S),
  "POST /api/v1/me/cli-sessions/{id}/revoke": p("帳號", S),
  "PUT /api/v1/me/cli-sessions/{id}/scope": p("帳號", S),
  "POST /api/v1/me/username": p("帳號", S),
  "GET /api/v1/me/email": p("帳號", S),
  "POST /api/v1/me/email": p("帳號", S, { limits: ["emailLink", "emailLinkAll"] }),
  "POST /api/v1/me/email/verify": p("帳號", S, { limits: ["emailLink"] }),
  "POST /api/v1/me/client-errors": internal(["browser"], { limits: ["clientError"] }),
  "POST /api/v1/me/client-diagnostics": internal(["browser"]),
  // 用其他裝置核准登入: the signed-in device's side (a browser session only).
  "GET /api/v1/me/sign-in-requests": internal(["browser"]),
  "GET /api/v1/me/sign-in-requests/{id}": internal(["browser"]),
  "POST /api/v1/me/sign-in-requests/{id}/options": internal(["browser"], {
    limits: ["signInApprovalOptions"],
  }),
  "POST /api/v1/me/sign-in-requests/{id}/approve": internal(["browser"]),
  "POST /api/v1/me/sign-in-requests/{id}/deny": internal(["browser"]),
  "GET /api/v1/me/security/device-approval": p("帳號", ["browser"]),
  "PUT /api/v1/me/security/device-approval": p("帳號", ["browser"]),
  "PUT /api/v1/me/sessions/current/sign-in-requests": p("帳號", ["browser"]),
  "PUT /api/v1/me/sessions/{id}/sign-in-requests": p("帳號", S),
  "GET /api/v1/me/passkeys": p("帳號", S),
  "PATCH /api/v1/me/passkeys/{id}": p("帳號", S),
  "GET /api/v1/me/personal-prefix": scoped("帳號", "profile:read"),
  "GET /api/v1/me/personal-prefix/preview": scoped("帳號", "profile:read"),
  "PATCH /api/v1/me/personal-prefix": p("帳號", S),
  "POST /api/v1/me/passkeys/{id}/revoke": p("帳號", S),
  "POST /api/v1/me/passkeys/options": internal(["browser"]),
  "POST /api/v1/me/passkeys/verify": internal(["browser"]),
  "POST /api/v1/me/passkeys/{id}/chain-link": internal(["browser"]),
  "GET /api/v1/me/identities": p("帳號", S),
  "GET /api/v1/me/app-consents": p("帳號", S),
  "POST /api/v1/me/app-consents/{id}/revoke": p("帳號", S),
  "POST /api/v1/me/identities/{provider}/unlink": p("帳號", S),
  "GET /api/v1/me/mfa": p("帳號", S),
  "POST /api/v1/me/mfa/totp/setup": internal(["browser"]),
  "POST /api/v1/me/mfa/totp/confirm": internal(["browser"]),
  "POST /api/v1/me/mfa/totp/disable": p("帳號", S),
  "POST /api/v1/me/mfa/recovery-codes": p("帳號", S),
  "GET /api/v1/me/reauth": internal(S),
  "POST /api/v1/me/reauth/passkey/options": internal(S),
  "POST /api/v1/me/reauth/passkey/verify": internal(S),
  "POST /api/v1/me/reauth/email/start": internal(S),
  "POST /api/v1/me/reauth/email/verify": internal(S),
  "POST /api/v1/me/reauth/mfa/verify": internal(S),
  "GET /api/v1/me/directory-settings": p("帳號", S),
  "PUT /api/v1/me/directory-settings": p("帳號", S),
  "PUT /api/v1/me/tab-bar": p("帳號", S),
  "GET /api/v1/me/onboarding": p("帳號", S),
  "PUT /api/v1/me/onboarding": p("帳號", S),
  "GET /api/v1/me/nas": p("帳號", S, { limits: ["nasRequest"] }),
  "GET /api/v1/me/nas/folders": p("帳號", S, { limits: ["nasRequest"] }),
  "GET /api/v1/me/machine-accounts/{machineId}": p("帳號", S, { limits: ["nasRequest"] }),
  "POST /api/v1/me/nas/password-strength": p("帳號", S, { limits: ["nasStrength"] }),
  "PUT /api/v1/me/nas/password": p("帳號", S, { limits: ["nasRequest"] }),
  "POST /api/v1/me/nas/password/vault/options": internal(S, { limits: ["nasRequest"] }),
  "PUT /api/v1/me/nas/password/vault": p("帳號", S, { limits: ["nasRequest"] }),
  "POST /api/v1/me/nas/password/reveal/options": internal(S, { limits: ["nasRequest"] }),
  "POST /api/v1/me/nas/password/reveal": p("帳號", S, { limits: ["nasRequest"] }),

  // 應用
  "GET /api/v1/apps": scoped("應用", "apps:read"),
  "POST /api/v1/apps/{id}/favorite": p("應用", S),
  "POST /api/v1/apps/{id}/opened": p("應用", S),
  "GET /api/v1/apps/{id}/icon": p("應用", ["anyone"]),
  "GET /api/v1/admin/apps": scoped("應用", "apps:read"),
  "POST /api/v1/admin/apps": scoped("應用", "apps:write"),
  "GET /api/v1/admin/apps/{id}/owner-candidates": scoped("應用", "apps:read"),
  "GET /api/v1/admin/app-categories": scoped("應用", "apps:read"),
  "POST /api/v1/admin/apps/{id}/enable": scoped("應用", "apps:write"),
  "PATCH /api/v1/admin/apps/{id}": scoped("應用", "apps:write", { limits: ["adminNotice"] }),
  "PUT /api/v1/admin/apps/{id}/position": scoped("應用", "apps:write"),
  "POST /api/v1/admin/apps/{id}/disable": scoped("應用", "apps:write"),
  "GET /api/v1/admin/apps/{id}/deletion": scoped("應用", "apps:read"),
  "POST /api/v1/admin/apps/{id}/delete": scoped("應用", "apps:write"),
  "GET /api/v1/admin/apps/{id}/links": scoped("應用", "apps:read"),
  "POST /api/v1/admin/apps/{id}/links": scoped("應用", "apps:write"),
  "PATCH /api/v1/admin/apps/{id}/links/{linkId}": scoped("應用", "apps:write"),
  "POST /api/v1/admin/apps/{id}/links/{linkId}/delete": scoped("應用", "apps:write"),
  "PUT /api/v1/admin/apps/{id}/links/order": scoped("應用", "apps:write"),
  "POST /api/v1/admin/apps/{id}/icon": scoped("應用", "apps:write", {
    limits: ["iconUpload", "iconUploadAll"],
  }),
  "POST /api/v1/admin/apps/{id}/icon/remove": scoped("應用", "apps:write"),
  "POST /api/v1/admin/apps/{id}/icon/preset": scoped("應用", "apps:write", {
    limits: ["iconUpload", "iconUploadAll"],
  }),
  "GET /api/v1/apps/{id}/links/{linkId}/icon": p("應用", ["anyone"]),
  "POST /api/v1/admin/apps/{id}/links/{linkId}/icon": scoped("應用", "apps:write", {
    limits: ["iconUpload", "iconUploadAll"],
  }),
  "POST /api/v1/admin/apps/{id}/links/{linkId}/icon/preset": scoped("應用", "apps:write", {
    limits: ["iconUpload", "iconUploadAll"],
  }),
  "POST /api/v1/admin/apps/{id}/links/{linkId}/icon/remove": scoped("應用", "apps:write"),
  // Single sign-on holds client secrets: browser and CLI only.
  "GET /api/v1/admin/apps/{id}/sso": p("應用", S),
  "PUT /api/v1/admin/apps/{id}/sso": p("應用", S, { limits: ["ssoRequest"] }),
  "POST /api/v1/admin/apps/{id}/sso/secret": p("應用", S, { limits: ["ssoRequest"] }),
  "POST /api/v1/admin/apps/{id}/sso/rotate": p("應用", S, { limits: ["ssoRequest"] }),
  "POST /api/v1/admin/apps/{id}/sso/revoke": p("應用", S, { limits: ["ssoRequest"] }),

  // 路由與閘道
  "GET /api/v1/admin/app-routes": scoped("自架服務與閘道", "apps:read"),
  "POST /api/v1/admin/app-routes": scoped("自架服務與閘道", "apps:write"),
  "PATCH /api/v1/admin/app-routes/{id}": scoped("自架服務與閘道", "apps:write"),
  "POST /api/v1/admin/app-routes/custom-host-check": scoped("自架服務與閘道", "apps:read", {
    limits: ["customHostCheck"],
  }),
  "POST /api/v1/admin/app-routes/{id}/delete": scoped("自架服務與閘道", "apps:write"),
  "POST /api/v1/admin/app-routes/{id}/heartbeat": scoped("自架服務與閘道", "apps:write"),
  "POST /api/v1/admin/app-routes/networks": p("自架服務與閘道", S),
  "GET /api/v1/admin/app-routes/networks/{id}/deletion": p("自架服務與閘道", S),
  "POST /api/v1/admin/app-routes/networks/{id}/delete": p("自架服務與閘道", S),
  "POST /api/v1/admin/app-routes/publish": scoped("自架服務與閘道", "apps:write"),
  "POST /api/v1/admin/app-routes/probe": scoped("自架服務與閘道", "apps:write"),
  "GET /api/v1/admin/app-routes/probe/{id}": scoped("自架服務與閘道", "apps:write"),
  "GET /api/v1/admin/app-routes/{id}/history": scoped("自架服務與閘道", "apps:read"),
  "POST /api/v1/admin/app-routes/{id}/revert": scoped("自架服務與閘道", "apps:write"),
  "GET /api/v1/admin/app-routes/sync": p("自架服務與閘道", S),
  "POST /api/v1/admin/app-routes/{id}/access-preview": scoped("自架服務與閘道", "apps:read"),
  "POST /api/v1/admin/app-routes/{id}/sessions/revoke": scoped("自架服務與閘道", "apps:write"),
  "POST /api/v1/admin/app-routes/{id}/sso": p("自架服務與閘道", S),
  "POST /api/v1/admin/app-routes/{id}/sso/unlink": p("自架服務與閘道", S),
  "GET /api/v1/admin/route-drafts/options": scoped("自架服務與閘道", "apps:read"),
  "GET /api/v1/admin/route-drafts": scoped("自架服務與閘道", "apps:read"),
  "POST /api/v1/admin/route-drafts": scoped("自架服務與閘道", "apps:write"),
  "POST /api/v1/admin/route-drafts/preview": scoped("自架服務與閘道", "apps:read"),
  "PATCH /api/v1/admin/route-drafts/{id}": scoped("自架服務與閘道", "apps:write"),
  "GET /api/v1/gateway-agent/config": internal(["gateway_agent"]),
  "POST /api/v1/gateway-agent/report": internal(["gateway_agent"]),
  "GET /api/v1/internal/probe-targets": internal(["gateway_agent"]),

  // 外部人員
  "GET /api/v1/admin/app-routes/{id}/externals": scoped("外部人員", "guests:write"),
  "PUT /api/v1/admin/app-routes/{id}/externals": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/externals/patterns": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/externals/patterns/{patternId}/delete": scoped(
    "外部人員",
    "guests:write",
  ),
  "GET /api/v1/admin/app-routes/{id}/guests": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/guests": scoped("外部人員", "guests:write", {
    limits: ["guestInvite", "guestInviteRoute"],
  }),
  "PATCH /api/v1/admin/app-routes/{id}/guests/{grantId}": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/guests/{grantId}/revoke": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/guests/{grantId}/restore": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/guests/{grantId}/sessions/revoke": scoped(
    "外部人員",
    "guests:write",
  ),
  "POST /api/v1/admin/app-routes/{id}/guests/{grantId}/delete": scoped("外部人員", "guests:write"),
  "GET /api/v1/admin/app-routes/{id}/access-requests": scoped("外部人員", "guests:write"),
  "POST /api/v1/admin/app-routes/{id}/access-requests/{requestId}/approve": scoped(
    "外部人員",
    "guests:write",
  ),
  "POST /api/v1/admin/app-routes/{id}/access-requests/{requestId}/decline": scoped(
    "外部人員",
    "guests:write",
  ),
  "GET /api/v1/gateway/sign-in": internal(["guest"]),
  "POST /api/v1/gateway/sign-in/external/start": internal(["guest"], { limits: ["guestStart"] }),
  "POST /api/v1/gateway/sign-in/external/verify": internal(["guest"], { limits: ["guestCheck"] }),
  "GET /api/v1/gateway/sign-in/link": internal(["guest"]),
  "POST /api/v1/gateway/sign-in/external/link": internal(["guest"], { limits: ["guestCheck"] }),
  "POST /api/v1/gateway/sign-in/external/continue": internal(["guest"]),
  "POST /api/v1/gateway/sign-in/external/request": internal(["guest"], {
    limits: ["accessRequest"],
  }),
  "GET /api/v1/guest/me": internal(["guest"]),
  "POST /api/v1/guest/sign-out": internal(["guest"]),

  // 權杖
  "GET /api/v1/me/api-tokens": p("權杖", S),
  "POST /api/v1/me/api-tokens": p("權杖", S),
  "POST /api/v1/me/api-tokens/{id}/rotate": p("權杖", S, { limits: ["tokenRotate"] }),
  "POST /api/v1/me/api-tokens/{id}/revoke-previous": p("權杖", S, { limits: ["tokenRotate"] }),
  "POST /api/v1/me/api-tokens/{id}/revoke": p("權杖", S),
  "GET /api/v1/admin/api-tokens": p("權杖", S),
  "POST /api/v1/admin/api-tokens/{id}/revoke": p("權杖", S),
  "GET /api/v1/me/access-tokens": p("權杖", S),
  "POST /api/v1/me/access-tokens": p("權杖", S),
  "POST /api/v1/me/access-tokens/{id}/rotate": p("權杖", S, { limits: ["tokenRotate"] }),
  "POST /api/v1/me/access-tokens/{id}/revoke-previous": p("權杖", S, { limits: ["tokenRotate"] }),
  "POST /api/v1/me/access-tokens/{id}/revoke": p("權杖", S),
  "GET /api/v1/admin/access-tokens": p("權杖", S),
  "POST /api/v1/admin/access-tokens": p("權杖", S),
  "PATCH /api/v1/admin/access-tokens/{id}": p("權杖", S),
  "POST /api/v1/admin/access-tokens/{id}/rotate": p("權杖", S, { limits: ["tokenRotate"] }),
  "POST /api/v1/admin/access-tokens/{id}/revoke-previous": p("權杖", S, {
    limits: ["tokenRotate"],
  }),
  "POST /api/v1/admin/access-tokens/{id}/revoke": p("權杖", S),
  "GET /api/v1/admin/app-routes/{id}/service-tokens": p("權杖", S),
  "POST /api/v1/admin/app-routes/{id}/service-tokens": p("權杖", S),
  "POST /api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/rotate": p("權杖", S, {
    limits: ["tokenRotate"],
  }),
  "POST /api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke-previous": p("權杖", S, {
    limits: ["tokenRotate"],
  }),
  "POST /api/v1/admin/app-routes/{id}/service-tokens/{tokenId}/revoke": p("權杖", S),

  // 目錄 API
  "GET /api/v1/apps/me": p("目錄 API", ["route_token"]),
  "GET /api/v1/apps/me/users/{sub}": p("目錄 API", ["route_token"]),
  "POST /api/v1/apps/me/users/lookup": p("目錄 API", ["route_token"]),
  "GET /api/v1/apps/me/users": p("目錄 API", ["route_token"]),

  // 通知
  "GET /api/v1/notifications": scoped("通知", "notifications:read"),
  "GET /api/v1/notifications/unread-count": scoped("通知", "notifications:read"),
  "GET /api/v1/notifications/read-count": scoped("通知", "notifications:read"),
  "POST /api/v1/notifications/read": scoped("通知", "notifications:write"),
  "POST /api/v1/notifications/read-all": scoped("通知", "notifications:write"),
  "POST /api/v1/notifications/archive": scoped("通知", "notifications:write", {
    limits: ["notificationDelete"],
  }),
  "POST /api/v1/notifications/unarchive": scoped("通知", "notifications:write", {
    limits: ["notificationDelete"],
  }),
  "POST /api/v1/notifications/archive-read": scoped("通知", "notifications:write", {
    limits: ["notificationDelete"],
  }),
  "GET /api/v1/me/notification-log": scoped("通知", "notifications:read"),
  "GET /api/v1/me/notification-preferences": p("通知", S),
  "PUT /api/v1/me/notification-preferences": p("通知", S),
  "POST /api/v1/me/push-subscriptions": p("通知", S),
  "PATCH /api/v1/me/push-subscriptions/{id}": p("通知", S),
  "DELETE /api/v1/me/push-subscriptions/{id}": p("通知", S),
  "POST /api/v1/me/push-subscriptions/{id}/test": p("通知", S, { limits: ["notificationTest"] }),
  "POST /api/v1/notifications/act": internal(["action_link"], {
    limits: ["notificationAct", "notificationActAll"],
  }),
  "POST /api/v1/internal/alerts": internal(["webhook"]),

  // 服務狀態
  "GET /api/v1/status/monitoring": scoped("服務狀態", "status:read"),
  "GET /api/v1/status/network": scoped("服務狀態", "status:read"),
  "GET /api/v1/status/incidents": scoped("服務狀態", "status:read"),
  "GET /api/v1/status/monitoring/{id}": scoped("服務狀態", "status:read"),

  // 信箱
  "GET /api/v1/mail/mailboxes": p("信箱", S),
  "POST /api/v1/mail/mailboxes": p("信箱", S),
  "GET /api/v1/mail/messages": p("信箱", S),
  "GET /api/v1/mail/messages/{id}": p("信箱", S),
  "DELETE /api/v1/mail/messages/{id}": p("信箱", S),
  "PATCH /api/v1/mail/messages/{id}/state": p("信箱", S),
  "POST /api/v1/mail/messages/{id}/trash": p("信箱", S),
  "POST /api/v1/mail/messages/{id}/restore": p("信箱", S),
  "GET /api/v1/mail/messages/{id}/raw": p("信箱", S),
  "GET /api/v1/mail/messages/{id}/attachments/{attachmentId}": p("信箱", S),

  // Connect 橋接
  // Browser sessions and CLI sessions (full or connect) only: a personal API token never mints one.
  "POST /api/v1/me/connect-token": p("Connect 橋接", S, {
    scope: "connect",
    limits: ["connectToken"],
  }),
  "GET /.well-known/connect-token-keys.json": p("Connect 橋接", ["anyone"]),
  "GET /api/v1/connect/trust-anchors": p("Connect 橋接", ["browser"], { limits: ["trustAnchors"] }),
  "GET /api/v1/connect-bridge/stream": internal(["bridge"]),
  "GET /api/v1/connect-bridge/stream-keys": internal(["bridge"]),
  "POST /api/v1/connect-bridge/notify": internal(["bridge"]),
  "POST /api/v1/connect-bridge/leases/renew": internal(["bridge"]),
  "POST /api/v1/connect-bridge/machine-events": internal(["bridge"]),
  "POST /api/v1/connect-bridge/machine-changes": internal(["bridge"]),
  "POST /api/v1/connect-bridge/revocations": internal(["bridge"]),
  "POST /api/v1/connect-bridge/chain-roots": internal(["bridge"]),
  "POST /api/v1/connect-bridge/mesh-signer": internal(["bridge"]),
  "POST /api/v1/connect-bridge/mesh-approval": internal(["bridge"]),
  "POST /api/v1/connect-bridge/mesh-group-approval": internal(["bridge"]),
  "POST /api/v1/connect-bridge/mesh-edge": internal(["bridge"]),

  // 管理
  "PATCH /api/v1/admin/users/{id}/username": p("管理", S),
  "GET /api/v1/admin/users/{id}/email": p("管理", S),
  "POST /api/v1/admin/users/{id}/email": p("管理", S, { limits: ["emailLink"] }),
  "POST /api/v1/admin/users/{id}/invitation": p("管理", S, { limits: ["memberInvite"] }),
  "GET /api/v1/admin/users": p("管理", S),
  "POST /api/v1/admin/users": p("管理", S, { limits: ["memberInvite", "adminNotice"] }),
  "GET /api/v1/admin/users/{id}": p("管理", S),
  "PATCH /api/v1/admin/users/{id}": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/admin/users/{id}/deletion": p("管理", S),
  "POST /api/v1/admin/users/{id}/delete": p("管理", S),
  "POST /api/v1/admin/automation-accounts": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/admin/automation-accounts/{id}": p("管理", S),
  "PUT /api/v1/admin/automation-accounts/{id}/key": p("管理", S),
  "POST /api/v1/admin/automation-accounts/{id}/revoke": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/admin/users/{id}/security": p("管理", S),
  "GET /api/v1/admin/users/{id}/personal-prefix": p("管理", S),
  "GET /api/v1/admin/users/{id}/personal-prefix/preview": p("管理", S),
  "PATCH /api/v1/admin/users/{id}/personal-prefix": p("管理", S),
  "GET /api/v1/admin/personal-prefixes": p("管理", S),
  "POST /api/v1/admin/personal-prefixes/{prefix}/release": p("管理", S),
  "POST /api/v1/admin/users/{id}/mfa/reset": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/admin/audit": p("管理", S),
  "GET /api/v1/admin/notification-log": p("管理", S),
  "GET /api/v1/admin/sign-in-protection": p("管理", S),
  "POST /api/v1/admin/sign-in-protection/blocks/{id}/clear": p("管理", S),
  "POST /api/v1/admin/sign-in-protection/networks": p("管理", S),
  "POST /api/v1/admin/sign-in-protection/networks/{id}/delete": p("管理", S),
  "GET /api/v1/admin/status": p("管理", S),
  "GET /api/v1/admin/status/cluster": p("管理", S),
  "GET /api/v1/admin/status/waf/policy": p("管理", ["browser"]),
  "POST /api/v1/admin/status/waf/policy": p("管理", ["browser"], { limits: ["adminNotice"] }),
  "GET /api/v1/admin/status/waf/events": p("管理", ["browser"]),
  "GET /api/v1/admin/status/waf": p("管理", ["browser"]),
  "POST /api/v1/admin/status/waf": p("管理", ["browser"], { limits: ["adminNotice"] }),
  "GET /api/v1/admin/status/backups": p("管理", S),
  "GET /api/v1/admin/alerts/active": p("管理", S),
  "GET /api/v1/admin/sync-jobs": p("管理", S),
  "GET /api/v1/admin/sync": p("管理", S),
  "GET /api/v1/admin/sync/github/people": p("管理", S),
  "POST /api/v1/admin/sync/{provider}/refresh": p("管理", S),
  "GET /api/v1/admin/roles": p("管理", S),
  "POST /api/v1/admin/roles": p("管理", S),
  "GET /api/v1/admin/roles/{id}": p("管理", S),
  "PATCH /api/v1/admin/roles/{id}": p("管理", S, { limits: ["adminNotice"] }),
  "POST /api/v1/admin/roles/{id}/members": p("管理", S),
  "DELETE /api/v1/admin/roles/{id}/members/{userId}": p("管理", S),
  "GET /api/v1/admin/roles/{id}/deletion": p("管理", S),
  "POST /api/v1/admin/roles/{id}/delete": p("管理", S, { limits: ["adminNotice"] }),
  "GET /api/v1/admin/nas": p("管理", S),
  "GET /api/v1/admin/mailboxes": p("管理", S),
  "POST /api/v1/admin/mailboxes": p("管理", S),
  "PATCH /api/v1/admin/mailboxes/{id}": p("管理", S),
  "GET /api/v1/admin/connect-bridge/credentials": p("管理", S),
  "POST /api/v1/admin/connect-bridge/credentials": p("管理", S),
  "POST /api/v1/admin/connect-bridge/credentials/rotate": p("管理", S),
  "POST /api/v1/admin/connect-bridge/credentials/{id}/revoke": p("管理", S),
};

/**
 * Announcements (the announcements feature registers these routes): posting goes through the
 * shared posting limits. Listed here so the numbers live in one place; merged into POLICIES.
 */
export const ANNOUNCEMENT_POLICIES: Record<string, Policy> = {
  "GET /api/v1/announcements": scoped("公告", "announcements:read"),
  "GET /api/v1/announcements/unread-count": scoped("公告", "announcements:read"),
  "GET /api/v1/announcements/{id}": scoped("公告", "announcements:read"),
  // Previews, pickers and one's own read state change nothing anyone else sees.
  "POST /api/v1/announcements/{id}/read": scoped("公告", "announcements:read"),
  "POST /api/v1/announcements/read-all": scoped("公告", "announcements:read"),
  "GET /api/v1/announcements/options": scoped("公告", "announcements:read"),
  "POST /api/v1/announcements/reach": scoped("公告", "announcements:read"),
  "POST /api/v1/announcements": scoped("公告", "announcements:write", {
    limits: [
      "announcementMemberDay",
      "announcementMembers",
      "announcementAdminHour",
      "announcementAdminDay",
    ],
  }),
  "PATCH /api/v1/announcements/{id}": scoped("公告", "announcements:write"),
  "GET /api/v1/announcements/{id}/deletion": scoped("公告", "announcements:read"),
  "DELETE /api/v1/announcements/{id}": scoped("公告", "announcements:write"),
};
Object.assign(POLICIES, ANNOUNCEMENT_POLICIES);

/**
 * Routes registered with plain `app.get`/`app.post` (not OpenAPI operations): each still declares who may
 * call it, because the API guard refuses any /api/v1 route with no policy (default deny). Each checks its
 * own credential; these rows only make the declaration explicit. Merged into POLICIES.
 */
export const RAW_ROUTE_POLICIES: Record<string, Policy> = {
  // GitHub/Discord send the browser back here; the state cookie is the only input trusted.
  "GET /api/v1/auth/oauth/{provider}/callback": internal(["browser"]),
  // A route's sign-in step: the browser's Portal session decides, then a one-time code goes to the agent.
  "GET /api/v1/gateway/authorize": internal(["browser"]),
  // The realtime stream: the session cookie only (bearer refused by the route).
  "GET /api/v1/events": internal(["browser"]),
  // Prometheus with the metrics token (a shared secret, like a webhook).
  "GET /api/v1/internal/metrics": internal(["webhook"]),
  "GET /api/v1/gateway-agent/state": internal(["gateway_agent"]),
  // Registered only when gateway signing is configured (GATEWAY_CONFIG_SIGNING_KEY + agent token).
  "GET /api/v1/gateway-agent/stream": internal(["gateway_agent"]),
  "POST /api/v1/gateway-agent/redeem": internal(["gateway_agent"]),
  "POST /api/v1/gateway-agent/sessions/revoke": internal(["gateway_agent"]),
  "POST /api/v1/gateway-agent/usage": internal(["gateway_agent"]),
  "POST /api/v1/gateway-agent/probe-results": internal(["gateway_agent"]),
  // The mail worker (one handler for the whole prefix, app.all): MAILBOX_STORAGE_TOKEN, plus a signed
  // assertion naming the person for mailbox reads and changes.
  "GET /api/v1/internal/mail/*": internal(["webhook"]),
  "POST /api/v1/internal/mail/*": internal(["webhook"]),
  "PATCH /api/v1/internal/mail/*": internal(["webhook"]),
  "DELETE /api/v1/internal/mail/*": internal(["webhook"]),
};
Object.assign(POLICIES, RAW_ROUTE_POLICIES);

// ── Lookup ───────────────────────────────────────────────────────────────────────────────

type Compiled = {
  method: string;
  pattern: RegExp;
  params: string[];
  key: string;
  policy: Policy;
  rank: number;
};

const compiled: Compiled[] = Object.entries(POLICIES)
  .map(([key, policy]) => {
    const [method = "", path = ""] = key.split(" ");
    const params: string[] = [];
    // A trailing `/*` is a whole prefix served by one handler (app.all), matched last.
    const prefix = path.endsWith("/*");
    const source = (prefix ? path.slice(0, -2) : path)
      .split(/(\{[^}]+\})/)
      .map((part) => {
        const name = /^\{([^}]+)\}$/.exec(part)?.[1];
        if (!name) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        params.push(name);
        return "([^/]+)";
      })
      .join("");
    const pattern = new RegExp(`^${source}${prefix ? "/.+" : ""}$`);
    return { method, pattern, params, key, policy, rank: params.length + (prefix ? 100 : 0) };
  })
  // Literal paths before parameterised ones (/admin/app-routes/sync before /{id}), prefixes last.
  .sort((a, b) => a.rank - b.rank);

export type Matched = { key: string; policy: Policy; params: Record<string, string> };

/** The policy for a request, with its path parameters; HEAD uses GET's. */
export function policyFor(method: string, path: string): Matched | null {
  const verb = method === "HEAD" ? "GET" : method;
  for (const entry of compiled) {
    if (entry.method !== verb) continue;
    const match = entry.pattern.exec(path);
    if (!match) continue;
    const params: Record<string, string> = {};
    entry.params.forEach((name, index) => {
      params[name] = decodeURIComponent(match[index + 1] ?? "");
    });
    return { key: entry.key, policy: entry.policy, params };
  }
  return null;
}

/** "每分鐘 60 次（每人）" for the docs and error pages. */
export function describeLimit(rule: Limit): string {
  const window =
    rule.windowMs === MINUTE
      ? "每分鐘"
      : rule.windowMs === HOUR
        ? "每小時"
        : rule.windowMs === DAY
          ? "每天"
          : rule.windowMs % MINUTE === 0
            ? `每 ${rule.windowMs / MINUTE} 分鐘`
            : `每 ${rule.windowMs / 1000} 秒`;
  const by: Record<LimitKey, string> = {
    user: "每人",
    ip: "每個來源 IP",
    token: "每個權杖",
    site: "全站",
    route: "每個自架服務",
    email: "每個信箱",
  };
  return `${window} ${rule.limit} 次（${by[rule.key]}）`;
}
