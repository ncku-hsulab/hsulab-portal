import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { createApp } from "../src/app.ts";
import { nasMarker } from "../src/features/nas/accounts.ts";
import { effectiveAccess } from "../src/features/nas/folders.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName } from "../src/lib/security.ts";
import { shortCache, waitAtMost } from "../src/lib/short-cache.ts";
import { startFakeDsm, type FakeDsm, type FakePermission } from "./fake-dsm.ts";
import { fakeRateLimitBuckets } from "./fake-rate-limit.ts";

const none = { is_deny: false, is_custom: false, is_writable: false, is_readonly: false };

test("effective right: every combination of the person's entry and their groups' right", () => {
  const flags = [false, true];
  for (const inherit of ["rw", "ro", "-", "cu", "", "future"])
    for (const is_deny of flags)
      for (const is_custom of flags)
        for (const is_writable of flags)
          for (const is_readonly of flags) {
            const share = { inherit, is_deny, is_custom, is_writable, is_readonly };
            const expected =
              is_deny || is_custom || !["rw", "ro", "-"].includes(inherit)
                ? null
                : is_readonly
                  ? "READ_ONLY"
                  : is_writable
                    ? "READ_WRITE"
                    : inherit === "rw"
                      ? "READ_WRITE"
                      : inherit === "ro"
                        ? "READ_ONLY"
                        : null;
            assert.equal(effectiveAccess(share), expected, JSON.stringify(share));
          }
});

test("effective right: the cases that matter, spelled out", () => {
  assert.equal(effectiveAccess({ ...none, inherit: "rw" }), "READ_WRITE");
  assert.equal(effectiveAccess({ ...none, inherit: "ro" }), "READ_ONLY");
  assert.equal(effectiveAccess({ ...none, inherit: "-" }), null);
  assert.equal(effectiveAccess({ ...none, inherit: "cu" }), null);
  assert.equal(effectiveAccess({ ...none, inherit: "rw", is_deny: true }), null);
  assert.equal(effectiveAccess({ ...none, inherit: "rw", is_readonly: true }), "READ_ONLY");
  assert.equal(effectiveAccess({ ...none, inherit: "-", is_writable: true }), "READ_WRITE");
  assert.equal(effectiveAccess({ ...none, inherit: "cu", is_writable: true }), null);
  assert.equal(effectiveAccess({ ...none, inherit: "deny", is_writable: true }), null);
});

test("a slow NAS: the wait ends, and the next reader joins the same read", async () => {
  const cached = shortCache<string>(Date.now, 60_000, 0);
  let loads = 0;
  let finish = (_: string) => {};
  const read = () =>
    cached("key", () => {
      loads++;
      return new Promise<string>((resolve) => (finish = resolve));
    });
  await assert.rejects(waitAtMost(read(), 5, new Error("nas_timeout")), /nas_timeout/);
  const retry = waitAtMost(read(), 5_000, new Error("nas_timeout"));
  finish("folders");
  assert.equal(await retry, "folders");
  assert.equal(loads, 1);
});

let dsm: FakeDsm;
before(async () => {
  dsm = await startFakeDsm();
});
after(() => dsm.close());
beforeEach(() => {
  dsm.users.clear();
  dsm.permissions.clear();
  dsm.shares.length = 0;
  dsm.calls.length = 0;
  dsm.state.down = false;
});

const permission = (name: string, over: Partial<FakePermission> = {}): FakePermission => ({
  name,
  inherit: "-",
  is_aclmode: true,
  is_mask: false,
  is_sync_share: false,
  is_unite_permission: false,
  share_path: `/volume1/${name}`,
  ...none,
  ...over,
});
const share = (name: string, desc = "", hidden = false) => ({
  name,
  desc,
  hidden,
  is_usb_share: false,
  uuid: randomUUID(),
  vol_path: "/volume1",
});

