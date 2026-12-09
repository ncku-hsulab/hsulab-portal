/**
 * DEV ONLY. See admin.ts: a member's detail and security, their pending email, the mailboxes,
 * NAS accounts, all access tokens, and one monitored service's detail.
 */
import { HOUR, iso, ok, type MockContext, type MockReply, type MockRequest } from "./admin-shared";

const DAY = 24 * HOUR;

function users({ me, people }: MockContext) {
  return [
    { ...me, status: "ACTIVE", nasTier: "ADMIN", itNotifications: true },
    {
      id: people.wang!.id,
      username: people.wang!.username,
      displayName: people.wang!.name,
      email: "wang@example.test",
      roles: ["member"],
      status: "ACTIVE",
      nasTier: "MEMBER",
    },
    {
      id: people.chen!.id,
      username: people.chen!.username,
      displayName: people.chen!.name,
      email: "chen@example.test",
      roles: ["member"],
      status: "PENDING",
      nasTier: null,
    },
    // An automation test account (2026-12-04): signs in only with its key.
    {
      id: BOT_ID,
      username: "e2e-bot",
      displayName: "E2E 測試",
      email: "e2e-bot@automation.invalid",
      roles: ["member"],
      status: botRevoked ? "DISABLED" : "ACTIVE",
      kind: "AUTOMATION",
      nasTier: null,
    },
  ];
}

const BOT_ID = "b0b0b0b0-0000-4000-8000-00000000e2e0";
let botRevoked = false;
let botKey = {
  keyId: `sha256:${"3f".repeat(32)}`,
  label: "實驗室 Mac",
  createdAt: iso(-3 * DAY),
  lastUsedAt: iso(-2 * HOUR) as string | null,
  revokedAt: null as string | null,
};

const mailboxes = ({ me, people }: MockContext) => [
  {
    id: "4d1e8a90-0000-4000-8000-00000000a001",
    label: "林小華",
    address: "lin@example.test",
    kind: "personal",
    enabled: true,
    ownerId: me.id,
    members: [],
    roles: [],
    messages: 128,
    revision: 3,
  },
  {
    id: "4d1e8a90-0000-4000-8000-00000000a002",
    label: "實驗室公告",
    address: "lab@example.test",
    kind: "shared",
    enabled: true,
    ownerId: null,
    members: [
      { userId: me.id, canManage: true },
      { userId: people.wang!.id, canManage: false },
    ],
    roles: [{ key: "member", canManage: false }],
    messages: 42,
    revision: 7,
  },
  {
    id: "4d1e8a90-0000-4000-8000-00000000a003",
    label: "隔離匣",
    address: null,
    kind: "quarantine",
    enabled: true,
    ownerId: null,
    members: [],
    roles: [{ key: "admin", canManage: true }],
    messages: 3,
    revision: 1,
  },
];

const tokens = ({ me, people }: MockContext) => [
  {
    id: "7a1c0e2f-1111-4c2d-8e9f-0a1b2c3d4e5f",
    name: "notebook-sync",
    prefix: "hsl_ab12",
    kind: "PERSONAL",
    owner: { id: me.id, displayName: me.displayName, username: me.username },
    routes: [{ id: "r-1", name: "Jupyter", hostname: "jupyter.apps.example.test" }],
    rateLimit: null,
    scopes: ["GATEWAY"],
    directoryRateLimit: null,
    rotatedAt: null,
    previousValidUntil: null,
    expiresAt: iso(3 * DAY),
    revokedAt: null,
    lastUsedAt: iso(-HOUR),
    useCount: 12,
    createdAt: iso(-20 * DAY),
  },
  {
    id: "7a1c0e2f-2222-4c2d-8e9f-0a1b2c3d4e5f",
    name: "ci-deploy",
    prefix: "hsl_cd34",
    kind: "SERVICE",
    owner: null,
    routes: [{ id: "r-2", name: "Registry", hostname: "registry.apps.example.test" }],
    rateLimit: 600,
    scopes: ["GATEWAY"],
    directoryRateLimit: null,
    rotatedAt: null,
    previousValidUntil: null,
    expiresAt: null,
    revokedAt: null,
    lastUsedAt: iso(-5 * 60_000),
    useCount: 3412,
    createdAt: iso(-90 * DAY),
  },
  {
    id: "7a1c0e2f-3333-4c2d-8e9f-0a1b2c3d4e5f",
    name: "old-script",
    prefix: "hsl_ef56",
    kind: "PERSONAL",
    owner: { id: people.wang!.id, displayName: people.wang!.name, username: people.wang!.username },
    routes: [],
    rateLimit: null,
    scopes: ["GATEWAY"],
    directoryRateLimit: null,
    rotatedAt: null,
    previousValidUntil: null,
    expiresAt: iso(-2 * DAY),
    revokedAt: iso(-DAY),
    lastUsedAt: null,
    useCount: 0,
    createdAt: iso(-120 * DAY),
  },
];

