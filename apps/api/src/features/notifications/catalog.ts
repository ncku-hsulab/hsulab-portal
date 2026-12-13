import { z } from "zod";
import { systemAlert } from "../alerts/topic.ts";
import { announcementPosted } from "../announcements/topic.ts";
import {
  defineTopic,
  type ChannelOverride,
  type Rendered,
  type RenderContext,
  type Topic,
} from "./topics.ts";

/**
 * Every Portal notification topic. Data holds only what the text needs — no secrets, codes
 * or tokens — and every URL is a dashboard page that only shows; nothing changes on open.
 */

// Long names are shortened rather than refused: a notification never fails its transaction.
const shortText = z.string().transform((value) => value.slice(0, 200));
const code = z.string().transform((value) => value.slice(0, 60));
const label = z
  .string()
  .min(1)
  .transform((value) => value.slice(0, 120));

function formatDate(iso: string, timeZone: string): string {
  try {
    const date = new Date(iso);
    const day = new Intl.DateTimeFormat("zh-TW", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).format(date);
    const time = new Intl.DateTimeFormat("zh-TW", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
    return `${day} ${time}`;
  } catch {
    return iso;
  }
}
const by = (context: RenderContext) => (context.actorName ? `${context.actorName} ` : "管理員");

// 帳號與權限

export const accountActivated = defineTopic({
  key: "account.activated",
  label: "帳號啟用",
  category: "account",
  data: z.object({ by: z.enum(["self", "admin"]) }),
  url: () => "/",
  render: (data, context) => ({
    title: "帳號已啟用",
    body:
      data.by === "self"
        ? "你的 HsuLab 帳號已完成信箱驗證並啟用，可以開始使用獲准的應用。"
        : `${by(context)}已重新啟用你的 HsuLab 帳號。`,
  }),
});

export const accountRolesChanged = defineTopic({
  key: "account.roles_changed",
  label: "角色變更",
  category: "account",
  data: z.object({ added: z.array(label).max(20), removed: z.array(label).max(20) }),
  url: () => "/account",
  render: (data, context) => ({
    title: "你的角色已變更",
    body: [
      `${by(context)}調整了你的角色，可使用的應用可能不同。`,
      data.added.length ? `新增：${data.added.join("、")}。` : "",
      data.removed.length ? `移除：${data.removed.join("、")}。` : "",
    ].join(""),
  }),
});

export const nasEnabled = defineTopic({
  key: "account.nas_enabled",
  label: "NAS 開通",
  category: "account",
  data: z.object({ username: label }),
  url: () => "/account/nas",
  render: (data) => ({
    title: "NAS 帳號已開通",
    body: `NAS 帳號 ${data.username} 已可使用；第一次使用前請在入口設定 SMB 密碼。`,
  }),
});

export const nasDisabled = defineTopic({
  key: "account.nas_disabled",
  label: "NAS 停用",
  category: "account",
  data: z.object({ username: label }),
  url: () => "/account/nas",
  render: (data) => ({
    title: "NAS 帳號已停用",
    body: `NAS 帳號 ${data.username} 已停用，無法再登入或連線 SMB。`,
  }),
});

// 安全

export const newSignIn = defineTopic({
  key: "security.new_sign_in",
  label: "新裝置登入",
  category: "security",
  data: z.object({
    device: label,
    method: z.enum(["EMAIL", "PASSKEY", "GITHUB", "DISCORD", "AUTOMATION_KEY", "DEVICE"]),
    ipAddress: z.string().max(64).nullable(),
    at: z.iso.datetime(),
  }),
  url: () => "/security/sessions",
  render: (data, context) => {
    // Latin names get spaces around them, as elsewhere in the dashboard's copy.
    const method = {
      EMAIL: "電子郵件",
      PASSKEY: " Passkey ",
      GITHUB: " GitHub ",
      DISCORD: " Discord ",
      AUTOMATION_KEY: "自動化金鑰",
      DEVICE: "其他裝置核准",
    };
    return {
      title: "新裝置登入",
      body: `${formatDate(data.at, context.timeZone)} 以${method[data.method]}從 ${data.device}${
        data.ipAddress ? `（${data.ipAddress}）` : " "
      }登入了你的帳號。若不是你，請立即登出該裝置並檢查登入方式。`,
    };
  },
});

export const passkeyAdded = defineTopic({
  key: "security.passkey_added",
  label: "新增 Passkey",
  category: "security",
  data: z.object({ provider: z.string().max(80).nullable() }),
  url: () => "/security/passkeys",
  render: (data) => ({
    title: "已新增 Passkey",
    body: `你的帳號新增了一把${data.provider ? ` ${data.provider} 的` : ""} Passkey。若不是你，請立即移除並登出所有裝置。`,
  }),
});

export const passkeyRemoved = defineTopic({
  key: "security.passkey_removed",
  label: "移除 Passkey",
  category: "security",
  data: z.object({ name: z.string().max(80).nullable() }),
  url: () => "/security/passkeys",
  render: (data) => ({
    title: "已移除 Passkey",
    body: `你的帳號移除了一把 Passkey${data.name ? `（${data.name}）` : ""}。若不是你，請立即檢查登入裝置。`,
  }),
});

const mfaChangeText = {
  enabled: "已啟用驗證器，登入時需要輸入驗證碼。",
  disabled: "已關閉驗證器與復原碼。",
  recovery_codes: "已重新產生復原碼，舊的復原碼不能再使用。",
  admin_reset: "管理員已重設你的驗證器與復原碼，並登出所有裝置。請重新登入後再設定驗證器。",
} as const;
export const mfaChanged = defineTopic({
  key: "security.mfa_changed",
  label: "驗證方式變更",
  category: "security",
  data: z.object({
    change: z.enum(["enabled", "disabled", "recovery_codes", "admin_reset"]),
    reason: shortText.optional(),
  }),
  url: () => "/security/authenticator",
  render: (data) => ({
    title: "驗證方式已變更",
    body: `${mfaChangeText[data.change]}${data.reason ? `原因：${data.reason}。` : ""}若您不知情，請立即聯絡實驗室管理員。`,
  }),
});

export const linkedAccountChanged = defineTopic({
  key: "security.linked_account_changed",
  label: "連結帳號變更",
  category: "security",
  data: z.object({
    provider: z.enum(["github", "discord"]),
    change: z.enum(["linked", "unlinked"]),
  }),
  url: () => "/security/linked",
  render: (data) => {
    const name = data.provider === "github" ? "GitHub" : "Discord";
    return data.change === "linked"
      ? { title: `已連結 ${name}`, body: `你的帳號已連結 ${name}，之後可以用它登入。` }
      : { title: `已解除 ${name}`, body: `你的帳號已解除與 ${name} 的連結。` };
  },
});

export const accessTokenExpiring = defineTopic({
  key: "security.access_token_expiring",
  label: "存取權杖到期",
  category: "security",
  data: z.object({
    name: label,
    kind: z.enum(["PERSONAL", "SERVICE"]),
    expiresAt: z.iso.datetime(),
  }),
  url: (_subject, data) => (data.kind === "PERSONAL" ? "/security/tokens" : "/admin/tokens"),
  render: (data, context) => ({
    title: "存取權杖快到期",
    body: `${data.kind === "SERVICE" ? "服務" : ""}權杖「${data.name}」將於 ${formatDate(
      data.expiresAt,
      context.timeZone,
    )} 到期，到期後使用它的工具會無法連線。需要時請建立新權杖。`,
  }),
});

export const apiTokenExpiring = defineTopic({
  key: "security.api_token_expiring",
  label: "API 權杖到期",
  category: "security",
  data: z.object({ name: label, expiresAt: z.iso.datetime() }),
  url: () => "/security/tokens",
  render: (data, context) => ({
    title: "API 權杖快到期",
    body: `API 權杖「${data.name}」將於 ${formatDate(
      data.expiresAt,
      context.timeZone,
    )} 到期，到期後使用它的腳本會無法呼叫 API。需要時請建立新權杖。`,
  }),
});

/** Someone (a person, an API token or an address) keeps hitting the API's rate limits. */
export const apiRateLimited = defineTopic({
  key: "security.api_rate_limited",
  label: "API 限流",
  // An IT notification (administrators with 「IT／基礎設施人員」 on), muted with 背景工作.
  category: "system",
  data: z.object({
    /** Who: a person's name, an API token's prefix, or an address. */
    who: label,
    kind: z.enum(["user", "token", "ip"]),
    count: z.number().int().min(1),
  }),
  url: () => "/admin/audit?action=api",
  render: (data) => ({
    title: "API 被大量呼叫",
    body: `${
      data.kind === "token" ? "API 權杖 " : data.kind === "ip" ? "來源 " : ""
    }${data.who} 在一小時內被限流 ${data.count} 次。請到稽核查看，需要時撤銷權杖或停用帳號。`,
  }),
});

/** The same address was blocked from signing in again and again (its third block in 24 h). */
export const signInBlockedRepeat = defineTopic({
  key: "security.sign_in_blocked_repeat",
  label: "登入一再被擋",
  // An IT notification (administrators with 「IT／基礎設施人員」 on), muted with 背景工作.
  category: "system",
  data: z.object({ address: label, blocks: z.number().int().min(1) }),
  url: () => "/admin/system/sign-in",
  render: (data) => ({
    title: "登入一再被擋",
    body: `來源 ${data.address} 在 24 小時內第 ${data.blocks} 次因嘗試太多被擋，這次要等 24 小時。若是實驗室的網路，可以加入信任網段。`,
  }),
});

/** An address on a trusted network went past a sign-in limit (only counted, never blocked). */
export const trustedNetworkBusy = defineTopic({
  key: "security.trusted_network_busy",
  label: "信任網段登入量",
  // An IT notification (administrators with 「IT／基礎設施人員」 on), muted with 背景工作.
  category: "system",
  data: z.object({ address: label, network: label }),
  url: () => "/admin/system/sign-in",
  render: (data) => ({
    title: "信任網段的登入量偏高",
    body: `${data.network} 的 ${data.address} 超過了一般來源的登入限額。因為是信任網段所以沒有擋；若這個網段不該被信任，請到登入防護調整。`,
  }),
});
// 成員與應用

const person = z.object({ username: label, displayName: label });
export const userCreated = defineTopic({
  key: "membership.user_created",
  label: "新帳號",
  category: "membership",
  it: true,
  data: person,
  url: (subject) => `/admin/users/u/${subject.id}`,
  render: (data, context) => ({
    title: "新帳號等待啟用",
    body: `${by(context)}建立了 ${data.displayName}（@${data.username}），對方完成信箱驗證後才會啟用。`,
  }),
});

// Automation test accounts (2026-12-04): every key sign-in at once; signatures grouped per hour.
const automation = z.object({ username: label, displayName: label });
export const automationCreated = defineTopic({
  key: "membership.automation_created",
  label: "建立自動化帳號",
  category: "membership",
  it: true,
  data: automation.extend({ admin: z.boolean() }),
  url: (subject) => `/admin/users/u/${subject.id}`,
  render: (data, context) => ({
    title: "已建立自動化測試帳號",
    body: `${by(context)}建立了自動化測試帳號 ${data.displayName}（@${data.username}）${data.admin ? "，並給它管理員權限" : ""}。`,
  }),
});

export const automationSignedIn = defineTopic({
  key: "membership.automation_signed_in",
  label: "自動化帳號登入",
  category: "membership",
  it: true,
  data: automation.extend({ keyLabel: label }),
  url: (subject) => `/admin/users/u/${subject.id}`,
  render: (data) => ({
    title: "自動化帳號已登入",
    body: `${data.displayName}（@${data.username}）用金鑰「${data.keyLabel}」登入了 CLI。`,
  }),
});

export const automationSigned = defineTopic({
  key: "membership.automation_signed",
  label: "自動化帳號簽署",
  category: "membership",
  it: true,
  data: automation.extend({ count: z.number().int().min(1) }),
  url: (subject) => `/admin/users/u/${subject.id}`,
  // One per account per hour; later signatures in the same hour raise the count in place.
  render: (data) => ({
    title: "自動化帳號正在簽署",
    body:
      data.count === 1
        ? `${data.displayName}（@${data.username}）在 HsuLab Connect 簽署了文件。這一小時內的簽署會合併在這則通知。`
        : `${data.displayName}（@${data.username}）在這一小時簽署了 ${data.count} 次。`,
  }),
});

export const automationRevoked = defineTopic({
  key: "membership.automation_revoked",
  label: "撤銷自動化帳號",
  category: "membership",
  it: true,
  data: automation,
  url: (subject) => `/admin/users/u/${subject.id}`,
  render: (data, context) => ({
    title: "已撤銷自動化測試帳號",
    body: `${by(context)}撤銷了 ${data.displayName}（@${data.username}），它的登入與簽署都已停止。`,
  }),
});

export const userActivated = defineTopic({
  key: "membership.user_activated",
  label: "新成員啟用",
  category: "membership",
  it: true,
  data: person,
  url: (subject) => `/admin/users/u/${subject.id}`,
  render: (data) => ({
    title: "新成員已啟用帳號",
    body: `${data.displayName}（@${data.username}）完成了信箱驗證，帳號已啟用。`,
  }),
});

export const appOwnerTransferred = defineTopic({
  key: "membership.app_owner_transferred",
  label: "應用負責人",
  category: "membership",
  /** `team`: handed to a role; every active holder hears it. */
  data: z.object({ name: label, team: label.optional() }),
  url: (subject) => `/admin/apps/a/${subject.id}`,
  render: (data, context) => ({
    title: "你成為應用負責人",
    body: data.team
      ? `${by(context)}把「${data.name}」交給「${data.team}」管理，你在這個角色裡，可以在應用目錄調整它的設定與存取。`
      : `${by(context)}把「${data.name}」交給你管理，你可以在應用目錄調整它的設定與存取。`,
  }),
});

/** An external person asks to use a route (gateway access v2); its owner, or admins, decide. */
export const guestAccessRequested = defineTopic({
  key: "membership.guest_access_requested",
  label: "外部人員請求",
  category: "membership",
  data: z
    .object({
      app: label,
      email: z.string().max(254),
      name: z.string().max(80).nullable(),
      entryId: z.uuid(),
      /** Admins decide for routes without an owner: their link opens the console. */
      console: z.boolean(),
    })
    .strict(),
  url: (_subject, data) =>
    `/${data.console ? "admin" : "services"}/routes/a/${data.entryId}/access/requests`,
  tag: (subject) => `guest_request:${subject.id}`,
  render: (data) => ({
    title: `${data.name ?? data.email} 想使用「${data.app}」`,
    body: `${data.name ? `${data.email} · ` : ""}外部人員的申請，到「申請」核准或拒絕。`,
  }),
});

// 系統告警（管理員）

export const nasSyncError = defineTopic({
  key: "system.nas_sync_error",
  label: "NAS 同步錯誤",
  category: "system",
  data: z.union([
    z.object({
      errorCode: z.literal("nas_timeout"),
      status: z.literal("firing"),
      pending: z.array(z.uuid()).min(1),
      peak: z.number().int().positive(),
    }),
    z.object({ status: z.literal("resolved"), peak: z.number().int().positive() }),
    z.object({ username: label, errorCode: code }),
  ]),
  url: () => "/admin/nas",
  tag: (subject, data) =>
    "status" in data || data.errorCode === "nas_timeout"
      ? "nas_sync_timeout"
      : `system.nas_sync_error:${subject.id}`,
  channels: (data) =>
    "status" in data && data.status === "resolved" ? { push: "off", email: "off" } : {},
  render: (data) => {
    if ("status" in data)
      return data.status === "resolved"
        ? { title: "NAS 回應已恢復", body: `帳號已同步，期間最多有 ${data.peak} 個帳號受影響。` }
        : {
            title: "NAS 回應逾時",
            body: `${data.pending.length} 個帳號尚未完成同步，系統會自動重試。`,
          };
    if (data.errorCode === "nas_timeout")
      return { title: "NAS 回應逾時", body: "當時未能完成帳號同步，系統已安排重試。" };
    return {
      title: "NAS 同步錯誤",
      body: `NAS 帳號 ${data.username} 連續同步失敗（${data.errorCode}），系統會繼續重試。`,
    };
  },
});

export const nasDeletionError = defineTopic({
  key: "system.nas_deletion_error",
  label: "NAS 刪除失敗",
  category: "system",
  data: z.object({ username: label, errorCode: code }),
  url: () => "/admin/nas",
  render: (data) => ({
    title: "NAS 帳號刪除失敗",
    body: `已刪除成員的 NAS 帳號 ${data.username} 尚未刪除（${data.errorCode}），系統會繼續重試。`,
  }),
});

export const inventoryFailed = defineTopic({
  key: "system.inventory_failed",
  label: "同步失敗",
  category: "system",
  data: z.object({ provider: z.enum(["github", "cloudflare"]), errorCode: code }),
  url: () => "/admin/sync",
  render: (data) => ({
    title: `${data.provider === "github" ? "GitHub" : "Cloudflare"} 同步失敗`,
    body: `重試後仍無法完成同步（${data.errorCode}），目前顯示上次成功的資料。`,
  }),
});

export const gatewayAgentUnhealthy = defineTopic({
  key: "system.gateway_agent_unhealthy",
  label: "閘道異常",
  category: "system",
  data: z.object({ agentId: z.string().max(64), error: shortText }),
  // 管理總覽 lists gateway problems (the 應用路由 page is gone, 2026-12-04).
  url: () => "/admin",
  render: (data) => ({
    title: "應用閘道回報異常",
    body: `閘道 ${data.agentId} 連續回報錯誤：${data.error}`,
  }),
});

export const gatewayReleaseHeld = defineTopic({
  key: "system.gateway_release_held",
  label: "閘道版本暫停",
  category: "system",
  data: z.object({
    version: z.string().max(20),
    agents: z.array(z.string().max(64)).max(5),
    count: z.number().int().nonnegative(),
  }),
  // 管理總覽 lists gateway problems (the 應用路由 page is gone, 2026-12-04).
  url: () => "/admin",
  render: (data) => ({
    title: `${data.version} 尚未發佈`,
    body: `閘道版本過舊，讀不懂這版的存取資料：${data.agents.join("、")}${
      data.count > data.agents.length ? ` 等 ${data.count} 個` : ""
    }。先更新閘道映像，發佈會自動重試。`,
  }),
});

export const backgroundJobFailing = defineTopic({
  key: "system.background_job_failing",
  label: "背景工作失敗",
  category: "system",
  data: z.object({ job: z.enum(["retention"]) }),
  url: () => "/admin/system",
  render: () => ({
    title: "背景工作持續失敗",
    body: "資料保留清理已連續失敗數次，舊紀錄暫時不會被移除。",
  }),
});

export const deliveryFailing = defineTopic({
  key: "system.delivery_failing",
  label: "通知送出失敗",
  category: "system",
  data: z.object({ channel: z.enum(["EMAIL", "PUSH"]) }),
  url: () => "/admin/system",
  render: (data) => ({
    title: data.channel === "EMAIL" ? "通知信持續寄送失敗" : "推播持續送出失敗",
    body: "有通知重試超過一天仍未送出，已放棄。請檢查寄信或推播設定。",
  }),
});

// 信箱

/**
 * A message arrived in a mailbox the recipient can read. Only where it arrived, who sent it
 * and its subject; never the body. The link opens that message in the Portal mailbox.
 */
export const mailboxNewMessage = defineTopic({
  key: "mailbox.new_message",
  label: "新信件",
  category: "mailbox",
  data: z.object({
    /** The mailbox's address; null for quarantine, which shows `label` and the recipient. */
    address: z
      .string()
      .nullable()
      .transform((value) => value?.slice(0, 254) ?? null),
    label: shortText,
    recipient: z.string().transform((value) => value.slice(0, 254)),
    senderName: z.string().transform((value) => value.slice(0, 120)),
    sender: z.string().transform((value) => value.slice(0, 254)),
    subject: shortText,
  }),
  url: (subject) => `/mailbox/m/${subject.id}`,
  render: (data) => {
    const from =
      data.senderName && data.senderName !== data.sender
        ? `${data.senderName} <${data.sender}>`
        : data.sender;
    return {
      title: `新信件 · ${data.address ?? `${data.label}（${data.recipient}）`}`,
      body: `${from}\n${data.subject || "（無主旨）"}`,
    };
  },
});

// HsuLab Connect (sent by Connect through the bridge, P3; data is Connect's, validated here)

/** A machine name is a DNS label, so it can sit in a dashboard path as is. */
const machineName = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/);
const permissionText = { VIEW: "查看", FORWARD: "使用服務", SSH: "SSH" } as const;
const machineText = (name: string | undefined) => name ?? "機器";
const machinePage = (name: string | undefined) => (name ? `/connect/m/${name}` : "/connect/shared");

