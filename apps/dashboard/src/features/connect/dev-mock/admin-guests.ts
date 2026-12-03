/**
 * DEV ONLY. 外部人員 of a route (settings, patterns, guest list, requests) and the guest
 * sign-in pages (/gateway/sign-in, /g/l/…, /guest). In memory; restarting resets it. The code
 * is always 123456. Set the cookie `mock_as=guest` to see Portal as a signed-in guest.
 */
import { HOUR, iso, ok, type MockContext, type MockReply, type MockRequest } from "./admin-shared";

const DAY = 24 * HOUR;
type Settings = {
  requestAccess: boolean;
  maxSessionSeconds: number;
  defaultSessionSeconds: number;
  nameMode: "OFF" | "OPTIONAL" | "REQUIRED";
  welcomeText: string | null;
  contactEmail: string | null;
  defaultGrantDays: number | null;
};
let settings: Settings = {
  requestAccess: true,
  maxSessionSeconds: 7 * 86_400,
  defaultSessionSeconds: 86_400,
  nameMode: "OPTIONAL",
  welcomeText: "Jupyter 研究筆記本，合作單位可用學校信箱登入。",
  contactEmail: "lab@hsulab.net",
  defaultGrantDays: 90,
};
let patterns = [
  { id: "p-1", effect: "ALLOW", pattern: "*@ncku.edu.tw", note: "成大", broad: false },
  { id: "p-2", effect: "ALLOW", pattern: "*@*.edu.tw", note: null, broad: true },
  { id: "p-3", effect: "DENY", pattern: "test@ncku.edu.tw", note: null, broad: false },
];
type Guest = {
  id: string;
  email: string;
  name: string | null;
  source: "LIST" | "PATTERN" | "REQUEST" | "INVITE";
  status: "active" | "expired" | "revoked";
  expiresAt: string | null;
  lastSignInAt: string | null;
  sessions: number;
  note: string | null;
  createdAt: string;
};
let guests: Guest[] = [
  {
    id: "9b1c0e7a-2000-4000-8000-000000000001",
    email: "yuki@u-tokyo.ac.jp",
    name: "Yuki Tanaka",
    source: "INVITE",
    status: "active",
    expiresAt: iso(60 * DAY),
    lastSignInAt: iso(-3 * HOUR),
    sessions: 2,
    note: "合作計畫",
    createdAt: iso(-20 * DAY),
  },
  {
    id: "9b1c0e7a-2000-4000-8000-000000000002",
    email: "chen@ncku.edu.tw",
    name: "陳同學",
    source: "PATTERN",
    status: "active",
    expiresAt: null,
    lastSignInAt: iso(-26 * HOUR),
    sessions: 1,
    note: null,
    createdAt: iso(-8 * DAY),
  },
  {
    id: "9b1c0e7a-2000-4000-8000-000000000003",
    email: "visitor@gmail.com",
    name: null,
    source: "REQUEST",
    status: "active",
    expiresAt: iso(4 * DAY),
    lastSignInAt: null,
    sessions: 0,
    note: "想看課程資料",
    createdAt: iso(-2 * DAY),
  },
  {
    id: "9b1c0e7a-2000-4000-8000-000000000004",
    email: "old@example.org",
    name: "Old Partner",
    source: "LIST",
    status: "revoked",
    expiresAt: null,
    lastSignInAt: iso(-40 * DAY),
    sessions: 0,
    note: null,
    createdAt: iso(-90 * DAY),
  },
];
let requests = [
  {
    id: "5d2e0e7a-3000-4000-8000-000000000001",
    email: "lee@ntu.edu.tw",
    name: "李研究員",
    message: "想使用筆記本做資料分析",
    createdAt: iso(-5 * HOUR),
  },
  {
    id: "5d2e0e7a-3000-4000-8000-000000000002",
    email: "sam@company.com",
    name: null,
    message: null,
    createdAt: iso(-30 * HOUR),
  },
];
const externals = () => ({
  settings,
  patterns,
  counts: {
    guests: guests.filter((guest) => guest.status === "active").length,
    pending: requests.length,
    signedIn: guests.reduce((total, guest) => total + guest.sessions, 0),
  },
});