const series = (n: number, f: (i: number) => number | null) =>
  Array.from({ length: n }, (_, i) => f(i));

export async function adminUsersMock(
  request: MockRequest,
  context: MockContext,
): Promise<MockReply> {
  const { path, method } = request;
  const parts = path.split("/").filter(Boolean);
  const all = users(context);

  if (path === "/admin/automation-accounts" && method === "POST") {
    const input = await request.json();
    return ok(
      {
        id: BOT_ID,
        username: String(input.username),
        displayName: String(input.displayName),
        email: `${String(input.username)}@automation.invalid`,
        roles: input.roles ?? ["member"],
        status: "ACTIVE",
        kind: "AUTOMATION",
        key: botKey,
      },
      201,
    );
  }
  if (parts[0] === "admin" && parts[1] === "automation-accounts" && parts[2] === BOT_ID) {
    if (!parts[3] && method === "GET")
      return ok({ keys: [botKey], activeSessions: botRevoked ? 0 : 1 });
    if (parts[3] === "key" && method === "PUT") {
      const input = await request.json();
      botKey = {
        keyId: `sha256:${"7a".repeat(32)}`,
        label: String(input.keyLabel),
        createdAt: iso(0),
        lastUsedAt: null,
        revokedAt: null,
      };
      return ok(botKey);
    }
    if (parts[3] === "revoke" && method === "POST") {
      botRevoked = true;
      botKey = { ...botKey, revokedAt: iso(0) };
      return ok({ ...all.find((item) => item.id === BOT_ID), status: "DISABLED" });
    }
  }

  // /admin/users/{id}[/security|/email]
  if (parts[0] === "admin" && parts[1] === "users" && parts[2]) {
    const user = all.find((item) => item.id === parts[2]);
    if (!user) return ok({ code: "not_found" }, 404);
    if (!parts[3]) {
      if (method === "PATCH") return ok({ ...user, ...(await request.json()) });
      return ok(user);
    }
    if (parts[3] === "security")
      return ok({
        totpEnabled: user.id === context.me.id,
        recoveryCodesRemaining: user.id === context.me.id ? 8 : 0,
        passkeys: user.id === context.me.id ? 2 : 0,
        identities: user.id === context.me.id ? ["github"] : [],
        activeSessions: user.status === "ACTIVE" ? 3 : 0,
      });
    if (parts[3] === "email" && method === "GET")
      return ok({
        pending:
          user.id === context.people.wang!.id
            ? { email: "xiaoming@example.test", expiresAt: iso(20 * HOUR) }
            : null,
      });
    if (parts[3] === "email") {
      const body = await request.json();
      return ok({ email: String(body.email), expiresAt: iso(DAY) });
    }
    if (method === "POST") return ok({ ok: true });
  }

  if (path === "/admin/mailboxes" && method === "GET")
    return ok({
      domain: "example.test",
      mailboxes: mailboxes(context),
      people: all.map(({ id, username, displayName, status }) => ({
        id,
        username,
        displayName,
        status,
      })),
      roles: [
        { key: "member", label: "成員" },
        { key: "admin", label: "管理員" },
      ],
    });
  if (parts[0] === "admin" && parts[1] === "mailboxes" && parts[2] && method === "PATCH") {
    const box = mailboxes(context).find((item) => item.id === parts[2]);
    if (!box) return ok({ code: "not_found" }, 404);
    const changes = await request.json();
    return ok({ ...box, ...changes, revision: box.revision + 1 });
  }

  if (path === "/admin/nas")
    return ok({
      configured: true,
      dsmUrl: "https://nas.example.test",
      smbPath: "\\\\nas.example.test",
      clientId: "nas-dsm",
      automaticSync: true,
      app: {
        id: "a-nas",
        enabled: true,
        clientId: "nas-dsm",
        roles: [
          { key: "member", label: "成員" },
          { key: "admin", label: "管理員" },
        ],
      },
      groups: [
        { tier: "MEMBER", groups: ["lab-members"], accounts: 1 },
        { tier: "ADMIN", groups: ["administrators"], accounts: 1 },
      ],
      connector: "nas-connector-1",
      items: all
        .filter((user) => user.nasTier)
        .map((user, index) => ({
          userId: user.id,
          username: user.username,
          tier: user.nasTier,
          status: index === 0 ? "ACTIVE" : "APPLYING",
          version: 2,
          passwordSetAt: index === 0 ? iso(-10 * DAY) : null,
          errorCode: null,
          displayName: user.displayName,
          portalUsername: user.username,
          userStatus: user.status,
        })),
    });

  if (path === "/admin/access-tokens" && method === "GET")
    return ok({
      routes: [
        { id: "r-1", name: "Jupyter", hostname: "jupyter.apps.example.test" },
        { id: "r-2", name: "Registry", hostname: "registry.apps.example.test" },
      ],
      items: tokens(context),
    });
  if (parts[0] === "admin" && parts[1] === "access-tokens" && parts[2]) {
    const token = tokens(context).find((item) => item.id === parts[2]);
    if (!token) return ok({ code: "not_found" }, 404);
    if (method === "PATCH") return ok({ ...token, ...(await request.json()) });
    return ok({ ok: true });
  }

  if (parts[0] === "status" && parts[1] === "monitoring" && parts[2]) {
    const range = request.url.searchParams.get("range") ?? "24h";
    const n = range === "24h" ? 24 : range === "7d" ? 28 : 30;
    const down = parts[2] === "nas";
    return ok({
      id: parts[2],
      name:
        { portal: "單一入口", website: "實驗室網站", nas: "NAS", mail: "信箱" }[parts[2]] ??
        parts[2],
      kind: "core",
      category: parts[2] === "nas" ? "基礎建設" : "實驗室服務",
      url: "https://example.test",
      ingress: "wan",
      section: "category",
      owner: null,
      state: down ? "down" : "up",
      uptime: { day: down ? 0.92 : 1, week: 0.999, month: 0.998 },
      latencyMs: down ? null : 120,
      latencyP95Ms: down ? null : 180,
      totalMs: down ? null : 200,
      certExpiresAt: iso(40 * DAY),
      history: series(24, (i) => (down && i > 20 ? 0 : 1)),
      latencyTrend: series(24, (i) => 110 + ((i * 7) % 30)),
      checkedAt: iso(-30_000),
      range,
      stepSeconds: range === "24h" ? 3600 : range === "7d" ? 21600 : 86400,
      latency: {
        p50: series(n, (i) => 100 + ((i * 13) % 40)),
        p95: series(n, (i) => 160 + ((i * 17) % 60)),
      },
      total: {
        p50: series(n, (i) => 180 + ((i * 11) % 50)),
        p95: series(n, (i) => 260 + ((i * 19) % 80)),
      },
      phasesMs: { resolve: 4, connect: 12, tls: 28, processing: 110, transfer: 6 },
      availability: series(n, (i) => (down && i > n - 3 ? 0.6 : 1)),
      incidents: down ? [{ start: iso(-3 * HOUR), end: null, seconds: 3 * 3600 }] : [],
      incidentStepSeconds: 3600,
      lastChangeAt: iso(down ? -3 * HOUR : -9 * DAY),
    });
  }
  return undefined;
}