function durationText(seconds: number | null): string {
  if (seconds === null) return "永久";
  if (seconds % 86_400 === 0) return `${seconds / 86_400} 天`;
  if (seconds % 3600 === 0) return `${seconds / 3600} 小時`;
  return `${Math.max(1, Math.round(seconds / 60))} 分鐘`;
}

/**
 * Someone asks for access to a machine the recipient owns or signs for. The requester is the
 * notification's actor (`requesterUserId`), so the text shows their current Portal name.
 */
export const connectAccessRequest = defineTopic({
  key: "connect.access_request",
  label: "存取請求",
  category: "connect",
  data: z.object({
    requestId: z.uuid(),
    machineId: z.uuid(),
    machineName,
    requesterUserId: z.uuid(),
    permissions: z
      .array(z.enum(["VIEW", "FORWARD", "SSH"]))
      .min(1)
      .max(3),
    sshAccounts: z
      .array(z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/))
      .max(10)
      .default([]),
    /** Requested length; null is permanent. */
    durationSec: z
      .number()
      .int()
      .min(60)
      .max(366 * 86_400)
      .nullable(),
    reason: z
      .string()
      .max(280)
      .transform((value) => value.replace(/\p{C}/gu, " ").trim())
      .optional(),
    expiresAt: z.iso.datetime({ offset: true }),
  }),
  url: (_subject, data) => `/connect/requests/${data.requestId}`,
  tag: (_subject, data) => `connect.access_request:${data.requestId}`,
  render: (data, context) => ({
    title: `${context.actorName ?? "有人"}要求使用 ${data.machineName}`,
    body: [
      `${data.permissions.map((item) => permissionText[item]).join("、")}${
        data.sshAccounts.length ? `（${data.sshAccounts.join("、")}）` : ""
      } · ${durationText(data.durationSec)}`,
      data.reason ? `「${data.reason}」` : "",
      `${formatDate(data.expiresAt, context.timeZone)} 前未處理會自動過期。`,
    ]
      .filter(Boolean)
      .join("\n"),
  }),
  // 核准 needs a signature, so it opens the request page; 拒絕 completes at Connect (D4).
  remoteActions: {
    approve: { title: "核准", kind: "open" },
    deny: { title: "拒絕", kind: "forward", done: "已拒絕" },
  },
});

