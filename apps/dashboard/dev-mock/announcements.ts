/**
 * DEV ONLY. 公告 for the mock Portal (features/announcements on the API): the list with a pinned
 * maintenance notice, read state, posting (members 5 a day), editing, deleting and the picker's
 * roles and people. MOCK_ANNOUNCEMENTS=empty starts with none; `curl -X POST
 * 'localhost:3011/__mock/announcements?state=empty|default'` switches while running.
 */
import { mockRoles } from "./admin-roles";
import { HOUR, iso, ok, type MockContext, type MockReply, type MockRequest } from "./admin-shared";

type Category = "UPDATE" | "FEATURE" | "NEW_APP" | "MAINTENANCE" | "REQUEST";
type MockAnnouncement = {
  id: string;
  title: string;
  body: string;
  category: Category | null;
  pinned: boolean;
  maintenance: { start: string; end: string } | null;
  expiresAt: string | null;
  createdAt: string;
  editedAt: string | null;
  authorId: string;
  audience: { all: boolean; roleIds: string[]; userIds: string[] };
  push: boolean;
  email: "OFF" | "OPT_IN" | "FORCED";
  recipients: number;
};

const announcementId = (n: number) => `a7c0e1d2-3b4c-4d5e-8f6a-${String(n).padStart(12, "0")}`;
let store: MockAnnouncement[] | null = null;
const read = new Set<string>();
let posted = 0;

const extra = [
  { id: "c1d2e3f4-0000-4a5b-8c6d-000000000001", username: "huang", name: "黃同學" },
  { id: "c1d2e3f4-0000-4a5b-8c6d-000000000002", username: "tsai", name: "蔡助理" },
  { id: "c1d2e3f4-0000-4a5b-8c6d-000000000003", username: "wu", name: "吳博士" },
];

function seed(context: MockContext): MockAnnouncement[] {
  if (process.env.MOCK_ANNOUNCEMENTS === "empty") return [];
  const li = context.people.li!.id;
  const wang = context.people.wang!.id;
  const imaging = mockRoles(context).find((role) => role.key === "team:0a1b2c3d")!.id;
  const start = new Date(Date.now() + 30 * HOUR);
  start.setMinutes(0, 0, 0);
  return [
    {
      id: announcementId(1),
      title: "NAS 週六晚上維護",
      body: "NAS 要更新 DSM 與更換一顆硬碟，期間 **SMB 與網頁介面都無法使用**。\n\n- 請在週六 18:00 前把要用的資料複製到本機\n- 排程中的備份會延到維護結束後\n\n進度會更新在 [服務狀態](/status)。",
      category: "MAINTENANCE",
      pinned: true,
      maintenance: {
        start: start.toISOString(),
        end: new Date(start.getTime() + 4 * HOUR).toISOString(),
      },
      expiresAt: new Date(start.getTime() + 5 * HOUR).toISOString(),
      createdAt: iso(-3 * HOUR),
      editedAt: null,
      authorId: li,
      audience: { all: true, roleIds: [], userIds: [] },
      push: true,
      email: "FORCED",
      recipients: 14,
    },
    {
      id: announcementId(2),
      title: "Aldine 可以用了",
      body: "實驗室自架的 LaTeX 編輯器上線了，用入口帳號直接登入。\n\n從「應用」打開 Aldine，或到 https://aldine.hsulab.test 。範本放在共用資料夾。",
      category: "NEW_APP",
      pinned: false,
      maintenance: null,
      expiresAt: null,
      createdAt: iso(-26 * HOUR),
      editedAt: iso(-20 * HOUR),
      authorId: context.me.id,
      audience: { all: true, roleIds: [], userIds: [] },
      push: true,
      email: "OPT_IN",
      recipients: 14,
    },
    {
      id: announcementId(3),
      title: "影像組週會改到週四",
      body: "這週起影像組週會改到 **週四 14:00**，地點不變。請把報告投影片放到共用雲端。",
      category: "UPDATE",
      pinned: false,
      maintenance: null,
      expiresAt: null,
      createdAt: iso(-50 * HOUR),
      editedAt: null,
      authorId: wang,
      audience: { all: false, roleIds: [imaging], userIds: [] },
      push: true,
      email: "OFF",
      recipients: 2,
    },
    {
      id: announcementId(4),
      title: "請大家更新 hsulab CLI",
      body: "新版 `hsulab` 支援公告與更快的登入。執行 `hsulab update` 即可。",
      category: "REQUEST",
      pinned: false,
      maintenance: null,
      expiresAt: null,
      createdAt: iso(-6 * 24 * HOUR),
      editedAt: null,
      authorId: li,
      audience: { all: true, roleIds: [], userIds: [] },
      push: false,
      email: "OFF",
      recipients: 14,
    },
  ];
}

function everyone(context: MockContext) {
  return [
    ...Object.values(context.people).map((person) => ({
      id: person.id,
      username: person.username,
      displayName: person.name,
    })),
    ...extra.map((person) => ({
      id: person.id,
      username: person.username,
      displayName: person.name,
    })),
  ];
}

function list(context: MockContext) {
  store ??= seed(context);
  return store;
}