const MACHINE: string = randomUUID();
function fixture(env: Record<string, string> = { NAS_CONNECT_MACHINE_ID: MACHINE }) {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "0".repeat(32),
    ...dsm.env,
    ...env,
  });
  const user = {
    id: randomUUID(),
    username: "member",
    email: "member@example.test",
    displayName: "Member",
    status: "ACTIVE",
    nasTier: "MEMBER" as "MEMBER" | null,
    mfaRecoveryRequired: false,
    roles: [],
  };
  const state: {
    account: Record<string, unknown> | null;
    asked: unknown[];
  } = {
    account: {
      userId: user.id,
      username: "hsu_member_deadbeef",
      nasUid: 1033,
      tier: "MEMBER",
      status: "ACTIVE",
      version: 1,
    },
    asked: [],
  };
  dsm.users.set("hsu_member_deadbeef", {
    name: "hsu_member_deadbeef",
    uid: 1033,
    description: nasMarker(config, user.id),
    expired: "normal",
  });
  const rateLimits = fakeRateLimitBuckets();
  const db = {
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      return rateLimits(strings, ...values) ?? [];
    },
    session: {
      async findUnique() {
        return {
          id: randomUUID(),
          authMethod: "EMAIL",
          factor: "PASSKEY",
          verifiedAt: new Date(),
          recoveryOnly: false,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 600_000),
          user,
        };
      },
    },
    nasAccount: {
      async findUnique({ where }: { where: unknown }) {
        state.asked.push(where);
        return state.account;
      },
    },
    auditEvent: { async create() {} },
  } as unknown as Db;
  const app = createApp({
    db,
    config,
    mailer: { async sendCode() {}, async sendNotice() {} },
    oauthProviders: new Map(),
  });
  const read = (path: string, signedIn: boolean) =>
    app.request(`/api/v1/me/${path}?userId=${randomUUID()}`, {
      headers: signedIn
        ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=fake-session` }
        : {},
    });
  const get = (signedIn = true) => read("nas/folders", signedIn);
  const machine = (id = MACHINE, signedIn = true) => read(`machine-accounts/${id}`, signedIn);
  const logins = () =>
    dsm.calls.filter((call) => call.api === "SYNO.API.Auth" && call.method === "login").length;
  return { user, state, get, machine, logins };
}
const NAME = "hsu_member_deadbeef";

test("lists home first, then only what the person can open, without paths or hidden names", async () => {
  const f = fixture();
  dsm.shares.push(
    share("homes", "everyone"),
    share("資料 集", " 資料集與影片，不同步、不建索引 "),
    share("assets", "Published"),
    share("secret-backup", "Do not tell"),
    share("hidden-open", "Hidden", true),
    share("custom", "Custom ACL"),
  );
  dsm.permissions.set(NAME, [
    permission("homes", { inherit: "cu" }),
    permission("資料 集", { inherit: "ro" }),
    permission("assets", { inherit: "rw" }),
    permission("secret-backup"),
    permission("hidden-open", { inherit: "rw" }),
    permission("custom", { inherit: "cu" }),
    permission("not-described", { inherit: "rw" }),
  ]);
  const response = await f.get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), {
    folders: [
      { name: "home", description: "", access: "READ_WRITE" },
      { name: "資料 集", description: "資料集與影片，不同步、不建索引", access: "READ_ONLY" },
      { name: "assets", description: "Published", access: "READ_WRITE" },
    ],
  });
  // The caller's own binding only, whatever the query says.
  assert.deepEqual(f.state.asked, [{ userId: f.user.id }]);
  const asked = dsm.calls.find((call) => call.method === "list_by_user")!;
  assert.equal(asked.params.name, NAME);
  assert.equal(asked.params.user_group_type, "local_user");
  assert.deepEqual(dsm.writes(), []);
  assert.deepEqual(dsm.unexpected, []);
});

test("reads every page of a long permission list", async () => {
  const f = fixture();
  const names = Array.from({ length: 230 }, (_, i) => `share-${String(i).padStart(3, "0")}`);
  dsm.shares.push(...names.map((name) => share(name)));
  dsm.permissions.set(
    NAME,
    names.map((name) => permission(name, { inherit: "ro" })),
  );
  const { folders } = (await (await f.get()).json()) as { folders: { name: string }[] };
  assert.deepEqual(
    folders.map((folder) => folder.name),
    ["home", ...names],
  );
  assert.deepEqual(
    dsm.calls.filter((call) => call.method === "list_by_user").map((call) => call.params.offset),
    ["0", "100", "200"],
  );
});

test("answers from memory for a while, but never for an account that was disabled", async () => {
  const f = fixture();
  dsm.permissions.set(NAME, []);
  const [first, second] = await Promise.all([f.get(), f.get()]);
  assert.deepEqual([first.status, second.status, (await f.get()).status], [200, 200, 200]);
  assert.equal(f.logins(), 1);
  f.state.account = { ...f.state.account, status: "DISABLED" };
  const disabled = await f.get();
  assert.equal(disabled.status, 403);
  assert.deepEqual(await disabled.json(), { error: "nas_account_disabled" });
  f.state.account = { ...f.state.account, status: "ACTIVE" };
  f.user.nasTier = null;
  assert.equal((await f.get()).status, 403, "access removed, not reconciled yet");
  f.user.nasTier = "MEMBER";
  f.state.account = { ...f.state.account, version: 2 };
  assert.equal((await f.get()).status, 200);
  assert.equal(f.logins(), 2, "a changed binding is read again");
});

test("needs a session and an account of one's own", async () => {
  const f = fixture();
  assert.equal((await f.get(false)).status, 401);
  f.state.account = null;
  const missing = await f.get();
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "not_found" });
  assert.equal(f.logins(), 0);
});

test("NAS failures keep the NAS error style, and a retry asks again", async () => {
  const f = fixture();
  dsm.state.down = true;
  const down = await f.get();
  assert.equal(down.status, 503);
  assert.deepEqual(await down.json(), { error: "nas_unavailable" });
  dsm.state.down = false;
  // No permission rows for the name: DSM answers 3300, an unknown user.
  const unknown = await f.get();
  assert.equal(unknown.status, 503);
  assert.deepEqual(await unknown.json(), { error: "nas_api_3300" });
  dsm.permissions.set(NAME, [{ ...permission("x"), inherit: 5 as unknown as string }]);
  const malformed = await f.get();
  assert.equal(malformed.status, 503);
  assert.deepEqual(await malformed.json(), { error: "nas_invalid_response" });
  dsm.permissions.set(NAME, []);
  assert.equal((await f.get()).status, 200);
});

test("a DSM account that is not the bound one, or is expired, lists nothing", async () => {
  const f = fixture();
  dsm.permissions.set(NAME, [permission("assets", { inherit: "rw" })]);
  dsm.users.get(NAME)!.uid = 1099;
  const foreign = await f.get();
  assert.equal(foreign.status, 503);
  assert.deepEqual(await foreign.json(), { error: "nas_account_not_owned" });
  Object.assign(dsm.users.get(NAME)!, { uid: 1033, expired: "now" });
  assert.equal((await f.get()).status, 403);
  assert.ok(!dsm.calls.some((call) => call.method === "list_by_user"));
});

test("reads that reach the NAS count toward the person's NAS limit", async () => {
  const f = fixture();
  dsm.state.down = true;
  for (let i = 0; i < 12; i++) assert.equal((await f.get()).status, 503);
  const limited = await f.get();
  assert.equal(limited.status, 429);
  assert.equal(((await limited.json()) as { error: string }).error, "rate_limited");
});

const EMPTY = { accounts: [] };
const managed = (folders: unknown) => ({
  accounts: [{ service: "smb", username: NAME, passwordUrl: "http://localhost:5174/nas", folders }],
});

test("machine accounts: the caller's own NAS account, with the folder list's memory", async () => {
  const f = fixture();
  dsm.shares.push(share("assets", "Published"));
  dsm.permissions.set(NAME, [permission("assets", { inherit: "ro" })]);
  const response = await f.machine(MACHINE.toUpperCase());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(
    await response.json(),
    managed([
      { name: "home", description: "", access: "READ_WRITE" },
      { name: "assets", description: "Published", access: "READ_ONLY" },
    ]),
  );
  assert.deepEqual(f.state.asked, [{ userId: f.user.id }]);
  assert.equal((await f.get()).status, 200);
  assert.equal(f.logins(), 1);
  assert.deepEqual(dsm.writes(), []);
});

test("machine accounts: empty for another machine, unset config or no active binding", async () => {
  const f = fixture();
  assert.equal((await f.machine(MACHINE, false)).status, 401);
  const empty = async (response: Response | Promise<Response>) => {
    const answer = await response;
    assert.equal(answer.status, 200);
    assert.deepEqual(await answer.json(), EMPTY);
  };
  await empty(f.machine(randomUUID()));
  await empty(fixture({}).machine());
  const active = f.state.account;
  for (const status of ["APPLYING", "DISABLED", "ERROR"]) {
    f.state.account = { ...active, status };
    await empty(f.machine());
  }
  f.state.account = null;
  await empty(f.machine());
  f.state.account = active;
  f.user.nasTier = null;
  await empty(f.machine());
  assert.equal(f.logins(), 0);
  // The NAS itself says the account is off, or is somebody else's.
  f.user.nasTier = "MEMBER";
  dsm.users.get(NAME)!.expired = "now";
  await empty(f.machine());
  Object.assign(dsm.users.get(NAME)!, { expired: "normal", uid: 1099 });
  await empty(f.machine());
});

test("machine accounts: a NAS that does not answer, or the limit, leaves folders null", async () => {
  const f = fixture();
  dsm.state.down = true;
  // 12 failed reads use the limit up; the 13th never reaches the NAS.
  for (let i = 0; i < 13; i++) {
    const response = await f.machine();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), managed(null));
  }
});

test("NAS_CONNECT_MACHINE_ID must be a UUID", () => {
  assert.throws(() => fixture({ NAS_CONNECT_MACHINE_ID: "nas" }));
});