const decisionText = {
  APPROVED: "已核准",
  DENIED: "未獲核准",
  EXPIRED: "已過期",
  CANCELLED: "已取消",
} as const;
/** The requester hears how their request ended; the decider, when any, is the actor. */
export const connectAccessDecided = defineTopic({
  key: "connect.access_decided",
  label: "存取請求結果",
  category: "connect",
  data: z.object({
    requestId: z.uuid(),
    machineId: z.uuid(),
    machineName: machineName.optional(),
    status: z.enum(["APPROVED", "DENIED", "EXPIRED", "CANCELLED"]),
    deciderUserId: z.uuid().optional(),
    /** When the grant ends (APPROVED); null or absent is permanent. */
    until: z.iso.datetime({ offset: true }).nullable().optional(),
  }),
  url: (_subject, data) => `/connect/requests/${data.requestId}`,
  tag: (_subject, data) => `connect.access_request:${data.requestId}`,
  render: (data, context) => ({
    title: `${machineText(data.machineName)} 的存取請求${decisionText[data.status]}`,
    body:
      data.status === "APPROVED"
        ? `${context.actorName ? `${context.actorName} ` : ""}核准了你的請求，${
            data.until ? `到 ${formatDate(data.until, context.timeZone)}` : "沒有期限"
          }。`
        : data.status === "DENIED"
          ? `${context.actorName ? `${context.actorName} ` : ""}拒絕了你的請求。`
          : data.status === "EXPIRED"
            ? "沒有人在期限內處理，請求已過期。需要時可以重新提出。"
            : "這個請求已取消。",
  }),
});