function summary(item: MockAnnouncement, context: MockContext) {
  const author = everyone(context).find((person) => person.id === item.authorId) ?? null;
  const excerpt = item.body
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*`#]/g, "")
    .replace(/^\s*-\s+/gm, "・")
    .replace(/\s+/g, " ")
    .trim();
  return {
    id: item.id,
    title: item.title,
    excerpt: excerpt.length > 160 ? `${excerpt.slice(0, 159)}…` : excerpt,
    category: item.category,
    pinned: item.pinned,
    maintenance: item.maintenance,
    expiresAt: item.expiresAt,
    createdAt: item.createdAt,
    editedAt: item.editedAt,
    author,
    mine: item.authorId === context.me.id,
    read: item.authorId === context.me.id || read.has(item.id),
  };
}

function detail(item: MockAnnouncement, context: MockContext) {
  const roles = mockRoles(context);
  const people = everyone(context);
  const admin = context.me.roles.includes("admin");
  const mine = item.authorId === context.me.id;
  return {
    ...summary(item, context),
    body: item.body,
    expired: Boolean(item.expiresAt && Date.parse(item.expiresAt) <= Date.now()),
    audience: {
      all: item.audience.all,
      roles: roles
        .filter((role) => item.audience.roleIds.includes(role.id))
        .map((role) => ({ id: role.id, name: role.name })),
      people: people.filter((person) => item.audience.userIds.includes(person.id)),
    },
    delivery: { push: item.push, email: item.email, recipients: item.recipients },
    can: { edit: mine, delete: mine || admin },
  };
}

const current = (item: MockAnnouncement) =>
  !item.expiresAt || Date.parse(item.expiresAt) > Date.now();
const order = (a: MockAnnouncement, b: MockAnnouncement) =>
  Number(b.pinned) - Number(a.pinned) || Date.parse(b.createdAt) - Date.parse(a.createdAt);

export function announcementsState(state: string | null, context: MockContext) {
  store = state === "empty" ? [] : seed({ ...context });
  if (state !== "empty" && process.env.MOCK_ANNOUNCEMENTS === "empty") store = [];
  read.clear();
}

export async function announcementsMock(
  request: MockRequest,
  context: MockContext,
): Promise<MockReply> {
  const parts = request.path.split("/").filter(Boolean);
  if (parts[0] !== "announcements") return undefined;
  const items = list(context);
  const { method } = request;
  const admin = context.me.roles.includes("admin");
  const unread = () => items.filter((item) => current(item) && !summary(item, context).read).length;
  if (!parts[1]) {
    if (method === "GET") {
      const expired = request.url.searchParams.get("status") === "expired";
      return ok({
        items: items
          .filter((item) => (expired ? !current(item) : current(item)))
          .sort(order)
          .map((item) => summary(item, context)),
        unread: unread(),
      });
    }
    if (method === "POST") {
      const input = await request.json();
      if (posted >= (admin ? 30 : 5))
        return ok({ error: "rate_limited", retryAt: iso(20 * HOUR), limit: admin ? 30 : 5 }, 429);
      posted++;
      const audience = input.audience as MockAnnouncement["audience"];
      const created: MockAnnouncement = {
        id: announcementId(100 + posted),
        title: String(input.title),
        body: String(input.body),
        category: (input.category as Category | null) ?? null,
        pinned: Boolean(input.pinned),
        maintenance: (input.maintenance as MockAnnouncement["maintenance"]) ?? null,
        expiresAt: (input.expiresAt as string | null) ?? null,
        createdAt: iso(0),
        editedAt: null,
        authorId: context.me.id,
        audience,
        push: input.push !== false,
        email: (input.email as MockAnnouncement["email"]) ?? "OFF",
        recipients: audience.all ? 14 : audience.userIds.length + audience.roleIds.length * 2,
      };
      items.unshift(created);
      return ok({ id: created.id, recipients: created.recipients }, 201);
    }
  }
  if (parts[1] === "unread-count") return ok({ unread: unread() });
  if (parts[1] === "read-all" && method === "POST") {
    const marked = unread();
    for (const item of items) read.add(item.id);
    return ok({ marked });
  }
  if (parts[1] === "options")
    return ok({
      roles: mockRoles(context).map((role) => ({
        id: role.id,
        key: role.key,
        name: role.name,
        team: role.team,
        members: role.people.length,
      })),
      people: everyone(context).filter((person) => person.id !== context.me.id),
      poster: {
        canPost: true,
        canForceEmail: admin,
        canPin: admin,
        dailyLimit: admin ? 30 : 5,
        canTargetAll: admin,
      },
    });
  if (parts[1] === "reach" && method === "POST") {
    const input = await request.json();
    const audience = input.audience as MockAnnouncement["audience"];
    const recipients = audience.all ? 14 : audience.userIds.length + audience.roleIds.length * 2;
    return ok({
      recipients,
      emailOptIn: Math.min(recipients, audience.all ? 3 : 1),
      emailVerified: recipients,
      pushOff: audience.all ? 2 : 0,
    });
  }
  const item = items.find((entry) => entry.id === parts[1]);
  if (!item) return ok({ error: "not_found" }, 404);
  if (!parts[2]) {
    if (method === "GET") return ok(detail(item, context));
    if (method === "PATCH") {
      Object.assign(item, await request.json(), { editedAt: iso(0) });
      return ok({ ok: true });
    }
    if (method === "DELETE") {
      items.splice(items.indexOf(item), 1);
      return ok({ ok: true });
    }
  }
  if (parts[2] === "read" && method === "POST") {
    read.add(item.id);
    return ok({ ok: true });
  }
  if (parts[2] === "deletion")
    return ok({
      recipients: item.recipients,
      reads: 5,
      notifications: item.recipients,
      unread: 4,
      pendingDeliveries: 0,
    });
  return undefined;
}
