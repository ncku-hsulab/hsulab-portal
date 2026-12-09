import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readAccessContent } from "../src/features/gateway/access-state.ts";
import { pruneGuests, reconcileGuestAdmissions } from "../src/features/gateway-guests/store.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Run: DATABASE_URL=… OTP_SECRET=… PUBLIC_ORIGIN=http://localhost:5174 \
//   node apps/api/test/gateway-guests.integration.ts
// (an isolated, migrated database; GUESTS_TEST_DATABASE picks it)
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = `/${process.env.GUESTS_TEST_DATABASE ?? "portal_guests_test"}`;
assert.match(databaseUrl.pathname, /^\/portal_[a-z0-9_]+_test$/);
const keys = generateKeyPairSync("ed25519");
const agentToken = "agent-".padEnd(40, "g");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  OIDC_STORAGE_KEY: "guest-integration-storage-key-0123456789",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: agentToken,
});
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "Guest checks need an empty isolated user database");
const mail: { to: string; subject: string; text: string }[] = [];
const app = createApp({
  db,
  config,
  mailer: {
    async sendCode() {},
    async sendNotice(to, subject, text) {
      mail.push({ to, subject, text });
    },
  },
});
const origin = new URL(config.PUBLIC_ORIGIN).origin;
/** The newest mail to an address. */
const lastTo = (to: string) => [...mail].reverse().find((item) => item.to === to);
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

for (const key of ["admin", "member"])
  await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