export const connectAccessExpiring = defineTopic({
  key: "connect.access_expiring",
  label: "存取快到期",
  category: "connect",
  data: z.object({
    grantId: z.uuid(),
    machineId: z.uuid(),
    machineName: machineName.optional(),
    expiresAt: z.iso.datetime({ offset: true }),
  }),
  url: (_subject, data) => machinePage(data.machineName),
  render: (data, context) => ({
    title: `${machineText(data.machineName)} 的存取快到期`,
    body: `你對 ${machineText(data.machineName)} 的存取將於 ${formatDate(data.expiresAt, context.timeZone)} 到期，需要時請重新提出請求。`,
  }),
});

const grantEndText = { revoke: "已被撤銷", expire: "已到期", end: "已結束" } as const;
export const connectGrantEnded = defineTopic({
  key: "connect.grant_ended",
  label: "存取結束",
  category: "connect",
  data: z
    .object({
      grantId: z.uuid(),
      machineId: z.uuid(),
      machineName: machineName.optional(),
      /** Who ended it: `by` from a revoke, `reason` from Connect's expiry job; either may come. */
      by: z.enum(["revoke", "expire", "end"]).optional(),
      reason: z.enum(["revoked", "expired"]).optional(),
    })
    .transform(({ reason, ...rest }) => ({
      ...rest,
      by: rest.by ?? (reason === "revoked" ? "revoke" : reason === "expired" ? "expire" : "end"),
    })),
  url: () => "/connect/shared",
  render: (data) => ({
    title: `${machineText(data.machineName)} 的存取${grantEndText[data.by]}`,
    body: `你對 ${machineText(data.machineName)} 的存取${grantEndText[data.by]}，進行中的連線已中斷。`,
  }),
});

