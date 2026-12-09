import { afterEach, expect, test } from "bun:test";
import {
  archiveNotifications,
  archiveRead,
  getInbox,
  getNotificationLog,
  getNotificationSettings,
  saveNotificationSettings,
  unarchiveNotifications,
} from "../src/features/notifications/client";
import { channelSummary, reasonText } from "../src/features/notifications/log-view";
import { guessDeviceLabel } from "../src/features/notifications/push";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const settings = {
  categories: [
    {
      category: "security",
      label: "安全",
      hint: "新裝置登入",
      required: ["email"],
      unavailable: [],
      channels: { inbox: true, email: true, push: false },
    },
  ],
  quietHours: { start: 1320, end: 420, timeZone: "Asia/Taipei" },
  email: { available: true, verified: true },
  push: { publicKey: null },
  devices: [],
  it: { available: true, enabled: false },
};
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

test("settings are parsed at the trust boundary and saved with one PUT", async () => {
  const sent: { method: string | undefined; body: unknown }[] = [];
  globalThis.fetch = async (_input, init) => {
    sent.push({ method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : null });
    return json(settings);
  };
  const loaded = await getNotificationSettings();
  expect(loaded.categories[0]?.required).toEqual(["email"]);
  expect(loaded.quietHours?.start).toBe(1320);
  await saveNotificationSettings({
    preferences: [{ category: "security", channel: "push", enabled: true }],
  });
  expect(sent.at(-1)).toEqual({
    method: "PUT",
    body: { preferences: [{ category: "security", channel: "push", enabled: true }] },
  });
  await saveNotificationSettings({ it: true });
  expect(sent.at(-1)).toEqual({ method: "PUT", body: { it: true } });
  globalThis.fetch = async () => json({ ...settings, categories: [{ category: "nope" }] });
  await expect(getNotificationSettings()).rejects.toThrow();
});

test("a new device gets a recognisable default name", () => {
  expect(
    guessDeviceLabel(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    ),
  ).toBe("Safari · iPhone");
  expect(
    guessDeviceLabel(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
    ),
  ).toBe("Chrome · macOS");
  expect(guessDeviceLabel("curl/8")).toBe("瀏覽器");
});

test("archiving is reversible: archive, move back and archive-read each answer a count", async () => {
  const sent: { url: string; body: unknown }[] = [];
  globalThis.fetch = async (input, init) => {
    sent.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
    return json({ changed: 2 });
  };
  const ids = ["9e8d7c6b-0000-4000-8000-000000000001", "9e8d7c6b-0000-4000-8000-000000000002"];
  expect(await archiveNotifications(ids)).toBe(2);
  expect(await unarchiveNotifications(ids)).toBe(2);
  expect(await archiveRead("alerts")).toBe(2);
  expect(sent.map((item) => new URL(item.url, "http://x").pathname)).toEqual([
    "/api/v1/notifications/archive",
    "/api/v1/notifications/unarchive",
    "/api/v1/notifications/archive-read",
  ]);
  expect(sent[0]?.body).toEqual({ ids });
  globalThis.fetch = async (input) => {
    sent.push({ url: String(input), body: null });
    return json({ items: [], nextCursor: null, unread: 0 });
  };
  await getInbox({ scope: "archived" });
  expect(new URL(sent.at(-1)!.url, "http://x").searchParams.get("scope")).toBe("archived");
});

const entry = {
  id: "7a000000-0000-4000-8000-000000000001",
  topic: "security.new_sign_in",
  topicLabel: "新裝置登入",
  title: "新裝置登入：Safari · iOS",
  recipient: {
    id: "5a9e2b41-0c7d-4f3e-8b65-1d2c3e4f5a60",
    username: "xiaoming",
    displayName: "王小明",
  },
  createdAt: "2026-12-09T10:00:00.000Z",
  channels: [
    { channel: "inbox", result: "delivered", reason: null, at: "2026-12-09T10:00:00.000Z" },
    { channel: "push", result: "skipped", reason: "no_device", at: null },
    { channel: "email", result: "failed", reason: "mail_rejected", at: null },
  ],
};

test("the log reads mine or everyone's, with the filters in the query", async () => {
  const urls: string[] = [];
  globalThis.fetch = async (input) => {
    urls.push(String(input));
    return json({
      items: [entry],
      nextCursor: null,
      topics: [{ key: entry.topic, label: "新裝置登入" }],
    });
  };
  const mine = await getNotificationLog("mine", { channel: "push" });
  expect(mine.items[0]?.channels[1]?.reason).toBe("no_device");
  await getNotificationLog("all", { recipient: entry.recipient.id, topic: entry.topic });
  const [first, second] = urls.map((url) => new URL(url, "http://x"));
  expect(first?.pathname).toBe("/api/v1/me/notification-log");
  expect(first?.searchParams.get("channel")).toBe("push");
  expect(second?.pathname).toBe("/api/v1/admin/notification-log");
  expect(second?.searchParams.get("recipient")).toBe(entry.recipient.id);
  expect(second?.searchParams.get("topic")).toBe(entry.topic);
});

test("a log row says what each channel did in one line", () => {
  expect(channelSummary(entry as Parameters<typeof channelSummary>[0])).toBe(
    "站內 · 推播略過（沒有裝置） · Email 失敗（信件被退）",
  );
  expect(reasonText("it_off")).toBe("IT 通知已關閉");
  expect(reasonText("something_new")).toBe("其他原因");
  expect(reasonText(null)).toBe("");
});
