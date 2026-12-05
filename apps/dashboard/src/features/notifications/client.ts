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
  options: { category?: Category | undefined; before?: string | undefined; unreadOnly?: boolean },
  signal?: AbortSignal,
): Promise<Inbox> {
  const query = new URLSearchParams();
  if (options.category) query.set("category", options.category);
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

/** Deletes the signed-in person's own notifications; returns how many were removed. */
export async function deleteNotifications(ids: string[]): Promise<number> {
  return parseDeleted(
    await request("/notifications/delete", { ...jsonBody("POST", { ids }), invalidate: false }),
  );
}

/** How many read notifications 清除已讀 would delete (in a category, or all). */
export async function getReadCount(category?: Category, signal?: AbortSignal): Promise<number> {
  const query = category ? `?category=${encodeURIComponent(category)}` : "";
  return parseAs(schemas.NotificationReadCount)(
    await request(`/notifications/read-count${query}`, { signal }),
  ).read;
}

export async function clearRead(category?: Category): Promise<number> {
  return parseDeleted(
    await request("/notifications/clear-read", {
      ...jsonBody("POST", category ? { category } : {}),
      invalidate: false,
    }),
  );
}

const parseDeleted = (value: unknown) => parseAs(schemas.NotificationsDeleted)(value).deleted;
const parseSettings = parseAs(schemas.NotificationSettings);

/** The settings read's cache key; the settings page and the device setup share it. */
export const notificationSettingsKey = ["notifications", "settings"] as const;

export async function getNotificationSettings(signal?: AbortSignal) {
  return parseSettings(await request("/me/notification-preferences", { signal }));
}

export async function saveNotificationSettings(input: {
  preferences?: { category: Category; channel: Channel; enabled: boolean }[];
  quietHours?: QuietHours | null;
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