/**
 * A grant on the recipient's machine took effect (rev. 3: every accepted grant tells the
 * owner). The fingerprint is the one the native notice on the owner's other machines shows,
 * so a grant different from what was approved can be spotted and revoked.
 */
export const connectGrantAdded = defineTopic({
  key: "connect.grant_added",
  label: "新增存取授權",
  category: "connect",
  data: z
    .object({
      machineId: z.uuid(),
      machineName,
      granteeName: z.string().trim().min(1).max(120),
      permissions: z
        .array(z.enum(["VIEW", "FORWARD", "SSH"]))
        .min(1)
        .max(3),
      sshAccounts: z.array(z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/)).max(10),
      /** When the grant ends; null is permanent. */
      until: z.iso.datetime({ offset: true }).nullable(),
      /** Fingerprint words or hex groups, as the native notice prints them. */
      fingerprint: z
        .string()
        .max(120)
        .regex(/^[A-Za-z0-9]+(?:[ -][A-Za-z0-9]+){0,15}$/),
    })
    .strict(),
  url: (_subject, data) => `/connect/m/${data.machineName}/access`,
  // One push per grant: a second grant on the same machine must not replace the first.
  tag: (_subject, data) => `connect.grant_added:${data.machineId}:${data.fingerprint}`,
  render: (data, context) => ({
    title: `${data.machineName} 新增了存取授權`,
    body: [
      `${data.granteeName}：${data.permissions.map((item) => permissionText[item]).join("、")}${
        data.sshAccounts.length ? `（${data.sshAccounts.join("、")}）` : ""
      } · ${data.until ? `到 ${formatDate(data.until, context.timeZone)}` : "永久"}`,
      `指紋 ${data.fingerprint}，應與你其他機器跳出的系統通知相同。不是你核准的，請立即撤銷。`,
    ].join("\n"),
  }),
});

