import { expect, test } from "bun:test";
import {
  filterMailboxes,
  mailboxQueryDefaults,
  normalizeMailboxQuery,
} from "../src/features/mailbox-admin/lib/query";
import { parseView as parseMailboxView } from "../src/features/mailbox-admin/lib/views";
import {
  filterNasItems,
  nasQueryDefaults,
  normalizeNasQuery,
  type NasItem,
} from "../src/features/nas/admin-model";
import {
  normalizeUserQuery,
  userFilters,
  userList,
  userQueryDefaults,
} from "../src/features/users/lib/user-list";

test("成員: unknown URL values fall back; defaults are left out of the API call", () => {
  const query = normalizeUserQuery({
    ...userQueryDefaults,
    status: "nope" as never,
    role: "Admin!",
    passkey: "no",
    sort: "name",
  });
  expect(query).toEqual({ ...userQueryDefaults, passkey: "no", sort: "name" });
  expect(userFilters(query)).toEqual({ passkey: "no", sort: "name" });
  expect(userFilters(userQueryDefaults)).toEqual({});
  // The plain list shares the route prefetch's cache entry.
  expect(userList({ ...userQueryDefaults }).queryKey).toEqual(userList("").queryKey);
});

const box = (id: string, extra: object) => ({
  id,
  label: id,
  address: `${id}@example.test`,
  kind: "shared" as const,
  enabled: true,
  ownerId: null,
  members: [],
  roles: [],
  messages: 0,
  revision: 1,
  ...extra,
});

test("信箱管理: search covers name, address and owner; kind and state filter; sorts", () => {
  const data = {
    people: [{ id: "p1", username: "wang", displayName: "王小明", status: "ACTIVE" as const }],
    mailboxes: [
      box("office", { messages: 3 }),
      box("conf", { enabled: false, messages: 9 }),
      box("mine", { kind: "personal", ownerId: "p1" }),
      box("quarantine", { kind: "quarantine", address: null }),
    ],
  };
  const ids = (query: Partial<typeof mailboxQueryDefaults>) =>
    filterMailboxes(data, { ...mailboxQueryDefaults, ...query }).map((item) => item.id);
  expect(ids({ q: "王小明" })).toEqual(["mine"]);
  expect(ids({ kind: "shared", state: "off" })).toEqual(["conf"]);
  expect(ids({ sort: "messages" }).slice(0, 2)).toEqual(["conf", "office"]);
  expect(ids({ sort: "address" }).at(-1)).toBe("quarantine");
  expect(normalizeMailboxQuery({ ...mailboxQueryDefaults, kind: "x" as never }).kind).toBe("all");
  // Old 名稱 links open 設定.
  expect(
    parseMailboxView(`/admin/mailboxes/m/${"1".repeat(8)}-1111-4111-8111-111111111111/name`),
  ).toMatchObject({ name: "mailbox", tab: "settings" });
});

test("NAS 帳號: tier and state filter, problems first unless sorted by name", () => {
  const item = (name: string, extra: Partial<NasItem>): NasItem => ({
    userId: name,
    username: `hsu_${name}`,
    portalUsername: name,
    displayName: name,
    tier: "MEMBER",
    status: "ACTIVE",
    userStatus: "ACTIVE",
    version: 1,
    passwordSetAt: null,
    errorCode: null,
    ...extra,
  });
  const items = [item("b", {}), item("a", { tier: "ADMIN" }), item("c", { status: "ERROR" })];
  const names = (query: Partial<typeof nasQueryDefaults>) =>
    filterNasItems(items, { ...nasQueryDefaults, ...query }).map((entry) => entry.displayName);
  expect(names({})).toEqual(["c", "a", "b"]);
  expect(names({ sort: "name" })).toEqual(["a", "b", "c"]);
  expect(names({ tier: "ADMIN" })).toEqual(["a"]);
  expect(names({ state: "ERROR" })).toEqual(["c"]);
  expect(normalizeNasQuery({ ...nasQueryDefaults, state: "x" as never }).state).toBe("all");
});

test("管理總覽: overdue backups, pending accounts and members without a passkey link to their fix", async () => {
  const { consoleAttention } = await import("../src/features/overview/model");
  const { backupAge } = await import("../src/features/operations/client");
  const now = Date.UTC(2026, 11, 2, 12);
  expect(
    backupAge({ name: "hourly", lastSuccessAt: new Date(now - 40 * 60_000).toISOString() }, now),
  ).toEqual({ text: "40 分鐘前", overdue: false });
  expect(
    backupAge({ name: "daily", lastSuccessAt: new Date(now - 30 * 3_600_000).toISOString() }, now)
      .overdue,
  ).toBe(true);
  expect(backupAge({ name: "daily", lastSuccessAt: null }, now)).toEqual({
    text: "沒有成功紀錄",
    overdue: true,
  });
  const items = consoleAttention({
    alerts: [],
    pendingUsers: 2,
    passkeyless: 3,
    overdueBackups: [{ name: "每日備份", age: "30 小時前" }],
    sync: null,
    services: null,
  });
  expect(items.map((item) => [item.id, item.href])).toEqual([
    ["backup-每日備份", "/admin/system"],
    ["pending-users", "/admin/users?status=PENDING"],
    ["passkeyless", "/admin/users?status=ACTIVE&passkey=no"],
  ]);
});
