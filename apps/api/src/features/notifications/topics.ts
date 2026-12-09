import type { z } from "zod";

/**
 * The notification topic registry's types (NOTIFICATIONS-DESIGN.md §2). Each topic is
 * defined once in code (catalog.ts); `notify()` writes it, and the delivery job, the inbox
 * and the push action endpoint read it back by key.
 */

export const channels = ["inbox", "email", "push"] as const;
export type Channel = (typeof channels)[number];

/** Preference groups, in the settings matrix's order. */
export const categoryKeys = [
  "account",
  "security",
  "membership",
  "mailbox",
  "connect",
  "announcements",
  "alerts",
  "system",
] as const;
export type Category = (typeof categoryKeys)[number];

export type CategoryInfo = {
  label: string;
  hint: string;
  defaults: Record<Channel, boolean>;
  /** Channels nobody can turn off in this category. */
  required?: readonly Channel[];
  /** Channels this category never uses, whatever is saved (e.g. no email copies of mail). */
  unavailable?: readonly Channel[];
  /**
   * IT notifications: they exist only for administrators who turned on 「IT／基礎設施人員」
   * (User.itNotifications), and only they see the category's switches.
   */
  it?: boolean;
};

// Email is opt-in everywhere: the inbox and push carry notifications, and the only mail a person gets
// without asking is a sign-in or verification code (sent by auth, not by this module). 2026-12-03
// decision, confirmed 2026-12-09: email defaults off for every category except calendar, and Portal
// has no calendar category (bookings are the website's). test/notifications.test.ts enforces it.
export const categories: Record<Category, CategoryInfo> = {
  account: {
    label: "帳號與權限",
    hint: "帳號開通、角色變更、NAS 開通或停用",
    defaults: { inbox: true, email: false, push: true },
  },
  security: {
    label: "安全",
    hint: "新裝置登入、Passkey 與驗證方式變更、簽署與核准請求、存取權杖快到期",
    defaults: { inbox: true, email: false, push: true },
  },
  membership: {
    label: "成員與應用",
    hint: "應用負責人轉移、外部人員請求使用應用；IT 人員另有新帳號與自動化帳號",
    defaults: { inbox: true, email: false, push: true },
  },
  mailbox: {
    label: "信箱",
    hint: "你可讀取的信箱收到新信（寄件人與主旨，不含內文）",
    // The mailbox already lists new mail, so the bell stays quiet unless asked; mail content
    // is never copied into another email.
    defaults: { inbox: false, email: false, push: true },
    unavailable: ["email"],
  },
  connect: {
    label: "HsuLab Connect",
    hint: "機器的存取請求、核准結果、授權快到期或結束",
    defaults: { inbox: true, email: false, push: true },
  },
  announcements: {
    label: "公告",
    hint: "成員與管理員發佈的更新、新功能、維護時間與請求",
    // The list and the bell always carry it; email only for those who ask (or an administrator's
    // 一定寄出, applied per announcement by the topic's `channels`).
    defaults: { inbox: true, email: false, push: true },
    required: ["inbox"],
  },
  alerts: {
    label: "系統告警",
    hint: "監控發現的嚴重問題：備份過時、網站無法連線、憑證快到期、部署失敗、磁碟快滿",
    defaults: { inbox: true, email: false, push: true },
    it: true,
  },
  system: {
    label: "背景工作",
    hint: "同步失敗、NAS 錯誤、閘道異常、背景工作持續失敗、登入一再被擋、API 被大量呼叫",
    defaults: { inbox: true, email: false, push: false },
    it: true,
  },
};
export const isCategory = (value: string): value is Category =>
  Object.prototype.hasOwnProperty.call(categories, value);

/** Categories a person may receive: IT categories only with 「IT／基礎設施人員」 on (`it`). */
export const visibleCategories = (it: boolean): Category[] =>
  categoryKeys.filter((key) => it || !categories[key].it);

export type Subject = { type: string; id: string };

export type RenderContext = {
  /** The actor's current display name, or null (no actor, or removed). */
  actorName: string | null;
  /** The recipient's time zone for dates in the text. */
  timeZone: string;
};

export type Rendered = { title: string; body: string };

export type ActionContext = { recipientId: string; subject: Subject };