const chainMethodText = {
  passkey: "以你的 Passkey 為根",
  first_use: "以第一次使用的 CLI 金鑰為根（沒有 Passkey 時首次使用即信任）",
} as const;
/**
 * Someone created a signing chain on the recipient's account (2026-11-30: rooted in a passkey
 * when the person has one, otherwise the first CLI key is trusted on first use). A security
 * notice: only that person receives it.
 */
export const connectChainCreated = defineTopic({
  key: "connect.chain_created",
  label: "開啟簽署",
  category: "connect",
  data: z
    .object({
      chainRootKeyId: z.string().regex(/^sha256:[0-9a-f]{64}$/),
      deviceLabel: z
        .string()
        .min(1)
        .max(80)
        .refine((value) => !/[\p{C}\p{Zl}\p{Zp}]/u.test(value), "control characters"),
      method: z.enum(["passkey", "first_use"]),
    })
    .strict(),
  url: () => "/security/passkeys",
  render: (data) => ({
    title: "你的帳號開啟了簽署",
    body: `「${data.deviceLabel}」${chainMethodText[data.method]}，開啟了 HsuLab Connect 的簽署（金鑰 ${data.chainRootKeyId
      .slice(7, 23)
      .match(/.{4}/g)!
      .join(" ")}）。不是你開啟的，請立即重設簽署並變更登入方式。`,
  }),
});

/**
 * The recipient's signing chain was reset (replaced) or emptied (its last key removed). Connect
 * sends it; the schema is kept here only, so a changed shape is a one-place edit. A security
 * notice to that person only. It also clears User.connectChainCreatedAt (P3 intake).
 */
export const connectChainResetData = z
  .object({
    chainRootKeyId: z
      .string()
      .regex(/^sha256:[0-9a-f]{64}$/)
      .nullable(),
    reason: z.enum(["reset", "emptied"]),
  })
  .strict();
const chainResetText = {
  reset: "你的 HsuLab Connect 簽署已重設，先前的裝置不能再核准存取。",
  emptied: "你能簽署的裝置已全部移除，目前沒有可以核准存取的裝置。",
} as const;
export const connectChainReset = defineTopic({
  key: "connect.chain_reset",
  label: "重設簽署",
  category: "connect",
  data: connectChainResetData,
  url: () => "/security/passkeys",
  render: (data) => ({
    title: "你的簽署已重設",
    body: `${chainResetText[data.reason]}不是你做的，請立即檢查帳號安全：登入裝置、Passkey 與登入方式。`,
  }),
});

export const connectMachineOffline = defineTopic({
  key: "connect.machine_offline",
  label: "機器離線",
  category: "connect",
  data: z.object({
    machineId: z.uuid(),
    machineName,
    since: z.iso.datetime({ offset: true }),
  }),
  url: (_subject, data) => machinePage(data.machineName),
  render: (data, context) => ({
    title: `${data.machineName} 已離線`,
    body: `${data.machineName} 從 ${formatDate(data.since, context.timeZone)} 起沒有連線。`,
  }),
});

/**
 * Change of authority (handover, PROTOCOL.md 12.1b). Connect sends these only while
 * CONNECT_AUTHORITY_NOTIFY is on; Portal must accept them first. Each carries the machine and
 * the change, so the link goes to the page that acts on it.
 */
const authorityStatus = z.enum(["ACCEPTED", "DECLINED"]);

export const connectAuthorityOffered = defineTopic({
  key: "connect.authority_offered",
  label: "機器轉交",
  category: "connect",
  data: z.object({
    changeId: z.uuid(),
    machineId: z.uuid(),
    machineName,
    proposerUserId: z.uuid(),
    previousOwner: z.enum(["keep", "remove"]),
  }),
  // The offer waits in the requests inbox, under 待我核准.
  url: () => "/connect/requests",
  tag: (_subject, data) => `connect.authority:${data.changeId}`,
  render: (data) => ({
    title: `${data.machineName} 要轉交給你`,
    body: "請到 Connect 檢視，接受或拒絕。",
  }),
});