const person = (name: string, roles: string[]) =>
  db.user.create({
    data: {
      username: name,
      email: `${name}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
const owner = await person("owner", ["member"]);
const admin = await person("admin", ["admin"]);
async function signIn(userId: string) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}
const ownerCookie = await signIn(owner.id);
await signIn(admin.id);

/** A browser: keeps its own cookies on the Portal origin. */
function browser() {
  const jar = new Map<string, string>();
  return {
    jar,
    cookie: () => [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
    async call(path: string, body?: unknown, extra: Record<string, string> = {}) {
      const response = await app.request(path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          origin,
          cookie: [this.cookie(), extra.cookie].filter(Boolean).join("; "),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      for (const header of response.headers.getSetCookie()) {
        const [pair] = header.split(";");
        const [name, value] = pair!.split("=");
        if (/Max-Age=0|expires=Thu, 01 Jan 1970/i.test(header)) jar.delete(name!);
        else jar.set(name!, value!);
      }
      return response;
    },
  };
}
const owned = (path: string, body?: unknown, method?: string) =>
  app.request(`/api/v1${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      cookie: ownerCookie,
      origin,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const json = async <T>(response: Response) => (await response.json()) as T;

try {
  // A route its owner opens to external people: ncku addresses, one invited Gmail address.
  await owned("/admin/app-routes/networks", { cidr: "10.70.0.0/16", label: "lab" });
  const ownerAdmin = await signIn(admin.id);
  await app.request("/api/v1/admin/app-routes/networks", {
    method: "POST",
    headers: { cookie: ownerAdmin, origin, "content-type": "application/json" },
    body: JSON.stringify({ cidr: "10.70.0.0/16", label: "lab" }),
  });
  const createdRoute = await json<{
    id: string;
    revision: number;
    applicationId: string;
    hostname: string;
  }>(
    await owned("/admin/app-routes", {
      name: "Notes",
      hostnameLabel: "notes",
      ingress: "INTERNAL",
      upstream: { scheme: "http", host: "10.70.0.9", port: 80, insecure: false },
      enabled: true,
      accessPolicy: {
        mode: "SIGN_IN",
        members: { enabled: true, rolesOnly: false },
        externals: { enabled: true },
      },
      accessRoles: [],
      sourceAllowlist: [],
      listed: false,
      directoryRoles: [],
    }),
  );
  assert.ok(createdRoute.id, JSON.stringify(createdRoute));
  const routeId = createdRoute.id;
  // A member's own route lives under their username (zone MEMBER).
  const host = createdRoute.hostname;
  assert.match(host, /^notes\.[a-z0-9-]+\.apps\.hsulab\.test$/);
  assert.equal(
    (
      await owned(`/admin/app-routes/${routeId}/externals/patterns`, {
        effect: "ALLOW",
        pattern: "*@*",
      })
    ).status,
    400,
    "too broad",
  );
  assert.equal(
    (
      await owned(`/admin/app-routes/${routeId}/externals/patterns`, {
        effect: "ALLOW",
        pattern: "*@NCKU.edu.tw",
      })
    ).status,
    200,
  );
  await owned(`/admin/app-routes/${routeId}/externals/patterns`, {
    effect: "DENY",
    pattern: "spam@ncku.edu.tw",
  });
  const settings = await json<{ settings: Record<string, unknown> }>(
    await owned(`/admin/app-routes/${routeId}/externals`),
  );
  await owned(
    `/admin/app-routes/${routeId}/externals`,
    { ...settings.settings, requestAccess: false, nameMode: "OPTIONAL" },
    "PUT",
  );
  const invited = await json<{ added: string[]; members: string[] }>(
    await owned(`/admin/app-routes/${routeId}/guests`, {
      emails: ["Friend@Gmail.com", "owner@hsulab.test", "not an email"],
      expiresAt: null,
      notify: true,
    }),
  );
  assert.deepEqual(invited.added, ["friend@gmail.com"]);
  assert.deepEqual(invited.members, ["owner@hsulab.test"], "members are not guests");
  await settle();
  assert.match(mail.at(-1)!.subject, /owner 邀請你使用「Notes」/);

  // Authorize without any session: to the chooser.
  const visit = async (who: ReturnType<typeof browser>, extra = "") => {
    const response = await who.call(
      `/api/v1/gateway/authorize?route=${routeId}&state=${"s".repeat(43)}&returnTo=${encodeURIComponent(`https://${host}/doc`)}${extra}`,
    );
    return response;
  };
  const alice = browser();
  const toChooser = await visit(alice);
  assert.equal(toChooser.status, 303);
  const chooser = new URL(toChooser.headers.get("location")!);
  assert.equal(chooser.pathname, "/gateway/sign-in");
  const f = chooser.searchParams.get("f")!;
  const info = await json<{
    audiences: { members: boolean; externals: boolean };
    stay: { choices: number[] };
  }>(await alice.call(`/api/v1/gateway/sign-in?f=${encodeURIComponent(f)}`));
  assert.deepEqual(info.audiences, { members: true, externals: true });
  assert.deepEqual(info.stay.choices, [0, 86_400, 7 * 86_400], "bounded by the app's 7 days");
  // prompt=none without a session: straight back, no page.
  const silent = await visit(browser(), "&prompt=none");
  assert.match(silent.headers.get("location")!, /hsulab_login=none/);

  // Start: the same answer for an admitted, an unknown and a member's address.
  const answers = [];
  for (const email of ["carol@ncku.edu.tw", "nobody@example.org", "dave@hsulab.test"]) {
    const response = await browser().call("/api/v1/gateway/sign-in/external/start", { f, email });
    answers.push([response.status, await response.text()]);
  }
  assert.equal(new Set(answers.map((answer) => JSON.stringify(answer))).size, 1, "no enumeration");
  const start = await alice.call("/api/v1/gateway/sign-in/external/start", {
    f,
    email: "Alice@NCKU.edu.tw",
  });
  assert.equal(start.status, 200);
  await settle();
  const notice = mail.find((item) => item.to === "nobody@example.org");
  assert.match(notice!.subject, /目前不能使用/);
  assert.doesNotMatch(notice!.text, /\d{6}/, "a notice carries no code");
  const letter = lastTo("alice@ncku.edu.tw")!;
  const code = /驗證碼是 (\d{6})/.exec(letter.text)![1]!;
  const link = /\/g\/l\/([A-Za-z0-9_-]{43})/.exec(letter.text)![1]!;
  // Per address: a second send within a minute sends nothing, with the same answer.
  assert.equal(
    (
      await browser().call("/api/v1/gateway/sign-in/external/start", {
        f,
        email: "alice@ncku.edu.tw",
      })
    ).status,
    200,
  );

  // Wrong codes count down; the right one signs in (first a name, which is optional here).
  const wrong = await alice.call("/api/v1/gateway/sign-in/external/verify", {
    f,
    code: "000000",
    stay: 86_400,
  });
  assert.equal(wrong.status, 400);
  assert.deepEqual(await wrong.json(), { error: "invalid_code", remaining: 4 });
  // The link only works in the browser that asked for it, and reading it changes nothing.
  const elsewhere = browser();
  const linkInfo = await json<{ sameBrowser: boolean }>(
    await elsewhere.call(`/api/v1/gateway/sign-in/link?token=${link}`),
  );
  assert.equal(linkInfo.sameBrowser, false);
  assert.equal(
    (await elsewhere.call("/api/v1/gateway/sign-in/external/link", { token: link, stay: 0 }))
      .status,
    403,
  );
  const verified = await json<{ next: string; required?: boolean }>(
    await alice.call("/api/v1/gateway/sign-in/external/verify", { f, code, stay: 30 * 86_400 }),
  );
  assert.deepEqual(verified, { next: "name", required: false });
  assert.ok([...alice.jar.keys()].includes("hsulab_guest_dev"));
  assert.equal(
    (await alice.call("/api/v1/gateway/sign-in/external/verify", { f, code, stay: 0 })).status,
    400,
    "a code works once",
  );
  const guestSession = await db.externalPortalSession.findFirstOrThrow({
    where: { person: { email: "alice@ncku.edu.tw" } },
  });
  assert.ok(
    guestSession.expiresAt.getTime() - Date.now() <= 7 * 86_400_000 + 5_000,
    "capped at the app's 7 days",
  );
  const named = await json<{ next: string; url: string }>(
    await alice.call("/api/v1/gateway/sign-in/external/continue", { f, name: "Alice Chen" }),
  );
  assert.equal(named.next, "redirect");
  const callback = new URL(named.url);
  assert.equal(callback.host, host);
  const guestCode = callback.searchParams.get("code")!;
  // The guest cookie is never a Portal sign-in.
  assert.equal(
    (await app.request("/api/v1/me", { headers: { cookie: alice.cookie() } })).status,
    401,
  );

  // The agent redeems it: a guest principal with the per-app sub, then it is in the state.
  const redeem = (value: string) =>
    app.request("/api/v1/gateway-agent/redeem", {
      method: "POST",
      headers: { authorization: `Bearer ${agentToken}`, "content-type": "application/json" },
      body: JSON.stringify({ code: value, state: "s".repeat(43), routeId, host }),
    });
  const redeemed = await json<{
    principal: { kind: string; guest: { sub: string; email: string; name?: string } };
    hash: string;
    persistent: boolean;
  }>(await redeem(guestCode));
  assert.equal(redeemed.principal.kind, "guest");
  assert.match(redeemed.principal.guest.sub, /^external:[a-z2-7]{26}$/);
  assert.equal(redeemed.principal.guest.name, "Alice Chen");
  assert.equal(redeemed.persistent, true);
  assert.equal((await redeem(guestCode)).status, 400, "a code is redeemed once");
  const state = await readAccessContent(db, { fingerprint: "none" });
  assert.equal(state.guests.length, 1);
  assert.equal(state.sessions.find((row) => row.hash === redeemed.hash)?.kind, "guest");
  assert.equal(
    (await db.externalGrant.findFirstOrThrow({ where: { email: "alice@ncku.edu.tw" } })).source,
    "PATTERN",
    "the pattern put her on the guest list",
  );

  // Signed in on this browser: the next authorize goes straight in.
  const again = await visit(alice);
  assert.equal(new URL(again.headers.get("location")!).pathname, "/_hsulab/auth/callback");

  // A member's address never becomes a guest.
  const ownerBrowser = browser();
  await ownerBrowser.call("/api/v1/gateway/sign-in/external/start", {
    f,
    email: "owner@hsulab.test",
  });
  await settle();
  const ownerCode = /驗證碼是 (\d{6})/.exec(lastTo("owner@hsulab.test")?.text ?? "")?.[1];
  if (ownerCode) {
    const result = await json<{ next: string }>(
      await ownerBrowser.call("/api/v1/gateway/sign-in/external/verify", {
        f,
        code: ownerCode,
        stay: 0,
      }),
    );
    assert.equal(result.next, "member_email");
  }

  // Someone not admitted asks; the owner is notified, approves, and they are emailed.
  await owned(
    `/admin/app-routes/${routeId}/externals`,
    { ...settings.settings, requestAccess: true, nameMode: "OPTIONAL" },
    "PUT",
  );
  const bob = browser();
  await bob.call("/api/v1/gateway/sign-in/external/start", { f, email: "bob@example.org" });
  await settle();
  const bobLetter = lastTo("bob@example.org")!;
  const bobLink = /\/g\/l\/([A-Za-z0-9_-]{43})/.exec(bobLetter.text)![1]!;
  const bobNext = await json<{ next: string; status: string }>(
    await bob.call("/api/v1/gateway/sign-in/external/link", { token: bobLink, stay: 0 }),
  );
  assert.deepEqual(bobNext, { next: "request", status: "none" });
  assert.equal(bob.jar.size > 0, true);
  assert.equal(
    (await bob.call("/api/v1/gateway/sign-in/external/request", { f, message: "研究合作" })).status,
    200,
  );
  const bell = await db.notification.findFirstOrThrow({
    where: { recipientId: owner.id, topic: "membership.guest_access_requested" },
  });
  assert.ok(bell);
  const requests = await json<{ items: { id: string; email: string; message: string }[] }>(
    await owned(`/admin/app-routes/${routeId}/access-requests`),
  );
  assert.equal(requests.items[0]!.message, "研究合作");
  assert.equal(
    (
      await owned(
        `/admin/app-routes/${routeId}/access-requests/${requests.items[0]!.id}/approve`,
        {},
      )
    ).status,
    200,
  );
  const bobIn = await json<{ next: string; url: string }>(
    await bob.call("/api/v1/gateway/sign-in/external/continue", { f }),
  );
  assert.equal(bobIn.next, "redirect");

  // Owned by a team role instead: every holder hears the next request, and any holder decides.
  const team = await db.role.create({
    data: { key: "team:9a8b7c6d", label: "影像組", team: true },
  });
  const teammate = await person("teammate", ["member"]);
  await db.userRole.createMany({
    data: [owner.id, teammate.id].map((userId) => ({ userId, roleId: team.id })),
  });
  const routeApp = await db.appRoute.findUniqueOrThrow({
    where: { id: routeId },
    select: { applicationId: true },
  });
  await db.application.update({
    where: { id: routeApp.applicationId },
    data: { ownerId: null, ownerRoleId: team.id },
  });
  const carol = browser();
  await carol.call("/api/v1/gateway/sign-in/external/start", { f, email: "carol@example.org" });
  await settle();
  const carolLink = /\/g\/l\/([A-Za-z0-9_-]{43})/.exec(lastTo("carol@example.org")!.text)![1]!;
  await carol.call("/api/v1/gateway/sign-in/external/link", { token: carolLink, stay: 0 });
  assert.equal(
    (await carol.call("/api/v1/gateway/sign-in/external/request", { f, message: "交換學生" }))
      .status,
    200,
  );
  const heard = await db.notification.findMany({
    where: {
      topic: "membership.guest_access_requested",
      recipientId: { in: [owner.id, teammate.id, admin.id] },
      data: { path: ["email"], equals: "carol@example.org" },
    },
    select: { recipientId: true, data: true },
  });
  assert.deepEqual(heard.map((item) => item.recipientId).sort(), [owner.id, teammate.id].sort());
  assert.ok(heard.every((item) => (item.data as { console: boolean }).console === false));
  const teammateCookie = await signIn(teammate.id);
  const asTeammate = (path: string, body?: unknown) =>
    app.request(`/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        cookie: teammateCookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const carolRequest = (
    await json<{ items: { id: string; email: string }[] }>(
      await asTeammate(`/admin/app-routes/${routeId}/access-requests`),
    )
  ).items.find((item) => item.email === "carol@example.org")!;
  assert.equal(
    (
      await asTeammate(
        `/admin/app-routes/${routeId}/access-requests/${carolRequest.id}/approve`,
        {},
      )
    ).status,
    200,
  );
  await db.application.update({
    where: { id: routeApp.applicationId },
    data: { ownerId: owner.id, ownerRoleId: null },
  });

  // Revoking signs out at once and keeps the person out (patterns cannot re-admit).
  const guests = await json<{ items: { id: string; email: string; sessions: number }[] }>(
    await owned(`/admin/app-routes/${routeId}/guests`),
  );
  const aliceGrant = guests.items.find((item) => item.email === "alice@ncku.edu.tw")!;
  assert.equal(aliceGrant.sessions, 1);
  assert.equal(
    (await owned(`/admin/app-routes/${routeId}/guests/${aliceGrant.id}/revoke`, {})).status,
    200,
  );
  assert.equal(await db.externalSession.count({ where: { grantId: aliceGrant.id } }), 0);
  const revoked = await json<{ next: string }>(
    await alice.call("/api/v1/gateway/sign-in/external/continue", { f }),
  );
  assert.equal(revoked.next, "request", "denied, may ask (requests are on)");
  assert.equal(
    (await owned(`/admin/app-routes/${routeId}/guests/${aliceGrant.id}/restore`, {})).status,
    200,
  );

  // The guest's own page lists the apps; signing out ends every app session.
  const me = await json<{ email: string; apps: { name: string }[] }>(
    await alice.call("/api/v1/guest/me"),
  );
  assert.equal(me.email, "alice@ncku.edu.tw");
  assert.deepEqual(
    me.apps.map((item) => item.name),
    ["Notes"],
  );
  const aliceAgain = new URL((await visit(alice)).headers.get("location")!).searchParams.get(
    "code",
  )!;
  await redeem(aliceAgain);
  assert.equal(
    await db.externalSession.count({ where: { person: { email: "alice@ncku.edu.tw" } } }),
    1,
  );
  await alice.call("/api/v1/guest/sign-out", {});
  assert.equal(
    await db.externalSession.count({ where: { person: { email: "alice@ncku.edu.tw" } } }),
    0,
  );
  assert.equal((await alice.call("/api/v1/guest/me")).status, 401);

  // 存取預覽 answers for addresses too; 登出所有人 includes guests.
  const preview = await json<{ outcome: string; reasons: string[] }>(
    await owned(`/admin/app-routes/${routeId}/access-preview`, {
      who: { email: "spam@ncku.edu.tw" },
      path: "/",
    }),
  );
  assert.equal(preview.outcome, "denied");
  assert.ok(preview.reasons.includes("denied_pattern"));

  // Housekeeping: nothing current is removed; an expired grant's sessions are.
  assert.equal((await redeem(new URL(bobIn.url).searchParams.get("code")!)).status, 200);
  await db.externalGrant.updateMany({
    where: { email: "bob@example.org" },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  const pruned = await pruneGuests(db);
  assert.ok((pruned.sessions ?? 0) >= 1, JSON.stringify(pruned));
  assert.equal(await db.externalGrant.count({ where: { email: "alice@ncku.edu.tw" } }), 1);

  // Narrowing the rules ends the grants they made (2026-12-09); the owner's own entries stay.
  const aliceRow = () =>
    db.externalGrant.findFirst({ where: { routeId, email: "alice@ncku.edu.tw" } });
  const patternGrant = () =>
    db.externalGrant.create({
      data: {
        routeId,
        email: "alice@ncku.edu.tw",
        subject: `external:${"a".repeat(26)}`,
        source: "PATTERN",
      },
    });
  assert.equal((await aliceRow())?.source, "PATTERN");
  const withDeny = await json<{ patterns: { id: string; pattern: string }[] }>(
    await owned(`/admin/app-routes/${routeId}/externals/patterns`, {
      effect: "DENY",
      pattern: "alice@ncku.edu.tw",
    }),
  );
  assert.equal(await aliceRow(), null, "a DENY rule removes the grant a pattern made");
  const denyRule = withDeny.patterns.find((row) => row.pattern === "alice@ncku.edu.tw")!;
  await owned(`/admin/app-routes/${routeId}/externals/patterns/${denyRule.id}/delete`, {});
  await patternGrant();
  const allowRule = withDeny.patterns.find((row) => row.pattern === "*@ncku.edu.tw")!;
  assert.equal(
    (await owned(`/admin/app-routes/${routeId}/externals/patterns/${allowRule.id}/delete`, {}))
      .status,
    200,
  );
  assert.equal(await aliceRow(), null, "without its ALLOW rule the grant goes");
  const kept = await db.externalGrant.count({ where: { routeId, source: { not: "PATTERN" } } });
  assert.ok(kept > 0, "invited, listed and approved people stay");
  // 外部人員 turned off: every guest session of the route ends, and PATTERN grants go.
  await patternGrant();
  const off = await db.$transaction((tx) =>
    reconcileGuestAdmissions(tx, routeId, { externalsEnabled: false }),
  );
  assert.equal(off.grants, 1);
  assert.equal(await db.externalSession.count({ where: { routeId } }), 0);
  assert.equal(
    await db.externalGrant.count({ where: { routeId, source: { not: "PATTERN" } } }),
    kept,
  );

  console.log(
    "Guests: chooser and silent sign-in, enumeration-flat start, code countdown, browser-bound link, name step, per-app sub, member addresses refused, request → approve, revoke and restore, /guest and sign-out, preview, housekeeping.",
  );
} finally {
  await db.$disconnect();
}
