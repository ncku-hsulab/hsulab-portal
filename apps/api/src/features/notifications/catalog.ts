import { z } from "zod";
import {
  categories,
  defineTopic,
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
  category: "account",
  data: z.object({ by: z.enum(["self", "admin"]) }),
  url: () => "/apps",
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
  category: "account",
  data: z.object({ username: label }),
  url: () => "/account/nas",
  render: (data) => ({
    title: "NAS 帳號已停用",
    body: `NAS 帳號 ${data.username} 已停用，無法再登入或連線 SMB。`,
  }),
});

// 安全（email 不能關）

export const newSignIn = defineTopic({
  key: "security.new_sign_in",
  category: "security",
  data: z.object({
    device: label,
    method: z.enum(["EMAIL", "PASSKEY", "GITHUB", "DISCORD"]),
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

// 成員與應用

const person = z.object({ username: label, displayName: label });
export const userCreated = defineTopic({
  key: "membership.user_created",
  category: "membership",
  adminOnly: true,
  data: person,
  url: (subject) => `/admin/users/u/${subject.id}`,
  render: (data, context) => ({
    title: "新帳號等待啟用",
    body: `${by(context)}建立了 ${data.displayName}（@${data.username}），對方完成信箱驗證後才會啟用。`,
  }),
});

export const userActivated = defineTopic({
  key: "membership.user_activated",
  category: "membership",
  adminOnly: true,
  data: person,
  url: (subject) => `/admin/users/u/${subject.id}`,
  render: (data) => ({
    title: "新成員已啟用帳號",
    body: `${data.displayName}（@${data.username}）完成了信箱驗證，帳號已啟用。`,
  }),
});

export const appOwnerTransferred = defineTopic({
  key: "membership.app_owner_transferred",
  category: "membership",
  data: z.object({ name: label }),
  url: (subject) => `/admin/apps/a/${subject.id}`,
  render: (data, context) => ({
    title: "你成為應用負責人",
    body: `${by(context)}把「${data.name}」交給你管理，你可以在應用目錄調整它的設定與存取。`,
  }),
});

// 系統告警（管理員）

export const nasSyncError = defineTopic({
  key: "system.nas_sync_error",
  category: "system",
  data: z.object({ username: label, errorCode: code }),
  url: () => "/admin/nas",
  render: (data) => ({
    title: "NAS 同步錯誤",
    body: `NAS 帳號 ${data.username} 連續同步失敗（${data.errorCode}），系統會繼續重試。`,
  }),
});

export const inventoryFailed = defineTopic({
  key: "system.inventory_failed",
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
  category: "system",
  data: z.object({ agentId: z.string().max(64), error: shortText }),
  url: () => "/admin/routes",
  render: (data) => ({
    title: "應用閘道回報異常",
    body: `閘道 ${data.agentId} 連續回報錯誤：${data.error}`,
  }),
});

export const backgroundJobFailing = defineTopic({
  key: "system.background_job_failing",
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
  userCreated,
  userActivated,
  appOwnerTransferred,
  mailboxNewMessage,
  nasSyncError,
  inventoryFailed,
  gatewayAgentUnhealthy,
  backgroundJobFailing,
  deliveryFailing,
];

export type Catalog = ReadonlyMap<string, Topic<unknown>>;
export const catalog: Catalog = new Map(all.map((topic) => [topic.key, topic]));

/** Whether only administrators receive a topic. */
export const adminOnlyTopic = (topic: Topic<unknown>) =>
  Boolean(topic.adminOnly || categories[topic.category].adminOnly);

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
): (Rendered & { topic: Topic<unknown>; tag: string }) | null {
  const topic = topics.get(row.topic);
  if (!topic) return null;
  const parsed = topic.data.safeParse(row.data);
  if (!parsed.success) return null;
  const subject = { type: row.subjectType, id: row.subjectId };
  return {
    ...topic.render(parsed.data, context),
    topic,
    tag: topic.tag?.(subject, parsed.data) ?? `${row.topic}:${row.subjectId}`,
  };
}