export const connectAuthorityDecided = defineTopic({
  key: "connect.authority_decided",
  label: "轉交結果",
  category: "connect",
  data: z.object({
    changeId: z.uuid(),
    machineId: z.uuid(),
    machineName,
    status: authorityStatus,
    targetUserId: z.uuid(),
  }),
  url: (_subject, data) => machinePage(data.machineName),
  tag: (_subject, data) => `connect.authority:${data.changeId}`,
  render: (data) =>
    data.status === "ACCEPTED"
      ? { title: `${data.machineName} 的轉交已被接受`, body: "請由目前的簽署者完成簽署。" }
      : {
          title: `${data.machineName} 的轉交已被拒絕`,
          body: "機器的擁有者沒有變更。",
        },
});

export const connectMachineBecameLab = defineTopic({
  key: "connect.machine_became_lab",
  label: "實驗室機器",
  category: "connect",
  data: z.object({
    machineId: z.uuid(),
    machineName,
  }),
  // Administrators manage a lab machine from the console.
  url: (_subject, data) => `/admin/connect/m/${data.machineName}`,
  tag: (_subject, data) => `connect.machine_became_lab:${data.machineId}`,
  render: (data) => ({
    title: `${data.machineName} 已成為實驗室機器`,
    body: "現在由管理員共同管理。",
  }),
});

// Signing with a session key and approval on another device (PROTOCOL §12.3). Both reach the
// bell and the person's devices whatever the switches say, and never email.

const signingDevice = z
  .string()
  .min(1)
  .max(80)
  .refine((value) => !/[\p{C}\p{Zl}\p{Zp}]/u.test(value), "control characters");
const documentKind = z.enum(["machine-policy", "account-removal", "other"]);
const documentText = (kind: z.infer<typeof documentKind>, machine: string | undefined) =>
  ({
    "machine-policy": `${machineText(machine)} 的存取設定`,
    "account-removal": "移除帳號",
    other: "一項變更",
  })[kind];

/** Every document a session key signed (decision 1: every signature notifies). */
export const connectSessionSigned = defineTopic({
  key: "connect.session_signed",
  label: "瀏覽器簽署",
  category: "security",
  fixedChannels: ["inbox", "push"],
  data: z
    .object({
      deviceLabel: signingDevice,
      documentKind,
      machineName: machineName.optional(),
      highRisk: z.boolean(),
    })
    .strict(),
  // Browsers and computers that sign are listed under 登入裝置.
  url: () => "/security/sessions",
  render: (data) => ({
    title: `${data.deviceLabel} 剛簽署了變更`,
    body: `${documentText(data.documentKind, data.machineName)}${
      data.highRisk ? "（高風險）" : ""
    }。不是你，請撤銷這個裝置。`,
  }),
});

/**
 * Another of the person's devices asks them to approve a signature. The page signs on this
 * device; nothing is approved from the notification itself. The requesting session's own
 * devices are skipped (`excludeSid`, the Portal session that asked).
 */
export const connectSigningRequest = defineTopic({
  key: "connect.signing_request",
  label: "簽署請求",
  category: "security",
  fixedChannels: ["inbox", "push"],
  data: z
    .object({
      requestId: z.uuid(),
      deviceLabel: signingDevice,
      documentKind,
      machineName: machineName.optional(),
      excludeSid: z.uuid().optional(),
    })
    .strict(),
  url: (_subject, data) => `/connect/approve/${data.requestId}`,
  tag: (_subject, data) => `connect.signing_request:${data.requestId}`,
  skipSession: (data) => data.excludeSid,
  render: (data) => ({
    title: `核准「${data.deviceLabel}」的簽署？`,
    body: `${documentText(data.documentKind, data.machineName)} · 5 分鐘內有效`,
  }),
  remoteActions: { view: { title: "查看", kind: "open" } },
});

/** CLI user codes as the device flow shows them (base-20, ****-****). */
export const cliUserCode = z
  .string()
  .regex(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);

/**
 * `hsulab auth login --device --login-hint …` (PROTOCOL §12.3.6, Q-S3): asks the named account's
 * signed-in devices to approve. The page asks for the number the terminal shows, so the push
 * never carries it. The user code is in the data only to build the link to /device.
 */
export const cliLoginRequest = defineTopic({
  key: "cli.login_request",
  label: "CLI 登入請求",
  category: "security",
  fixedChannels: ["inbox", "push"],
  data: z
    .object({
      userCode: cliUserCode,
      deviceName: z.string().min(1).max(64).nullable(),
    })
    .strict(),
  url: (_subject, data) => `/device?user_code=${encodeURIComponent(data.userCode)}&match=1`,
  tag: (_subject, data) => `cli.login_request:${data.userCode}`,
  render: (data) => ({
    title: data.deviceName
      ? `要讓 hsulab 在「${data.deviceName}」登入？`
      : "要讓 hsulab 在新裝置登入？",
    body: "核准時選擇終端機顯示的數字。不是你，請忽略。",
  }),
});

type ConnectData = Record<string, unknown>;
/** The topics Connect may send through the bridge: subject and actor of each. */
export const connectTopics = new Map<
  string,
  {
    topic: Topic<unknown>;
    subject: (data: ConnectData) => { type: string; id: string };
    actor?: (data: ConnectData) => string | undefined;
    /** What the event says about the person's signing chain (User.connectChainCreatedAt). */
    chain?: "created" | "reset";
  }