export async function adminGuestsMock(
  request: MockRequest,
  _context: MockContext,
): Promise<MockReply> {
  const { path, method } = request;
  const match =
    /^\/admin\/app-routes\/([^/]+)\/(externals|guests|access-requests)(?:\/(.*))?$/.exec(path);
  if (!match) return undefined;
  const [, , area, rest = ""] = match;
  const parts = rest.split("/").filter(Boolean);
  if (area === "externals") {
    if (!parts.length && method === "GET") return ok(externals());
    if (!parts.length && method === "PUT") {
      settings = { ...settings, ...((await request.json()) as Partial<Settings>) };
      return ok(externals());
    }
    if (parts[0] === "patterns" && parts.length === 1) {
      const input = (await request.json()) as { effect: string; pattern: string };
      if (input.pattern === "*@*") return ok({ error: "too_broad" }, 400);
      patterns = [
        ...patterns,
        {
          id: crypto.randomUUID(),
          effect: input.effect,
          pattern: input.pattern.toLowerCase(),
          note: null,
          broad: input.pattern.startsWith("*@*."),
        },
      ];
      return ok(externals());
    }
    if (parts[0] === "patterns" && parts[2] === "delete") {
      patterns = patterns.filter((row) => row.id !== parts[1]);
      return ok(externals());
    }
  }
  if (area === "guests") {
    if (!parts.length && method === "GET") {
      const status = request.url.searchParams.get("status") ?? "all";
      const soon = Date.now() + 7 * DAY;
      return ok({
        items: guests.filter((guest) =>
          status === "all"
            ? true
            : status === "expiring"
              ? guest.status === "active" &&
                guest.expiresAt !== null &&
                Date.parse(guest.expiresAt) <= soon
              : guest.status === status,
        ),
      });
    }
    if (!parts.length && method === "POST") {
      const input = (await request.json()) as {
        emails: string[];
        expiresAt: string | null;
        notify: boolean;
      };
      const added = input.emails.filter((email) => !guests.some((guest) => guest.email === email));
      guests = [
        ...added.map((email) => ({
          id: crypto.randomUUID(),
          email,
          name: null,
          source: input.notify ? ("INVITE" as const) : ("LIST" as const),
          status: "active" as const,
          expiresAt: input.expiresAt,
          lastSignInAt: null,
          sessions: 0,
          note: null,
          createdAt: iso(),
        })),
        ...guests,
      ];
      return ok({
        added,
        existing: input.emails.filter((email) => !added.includes(email)),
        invalid: [],
        members: [],
      });
    }
    const guest = guests.find((item) => item.id === parts[0]);
    if (!guest) return ok({ error: "not_found" }, 404);
    if (parts.length === 1 && method === "PATCH") {
      Object.assign(guest, (await request.json()) as Partial<Guest>);
      return ok({ ok: true });
    }
    const action = parts.slice(1).join("/");
    if (action === "revoke") Object.assign(guest, { status: "revoked", sessions: 0 });
    if (action === "restore") guest.status = "active";
    if (action === "sessions/revoke") guest.sessions = 0;
    if (action === "delete") guests = guests.filter((item) => item !== guest);
    return ok({ ok: true });
  }
  if (area === "access-requests") {
    if (!parts.length) return ok({ items: requests });
    requests = requests.filter((item) => item.id !== parts[0]);
    return ok({ ok: true });
  }
  return undefined;
}

let guestSignedIn = false;
/** The public guest endpoints (no member session). */
export async function guestPublicMock(request: MockRequest, asGuest: boolean): Promise<MockReply> {
  const { path } = request;
  const stay = { choices: [0, 86_400, 7 * 86_400], default: 86_400 };
  const app = {
    name: "Jupyter",
    host: "notebook.apps.example.test",
    entryId: "7f6e5d4c-4000-4000-8000-000000000001",
  };
  if (path === "/gateway/sign-in")
    return ok({
      app,
      audiences: { members: request.url.searchParams.get("f") !== "externals", externals: true },
      optional: false,
      returnUrl: "https://notebook.apps.example.test/",
      memberLoginUrl: "/login",
      welcomeText: settings.welcomeText,
      contactEmail: settings.contactEmail,
      nameMode: settings.nameMode,
      stay,
      guest: null,
    });
  if (path === "/gateway/sign-in/external/start") return ok({ ok: true, resendAfter: 60 });
  if (path === "/gateway/sign-in/external/verify") {
    const input = (await request.json()) as { code: string };
    if (input.code !== "123456") return ok({ error: "invalid_code", remaining: 4 }, 400);
    guestSignedIn = true;
    return ok({ next: "name", required: false });
  }
  if (path === "/gateway/sign-in/external/continue") return ok({ next: "request", status: "none" });
  if (path === "/gateway/sign-in/external/request") return ok({ ok: true });
  if (path === "/gateway/sign-in/link")
    return ok({
      app: "Jupyter",
      email: "yuki@u-tokyo.ac.jp",
      sameBrowser: request.url.searchParams.get("token") !== "other",
      stay,
    });
  if (path === "/gateway/sign-in/external/link") return ok({ next: "denied" });
  if (path === "/guest/me")
    return asGuest || guestSignedIn
      ? ok({
          email: "yuki@u-tokyo.ac.jp",
          name: "Yuki Tanaka",
          expiresAt: iso(7 * DAY),
          persistent: true,
          apps: [
            {
              name: "Jupyter",
              url: "https://notebook.apps.example.test/",
              expiresAt: iso(60 * DAY),
            },
            { name: "Wiki", url: "https://wiki.apps.example.test/", expiresAt: null },
          ],
        })
      : ok({ error: "unauthorized" }, 401);
  if (path === "/guest/sign-out") {
    guestSignedIn = false;
    return ok({ ok: true });
  }
  return undefined;
}
