import { jsonBody, request } from "@/api/client";
import { parseAs, safeHref, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type InboxItem = components["schemas"]["Notification"];
export type Inbox = components["schemas"]["NotificationInbox"];
export type NotificationSettings = components["schemas"]["NotificationSettings"];
export type CategoryRow = NotificationSettings["categories"][number];
export type PushDevice = components["schemas"]["PushDevice"];
export type QuietHours = components["schemas"]["QuietHours"];
export type Category = InboxItem["category"];
export type Channel = keyof CategoryRow["channels"];
export type NotificationLog = components["schemas"]["NotificationLog"];
export type LogEntry = NotificationLog["items"][number];
export type LogChannel = LogEntry["channels"][number];
/** 收件匣 or 封存. */
export type InboxScope = "inbox" | "archived";

export const categoryValues = [
  "account",
  "security",
  "membership",
  "mailbox",
  "connect",
  "announcements",
  "alerts",
  "system",
] as const;
export const channelValues = ["inbox", "email", "push"] as const;

const safeItem = (item: InboxItem): InboxItem => ({ ...item, url: safeHref(item.url) });

export async function getInbox(
  options: {
    category?: Category | undefined;
    before?: string | undefined;
    unreadOnly?: boolean;
    scope?: InboxScope;
  },
  signal?: AbortSignal,
): Promise<Inbox> {
  const query = new URLSearchParams();
  if (options.category) query.set("category", options.category);
  if (options.scope === "archived") query.set("scope", "archived");
  if (options.unreadOnly) query.set("unread", "true");
  if (options.before) query.set("before", options.before);
  const result = parseAs(schemas.NotificationInbox)(
    await request(`/notifications${query.size ? `?${query}` : ""}`, { signal }),
  );
  return { ...result, items: result.items.map(safeItem) };
}

export async function getUnreadCount(signal?: AbortSignal): Promise<number> {
  return parseAs(schemas.NotificationUnread)(
    await request("/notifications/unread-count", { signal }),
  ).unread;
}

export async function markRead(ids: string[]): Promise<void> {
  await request("/notifications/read", { ...jsonBody("POST", { ids }), invalidate: false });
}

export async function markAllRead(category?: Category): Promise<void> {
  await request("/notifications/read-all", {
    ...jsonBody("POST", category ? { category } : {}),
    invalidate: false,
  });
}

/** Archives the signed-in person's own notifications (封存); returns how many moved. */
export async function archiveNotifications(ids: string[]): Promise<number> {
  return parseChanged(
    await request("/notifications/archive", { ...jsonBody("POST", { ids }), invalidate: false }),
  );
}

/** Moves archived notifications back to the inbox. */
export async function unarchiveNotifications(ids: string[]): Promise<number> {
  return parseChanged(
    await request("/notifications/unarchive", { ...jsonBody("POST", { ids }), invalidate: false }),
  );
}

/** How many read notifications 封存已讀 would archive (in a category, or all). */
export async function getReadCount(category?: Category, signal?: AbortSignal): Promise<number> {
  const query = category ? `?category=${encodeURIComponent(category)}` : "";
  return parseAs(schemas.NotificationReadCount)(
    await request(`/notifications/read-count${query}`, { signal }),
  ).read;
}

export async function archiveRead(category?: Category): Promise<number> {
  return parseChanged(
    await request("/notifications/archive-read", {
      ...jsonBody("POST", category ? { category } : {}),
      invalidate: false,
    }),
  );
}

const parseChanged = (value: unknown) => parseAs(schemas.NotificationsArchived)(value).changed;

export type LogQuery = {
  /** An account id: only their notifications (administrators). */
  recipient?: string | undefined;
  topic?: string | undefined;
  channel?: Channel | undefined;
  before?: string | undefined;
};

/** 通知紀錄: the viewer's own (`mine`), or everyone's for administrators. */
export async function getNotificationLog(
  scope: "mine" | "all",
  options: LogQuery,
  signal?: AbortSignal,
): Promise<NotificationLog> {
  const query = new URLSearchParams();
  if (options.recipient && scope === "all") query.set("recipient", options.recipient);
  if (options.topic) query.set("topic", options.topic);
  if (options.channel) query.set("channel", options.channel);
  if (options.before) query.set("before", options.before);
  const path = scope === "all" ? "/admin/notification-log" : "/me/notification-log";
  return parseAs(schemas.NotificationLog)(
    await request(`${path}${query.size ? `?${query}` : ""}`, { signal }),
  );
}

const parseSettings = parseAs(schemas.NotificationSettings);

/** The settings read's cache key; the settings page and the device setup share it. */
export const notificationSettingsKey = ["notifications", "settings"] as const;

export async function getNotificationSettings(signal?: AbortSignal) {
  return parseSettings(await request("/me/notification-preferences", { signal }));
}

export async function saveNotificationSettings(input: {
  preferences?: { category: Category; channel: Channel; enabled: boolean }[];
  quietHours?: QuietHours | null;
  it?: boolean;
}): Promise<NotificationSettings> {
  return parseSettings(
    await request("/me/notification-preferences", { ...jsonBody("PUT", input), invalidate: false }),
  );
}

export async function subscribeDevice(input: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  label: string;
}): Promise<string> {
  return parseAs(schemas.PushSubscribed)(
    await request("/me/push-subscriptions", jsonBody("POST", input)),
  ).id;
}

export async function renameDevice(id: string, label: string): Promise<void> {
  await request(`/me/push-subscriptions/${encodeURIComponent(id)}`, jsonBody("PATCH", { label }));
}

export async function removeDevice(id: string): Promise<void> {
  await request(`/me/push-subscriptions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function testDevice(id: string): Promise<void> {
  await request(`/me/push-subscriptions/${encodeURIComponent(id)}/test`, {
    method: "POST",
    invalidate: false,
  });
}