>([
  [
    connectAccessRequest.key,
    {
      topic: connectAccessRequest,
      subject: (data) => ({ type: "connect_request", id: String(data.requestId) }),
      actor: (data) => String(data.requesterUserId),
    },
  ],
  [
    connectAccessDecided.key,
    {
      topic: connectAccessDecided,
      subject: (data) => ({ type: "connect_request", id: String(data.requestId) }),
      actor: (data) => (typeof data.deciderUserId === "string" ? data.deciderUserId : undefined),
    },
  ],
  [
    connectAccessExpiring.key,
    {
      topic: connectAccessExpiring,
      subject: (data) => ({ type: "connect_grant", id: String(data.grantId) }),
    },
  ],
  [
    connectGrantEnded.key,
    {
      topic: connectGrantEnded,
      subject: (data) => ({ type: "connect_grant", id: String(data.grantId) }),
    },
  ],
  [
    connectGrantAdded.key,
    {
      topic: connectGrantAdded,
      subject: (data) => ({ type: "connect_machine", id: String(data.machineId) }),
    },
  ],
  [
    connectChainCreated.key,
    {
      topic: connectChainCreated,
      subject: (data) => ({ type: "connect_chain", id: String(data.chainRootKeyId) }),
      chain: "created",
    },
  ],
  [
    connectChainReset.key,
    {
      topic: connectChainReset,
      subject: (data) => ({
        type: "connect_chain",
        id: typeof data.chainRootKeyId === "string" ? data.chainRootKeyId : "none",
      }),
      chain: "reset",
    },
  ],
  [
    connectMachineOffline.key,
    {
      topic: connectMachineOffline,
      subject: (data) => ({ type: "connect_machine", id: String(data.machineId) }),
    },
  ],
  [
    connectAuthorityOffered.key,
    {
      topic: connectAuthorityOffered,
      subject: (data) => ({ type: "connect_machine", id: String(data.machineId) }),
    },
  ],
  [
    connectAuthorityDecided.key,
    {
      topic: connectAuthorityDecided,
      subject: (data) => ({ type: "connect_machine", id: String(data.machineId) }),
    },
  ],
  [
    connectMachineBecameLab.key,
    {
      topic: connectMachineBecameLab,
      subject: (data) => ({ type: "connect_machine", id: String(data.machineId) }),
    },
  ],
  [
    connectSessionSigned.key,
    {
      topic: connectSessionSigned,
      subject: (data) => ({ type: "connect_session_key", id: String(data.deviceLabel) }),
    },
  ],
  [
    connectSigningRequest.key,
    {
      topic: connectSigningRequest,
      subject: (data) => ({ type: "connect_signing_request", id: String(data.requestId) }),
    },
  ],
]);

const all: readonly Topic<unknown>[] = [
  accountActivated,
  accountRolesChanged,
  nasEnabled,
  nasDisabled,
  newSignIn,
  passkeyAdded,
  passkeyRemoved,
  mfaChanged,
  linkedAccountChanged,
  accessTokenExpiring,
  apiTokenExpiring,
  apiRateLimited,
  signInBlockedRepeat,
  trustedNetworkBusy,
  userCreated,
  automationCreated,
  automationSignedIn,
  automationSigned,
  automationRevoked,
  userActivated,
  appOwnerTransferred,
  guestAccessRequested,
  mailboxNewMessage,
  connectAccessRequest,
  connectAccessDecided,
  connectAccessExpiring,
  connectGrantEnded,
  connectGrantAdded,
  connectChainCreated,
  connectChainReset,
  connectMachineOffline,
  connectAuthorityOffered,
  connectAuthorityDecided,
  connectMachineBecameLab,
  connectSessionSigned,
  connectSigningRequest,
  cliLoginRequest,
  nasSyncError,
  nasDeletionError,
  inventoryFailed,
  gatewayAgentUnhealthy,
  gatewayReleaseHeld,
  backgroundJobFailing,
  deliveryFailing,
  systemAlert,
  announcementPosted,
];

export type Catalog = ReadonlyMap<string, Topic<unknown>>;
export const catalog: Catalog = new Map(all.map((topic) => [topic.key, topic]));

export { itTopic } from "./topics.ts";

export type StoredNotification = {
  topic: string;
  subjectType: string;
  subjectId: string;
  data: unknown;
};

/** Renders a stored row; null for an unknown topic or data that no longer validates. */
export function renderStored(
  row: StoredNotification,
  context: RenderContext,
  topics: Catalog = catalog,
):
  | (Rendered & {
      topic: Topic<unknown>;
      tag: string;
      skipSession?: string | undefined;
      emailBody: string;
      override: ChannelOverride | undefined;
    })
  | null {
  const topic = topics.get(row.topic);
  if (!topic) return null;
  const parsed = topic.data.safeParse(row.data);
  if (!parsed.success) return null;
  const subject = { type: row.subjectType, id: row.subjectId };
  const rendered = topic.render(parsed.data, context);
  return {
    ...rendered,
    emailBody: topic.emailBody?.(parsed.data, context) ?? rendered.body,
    override: topic.channels?.(parsed.data),
    topic,
    tag: topic.tag?.(subject, parsed.data) ?? `${row.topic}:${row.subjectId}`,
    skipSession: topic.skipSession?.(parsed.data),
  };
}
