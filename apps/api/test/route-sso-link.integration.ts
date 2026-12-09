import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// A route and its sign-in app as one entry: link/unlink permissions, the directory showing one
// entry, deletion keeping (or deleting) the sign-in app, and the migration's data step.
// Run against a fresh, migrated database:
//   DATABASE_URL=…/portal_route_sso_test OTP_SECRET=… PUBLIC_ORIGIN=http://localhost:5174 \
//   node apps/api/test/route-sso-link.integration.ts
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
assert.match(
  databaseUrl.pathname.slice(1),
  /^portal_[a-z0-9_]+_test$/,
  "Only an isolated Portal test database is allowed",
);
const keys = generateKeyPairSync("ed25519");
const config = readConfig({
  ...process.env,
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: "agent-".padEnd(40, "x"),
});
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "Route SSO checks need an empty isolated database");
const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const origin = new URL(config.PUBLIC_ORIGIN).origin;

const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
await role("admin");
await role("member");
const person = (name: string, roleKeys: string[]) =>
  db.user.create({
    data: {
      username: name,
      email: `${name}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
    },
  });
const adminUser = await person("link-admin", ["admin"]);
const memberUser = await person("link-member", ["member"]);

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

try {
  const adminCookie = await signIn(adminUser.id);
  const memberCookie = await signIn(memberUser.id);
  const call = (path: string, body?: unknown, cookie = adminCookie) =>
    app.request(`/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const error = async (response: Response) => ((await response.json()) as { error: string }).error;
  type Admin = {
    id: string;
    slug: string;
    ssoApplicationId: string | null;
    routeApplicationId: string | null;
    linkable: boolean;
  };
  const adminList = async (cookie = adminCookie) =>
    (await (await call("/admin/apps", undefined, cookie)).json()) as Admin[];
  const directory = async (cookie: string) =>
    ((await (await call("/apps", undefined, cookie)).json()) as { slug: string }[])
      .map((entry) => entry.slug)
      .sort();

  assert.equal(
    (await call("/admin/app-routes/networks", { cidr: "10.70.0.0/16", label: "lab" })).status,
    200,
  );
  const newRoute = async (label: string, cookie = adminCookie) => {
    const response = await call(
      "/admin/app-routes",
      {
        name: label,
        hostnameLabel: label,
        upstream: { scheme: "http", host: "10.70.50.20", port: 3000, insecure: false },
        enabled: true,
        access: "SSO",
        accessRoles: [],
        sourceAllowlist: [],
        listed: true,
        directoryRoles: ["member"],
        // The administrator's routes here are lab apps (route-<label>); a member's is their own.
        ...(cookie === adminCookie ? { zone: "LAB" } : {}),
      },
      cookie,
    );
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as { id: string; applicationId: string };
  };
  const newApp = async (slug: string, type: string, cookie = adminCookie) => {
    const response = await call(
      "/admin/apps",
      {
        slug,
        name: slug,
        category: "工具",
        type,
        url: `https://${slug}.hsulab.test/`,
        roles: ["member"],
        directoryRoles: ["member"],
      },
      cookie,
    );
    assert.equal(response.status, 201, await response.clone().text());
    const created = (await response.json()) as { id: string };
    // Listed and enabled, so only the link keeps it out of 我的應用.
    await db.application.update({ where: { id: created.id }, data: { enabled: true } });
    return created;
  };

  const grafanaRoute = await newRoute("grafana");
  const pveRoute = await newRoute("pve");
  const memberRoute = await newRoute("notes", memberCookie);
  const grafana = await newApp("grafana", "OIDC");
  const proxmox = await newApp("proxmox-sso", "SAML");
  const memberSso = await newApp("notes-sso", "OIDC", memberCookie);
  const bookmark = await newApp("wiki", "BOOKMARK");
  const portal = await newApp("portal", "OIDC");
  const link = (routeId: string, applicationId: string, cookie = adminCookie) =>
    call(`/admin/app-routes/${routeId}/sso`, { applicationId }, cookie);

  // ── Link permissions: members link only their own app to their own route ──
  assert.equal((await link(memberRoute.id, grafana.id, memberCookie)).status, 404);
  assert.equal((await link(grafanaRoute.id, memberSso.id, memberCookie)).status, 404);
  assert.equal((await link(memberRoute.id, memberSso.id, "")).status, 401);
  assert.equal(await error(await link(grafanaRoute.id, bookmark.id)), "sso_type_mismatch");
  assert.equal(
    await error(await link(grafanaRoute.id, pveRoute.applicationId)),
    "sso_type_mismatch",
    "a route's own app is a forward-auth entry, never a sign-in client",
  );
  assert.equal(await error(await link(grafanaRoute.id, portal.id)), "reserved_application");
  assert.equal((await link(memberRoute.id, memberSso.id, memberCookie)).status, 200);
  assert.equal((await link(memberRoute.id, memberSso.id, memberCookie)).status, 200, "idempotent");
  assert.equal(
    await error(await link(grafanaRoute.id, memberSso.id)),
    "sso_already_linked",
    "one sign-in app belongs to at most one route",
  );
  assert.equal((await link(grafanaRoute.id, grafana.id)).status, 200);
  assert.equal(await error(await link(grafanaRoute.id, proxmox.id)), "route_has_sso");
  assert.equal(
    await db.auditEvent.count({ where: { action: "app_route.sso.link" } }),
    2,
    "a repeated link is not recorded again",
  );

  // ── The catalog sees the pair; the directory shows the route's entry only ──
  const listed = await adminList();
  const bySlug = (slug: string) => listed.find((entry) => entry.slug === slug)!;
  assert.equal(bySlug("route-grafana").ssoApplicationId, grafana.id);
  assert.equal(bySlug("grafana").routeApplicationId, grafanaRoute.applicationId);
  assert.equal(bySlug("grafana").linkable, false);
  assert.equal(bySlug("proxmox-sso").linkable, true);
  assert.equal(bySlug("portal").linkable, false, "first-party clients are never offered");
  // A MEMBER route's app slug is `route--<id>` (2026-12-08); the id is the route's own.
  const memberSlug = (
    await db.application.findUniqueOrThrow({
      where: { id: memberRoute.applicationId },
      select: { slug: true },
    })
  ).slug;
  assert.match(memberSlug, /^route--[0-9a-f]{12}$/);
  assert.deepEqual(
    (await adminList(memberCookie)).map((entry) => entry.slug).sort(),
    ["notes-sso", memberSlug].sort(),
    "members still see only their own apps (a member's route lives under their username)",
  );
  const memberDirectory = await directory(memberCookie);
  assert.ok(memberDirectory.includes("route-grafana"));
  assert.ok(!memberDirectory.includes("grafana"), "a linked sign-in app is never listed alone");
  assert.ok(!memberDirectory.includes("notes-sso"));
  assert.ok(memberDirectory.includes("proxmox-sso"), "unlinked apps list as before");
  assert.equal(
    (await call(`/apps/${grafana.id}/favorite`, { favorite: true }, memberCookie)).status,
    404,
    "nor can it be favourited on its own",
  );

  // Unlinking puts the sign-in app back on its own.
  assert.equal(
    (await call(`/admin/app-routes/${grafanaRoute.id}/sso/unlink`, {}, memberCookie)).status,
    404,
  );
  assert.equal((await call(`/admin/app-routes/${grafanaRoute.id}/sso/unlink`, {})).status, 200);
  assert.ok((await directory(memberCookie)).includes("grafana"));
  assert.equal(
    (await db.appRoute.findUniqueOrThrow({ where: { id: grafanaRoute.id } })).ssoApplicationId,
    null,
  );

  // ── The migration's data step links the production pairs, and only once ──
  const migration = await readFile(
    new URL(
      "../../../prisma/migrations/202611270005_route_sso_link/migration.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const step = migration
    .split("-- route-sso-link:data begin")[1]!
    .split("-- route-sso-link:data end")[0]!;
  // A route that already has another link is left alone.
  await db.appRoute.update({ where: { id: pveRoute.id }, data: { ssoApplicationId: bookmark.id } });
  assert.equal(await db.$executeRawUnsafe(step), 1, "links route-grafana ↔ grafana");
  assert.equal(await db.$executeRawUnsafe(step), 0, "a second run changes nothing");
  await db.appRoute.update({ where: { id: pveRoute.id }, data: { ssoApplicationId: null } });
  assert.equal(await db.$executeRawUnsafe(step), 1, "links route-pve ↔ proxmox-sso");
  assert.equal(await db.$executeRawUnsafe(step), 0);
  const linkOf = async (id: string) =>
    (await db.appRoute.findUniqueOrThrow({ where: { id } })).ssoApplicationId;
  assert.equal(await linkOf(grafanaRoute.id), grafana.id);
  assert.equal(await linkOf(pveRoute.id), proxmox.id);
  assert.equal(await linkOf(memberRoute.id), memberSso.id, "other links stay");

  // ── Deleting a route keeps its sign-in app unless asked, and only for its manager ──
  assert.equal((await call(`/admin/app-routes/${grafanaRoute.id}/delete`, {})).status, 200);
  const kept = await db.application.findUnique({ where: { id: grafana.id } });
  assert.ok(kept, "the sign-in app stays");
  assert.ok((await directory(memberCookie)).includes("grafana"), "and is listed on its own again");

  // An admin links a sign-in app to a member's route. Linking never moves ownership: the two
  // owners must already be the same (2026-12-08), so a mismatch is refused, and the sign-in app is
  // handed to the route's owner first. The member then manages both and may delete them together.
  assert.equal((await call(`/admin/app-routes/${memberRoute.id}/sso/unlink`, {})).status, 200);
  const mismatch = await link(memberRoute.id, grafana.id);
  assert.equal(mismatch.status, 409);
  assert.equal(await error(mismatch), "sso_owner_mismatch");
  const handOff = await app.request(`/api/v1/admin/apps/${grafana.id}`, {
    method: "PATCH",
    headers: {
      cookie: adminCookie,
      origin,
      "x-requested-with": "XMLHttpRequest",
      "content-type": "application/json",
    },
    body: JSON.stringify({ owner: { personId: memberUser.id } }),
  });
  assert.equal(handOff.status, 200);
  assert.equal((await link(memberRoute.id, grafana.id)).status, 200);
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: grafana.id } })).ownerId,
    memberUser.id,
    "both halves share the route's owner",
  );
  assert.equal(
    (await call(`/admin/app-routes/${memberRoute.id}/delete`, { deleteSso: true }, memberCookie))
      .status,
    200,
  );
  assert.equal(await db.application.count({ where: { id: grafana.id } }), 0);

  await db.applicationPreference.create({
    data: { userId: memberUser.id, applicationId: proxmox.id, favorite: true },
  });
  assert.equal(
    (await call(`/admin/app-routes/${pveRoute.id}/delete`, { deleteSso: true })).status,
    200,
  );
  assert.equal(await db.application.count({ where: { id: proxmox.id } }), 0);
  assert.equal(await db.applicationSso.count({ where: { applicationId: proxmox.id } }), 0);
  assert.equal(
    await db.auditEvent.count({ where: { action: "application.delete", targetId: proxmox.id } }),
    1,
  );

  process.stdout.write(
    "Route SSO link: owner-only linking, type/reserved/unique checks, one directory entry, unlink, idempotent data step, deletion keeps or deletes the sign-in app.\n",
  );
} finally {
  await db.appRoute.deleteMany({});
  await db.applicationSso.deleteMany({});
  await db.application.deleteMany({});
  await db.upstreamNetwork.deleteMany({});
  await db.auditEvent.deleteMany({});
  await db.user.deleteMany({ where: { id: { in: [adminUser.id, memberUser.id] } } });
  await db.$disconnect();
}
