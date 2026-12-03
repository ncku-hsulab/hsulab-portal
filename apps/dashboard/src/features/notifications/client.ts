import { jsonBody, request } from "@/api/client";
import { choice, flag, integer, items, record, text } from "@/api/contract";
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
  "alerts",
  "system",
] as const;
export const channelValues = ["inbox", "email", "push"] as const;
const nullableText = (value: unknown) => (value === null ? null : text(value));

function parseItem(value: unknown): InboxItem {
  const item = record(value);
  return {
    id: text(item.id),
    topic: text(item.topic),
    category: choice(item.category, categoryValues),
    title: text(item.title),
    body: text(item.body),
    url: text(item.url),
    createdAt: text(item.createdAt),
    readAt: nullableText(item.readAt),
  };
}

export async function getInbox(
  options: { category?: Category | undefined; before?: string | undefined; unreadOnly?: boolean },
  signal?: AbortSignal,
): Promise<Inbox> {
  const query = new URLSearchParams();
  if (options.category) query.set("category", options.category);
  if (options.unreadOnly) query.set("unread", "true");
  if (options.before) query.set("before", options.before);
  const result = record(
    await request(`/notifications${query.size ? `?${query}` : ""}`, { signal }),
  );
  return {
    items: items(result.items, parseItem),
    nextCursor: nullableText(result.nextCursor),
    unread: integer(result.unread),
  };
}

export async function getUnreadCount(signal?: AbortSignal): Promise<number> {
  return integer(record(await request("/notifications/unread-count", { signal })).unread);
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
  return integer(
    record(
      await request("/notifications/delete", { ...jsonBody("POST", { ids }), invalidate: false }),
    ).deleted,
  );
}

/** How many read notifications 清除已讀 would delete (in a category, or all). */
export async function getReadCount(category?: Category, signal?: AbortSignal): Promise<number> {
  const query = category ? `?category=${encodeURIComponent(category)}` : "";
  return integer(record(await request(`/notifications/read-count${query}`, { signal })).read);
}

export async function clearRead(category?: Category): Promise<number> {
  return integer(
    record(
      await request("/notifications/clear-read", {
        ...jsonBody("POST", category ? { category } : {}),
        invalidate: false,
      }),
    ).deleted,
  );
}

function parseQuiet(value: unknown): QuietHours | null {
  if (value === null) return null;
  const quiet = record(value);
  return { start: integer(quiet.start), end: integer(quiet.end), timeZone: text(quiet.timeZone) };
}

function parseSettings(value: unknown): NotificationSettings {
  const result = record(value);
  const email = record(result.email);
  return {
    categories: items(result.categories, (entry) => {
      const row = record(entry);
      const flags = record(row.channels);
      return {
        category: choice(row.category, categoryValues),
        label: text(row.label),
        hint: text(row.hint),
        required: items(row.required, (channel) => choice(channel, channelValues)),
        unavailable: items(row.unavailable ?? [], (channel) => choice(channel, channelValues)),
        channels: { inbox: flag(flags.inbox), email: flag(flags.email), push: flag(flags.push) },
      };
    }),
    quietHours: parseQuiet(result.quietHours),
    email: { available: flag(email.available), verified: flag(email.verified) },
    push: { publicKey: nullableText(record(result.push).publicKey) },
    devices: items(result.devices, (entry) => {
      const device = record(entry);
      return {
        id: text(device.id),
        endpoint: text(device.endpoint),
        label: text(device.label),
        createdAt: text(device.createdAt),
        lastSuccessAt: nullableText(device.lastSuccessAt),
        failing: flag(device.failing),
      };
    }),
  };
}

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
  return text(record(await request("/me/push-subscriptions", jsonBody("POST", input))).id);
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
