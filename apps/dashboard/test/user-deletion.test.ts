import { afterEach, expect, test } from "bun:test";
import {
  deleteUser,
  getUserDeletion,
  userDeletionLines,
  type UserDeletion,
} from "../src/features/users/lib/user-deletion";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const id = "1d9e6d63-8a03-4d63-806b-97cb745a8b3c";
const appId = "6a0c2a51-0b8e-4d1b-9a43-7a0b1f2d9c11";

const empty: UserDeletion = {
  user: { id, username: "ming", displayName: "王小明", kind: "PERSON" },
  self: false,
  sessions: 0,
  passkeys: 0,
  apiTokens: 0,
  accessTokens: 0,
  automationKeys: 0,
  pushDevices: 0,
  roles: [],
  signInLinks: [],
  apps: [],
  mailboxes: [],
  sharedMailboxes: 0,
  nas: null,
  machines: 0,
  announcements: 0,
};

test("a member with nothing else: the account, notifications and Connect access", () => {
  expect(userDeletionLines(empty)).toEqual({
    removed: ["帳號 @ming，之後不能再登入", "通知與設定", "HsuLab Connect 存取"],
    changed: [],
    kept: ["稽核紀錄"],
    hold: true,
  });
});

test("everything the member holds is named, one short line each", () => {
  const lines = userDeletionLines({
    ...empty,
    sessions: 2,
    passkeys: 1,
    apiTokens: 3,
    accessTokens: 1,
    pushDevices: 2,
    roles: ["成員", "研究生", "GPU", "助教"],
    signInLinks: ["GITHUB"],
    apps: [
      {
        id: appId,
        slug: "route-ming-lab",
        name: "Lab",
        hostname: "lab.ming.apps.hsulab.net",
        memberZone: true,
      },
      { id: appId, slug: "notes", name: "筆記", hostname: null, memberZone: false },
    ],
    mailboxes: [{ id: appId, address: "ming@hsulab.net", label: "王小明" }],
    sharedMailboxes: 1,
    nas: { username: "hsu_ming_0011aabb" },
    machines: 2,
    announcements: 3,
  });
  expect(lines.removed).toEqual([
    "帳號 @ming，之後不能再登入",
    "2 個登入立即結束",
    "1 個 Passkey",
    "3 個 API 權杖",
    "1 個存取權杖",
    "角色：成員、研究生、GPU 等 4 個",
    "連結的登入方式：GitHub",
    "由 Portal 邀請的 GitHub 組織成員資格",
    "NAS 帳號 hsu_ming_0011aabb 與家目錄",
    "1 個共用信箱的存取",
    "通知、設定與 2 台裝置的推播",
    "HsuLab Connect 存取",
  ]);
  expect(lines.changed).toEqual([
    "lab.ming.apps.hsulab.net：網址不變，改由管理員負責",
    "「筆記」改由管理員負責",
    "信箱 ming@hsulab.net 交給管理員",
    "2 台 Connect 機器改由管理員附加路由",
  ]);
  expect(lines.kept).toEqual(["稽核紀錄", "3 則公告，不再顯示作者"]);
});

test("an automation account has no Connect line", () => {
  const lines = userDeletionLines({
    ...empty,
    user: { ...empty.user, kind: "AUTOMATION" },
    automationKeys: 1,
  });
  expect(lines.removed).toContain("1 把自動化金鑰");
  expect(lines.removed).not.toContain("HsuLab Connect 存取");
});

test("the preview and the deletion call the admin endpoints", async () => {
  const calls: { path: string; method: string }[] = [];
  const bodies: unknown[] = [
    empty,
    { ok: true, nasQueued: false, appsHandedOver: 0, mailboxesHandedOver: 0 },
  ];
  globalThis.fetch = (async (path: string, options?: RequestInit) => {
    calls.push({ path: String(path), method: options?.method ?? "GET" });
    return Response.json(bodies.shift());
  }) as typeof fetch;
  expect((await getUserDeletion(id)).user.username).toBe("ming");
  expect((await deleteUser(id)).nasQueued).toBe(false);
  expect(calls).toEqual([
    { path: `/api/v1/admin/users/${id}/deletion`, method: "GET" },
    { path: `/api/v1/admin/users/${id}/delete`, method: "POST" },
  ]);
});