export type TopicAction = {
  /** The button label. */
  title: string;
  /** The follow-up notification's title after it worked, e.g. "已核准". */
  done: string;
  /** Re-checks on the server that the recipient may still do it now. */
  authorize: (context: ActionContext) => Promise<boolean>;
  /** Performs it, checking again atomically; throws when it cannot be done. */
  run: (context: ActionContext) => Promise<void>;
};

export type TopicDefinition<Data> = {
  key: string;
  /** A short name of what it is about (通知紀錄's 主題 filter and column), 2–10 characters. */
  label: string;
  /** Preferences are per category, so the settings matrix always tells the truth. */
  category: Category;
  /** An IT notification in a category members see (see CategoryInfo.it). */
  it?: boolean;
  /**
   * Fixed channels for this topic, whatever the category's switches say: a person's own
   * signing and approval prompts always reach the bell and their devices, and never email.
   */
  fixedChannels?: readonly Channel[];
  /** A Portal session whose push subscriptions this notification skips (the requester's). */
  skipSession?(data: Data): string | undefined;
  /** Validates the data before it is stored, and again before it is rendered. */
  data: z.ZodType<Data>;
  /** Dashboard-relative deep link, e.g. /security/sessions. */
  // Method signatures, so any topic fits a Topic<unknown> catalog entry.
  url(subject: Subject, data: Data): string;
  render(data: Data, context: RenderContext): Rendered;
  /** A longer text for email than the inbox and push get (defaults to the rendered body). */
  emailBody?(data: Data, context: RenderContext): string;
  /** Per-notification channel choices over the category's switches (see ChannelOverride). */
  channels?(data: Data): ChannelOverride;
  /** One visible push per tag; newer news replaces older. Defaults to the subject. */
  tag?(subject: Subject, data: Data): string;
  /** Buttons a push may show; each completes the action directly with a one-time token. */
  actions?: Record<string, TopicAction>;
  /**
   * Buttons Portal does not perform. `open` opens the notification's page; `forward` posts a
   * one-time token issued by the sending service straight to that service (NotificationForward),
   * shown only while such a token is stored for the notification.
   */
  remoteActions?: Record<string, RemoteAction>;
};

/**
 * A notification's own channel choice, over the recipient's switches: "off" leaves a channel
 * out (the poster did not ask for it); "force" sends it whatever the switch says (an
 * administrator's 一定寄出). Anything else follows the category as usual.
 */
export type ChannelOverride = { email?: "off" | "force" | undefined; push?: "off" | undefined };

export type RemoteAction = { title: string; kind: "open" | "forward"; done?: string };

export type Topic<Data = unknown> = TopicDefinition<Data>;

/**
 * Whether a topic is an IT notification: it exists only for administrators with
 * 「IT／基礎設施人員」 on (User.itNotifications), never for anyone else.
 */
export const itTopic = (topic: Pick<Topic<unknown>, "it" | "category">) =>
  Boolean(topic.it || categories[topic.category].it);

export function defineTopic<Data>(definition: TopicDefinition<Data>): Topic<Data> {
  if (!/^[a-z]+(\.[a-z_]+)+$/.test(definition.key)) throw new Error("Invalid topic key");
  return definition;
}

/**
 * Whether a channel is on for a topic: its fixed channels, else the notification's own choice
 * (`override`), else as for its category.
 */
export function topicChannelEnabled(
  topic: Pick<Topic<unknown>, "category" | "fixedChannels">,
  channel: Channel,
  saved: Partial<Record<Channel, boolean>> | undefined,
  override?: ChannelOverride,
): boolean {
  if (topic.fixedChannels) return topic.fixedChannels.includes(channel);
  const choice = channel === "inbox" ? undefined : override?.[channel];
  if (choice === "off") return false;
  if (choice === "force" && !categories[topic.category].unavailable?.includes(channel)) return true;
  return channelEnabled(topic.category, channel, saved);
}

/** Whether a channel is on for a category: required, the saved switch, or the default. */
export function channelEnabled(
  category: Category,
  channel: Channel,
  saved: Partial<Record<Channel, boolean>> | undefined,
): boolean {
  const info = categories[category];
  if (info.unavailable?.includes(channel)) return false;
  if (info.required?.includes(channel)) return true;
  return saved?.[channel] ?? info.defaults[channel];
}
