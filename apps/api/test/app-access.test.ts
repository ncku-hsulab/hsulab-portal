import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  canManageApp,
  canUseLabServices,
  isReservedApp,
  manageableAppsWhere,
  myAppsWhere,
  newAppOwner,
  ownedAppsWhere,
  infraOwnerAllowed,
  ownerChangeError,
  ownsApp,
  sameOwner,
} from "../src/features/admin/app-access.ts";
import { unappliedChanges } from "../src/features/app-routes/config-compiler.ts";
import { appSection, listOwner } from "../src/features/directory/sections.ts";
import type { GatewayConfig } from "../src/features/app-routes/gateway-config.ts";
import { readConfig } from "../src/lib/config.ts";

const config = readConfig({
  DATABASE_URL: "postgresql://localhost/unused",
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "x".repeat(32),
  OIDC_CLIENTS_JSON: JSON.stringify([{ client_id: "deployed-client", redirect_uris: [] }]),
});
const me = randomUUID();
const member = { user: { id: me }, roles: ["member"] };
const admin = { user: { id: randomUUID() }, roles: ["admin"] };
const app = (ownerId: string | null, slug = "notes", oidcClientId: string | null = null) => ({
  ownerId,
  slug,
  oidcClientId,
});

test("members manage only their own, non-first-party apps; admins manage everything", () => {
  assert.equal(canUseLabServices(member), true);
  assert.equal(canUseLabServices(admin), true);
  assert.equal(canUseLabServices({ user: { id: me }, roles: ["website:admin"] }), false);
  assert.equal(canUseLabServices(null), false);

  assert.equal(canManageApp(config, member, app(me)), true);
  assert.equal(canManageApp(config, member, app(randomUUID())), false);
  assert.equal(
    canManageApp(config, member, { ...app(null), ownerRole: { key: "admin" } }),
    false,
    "the lab's apps (admin role) are administrators'",
  );
  assert.equal(
    canManageApp(config, { user: { id: me }, roles: ["website:member"] }, app(me)),
    false,
    "an owner without the member role no longer manages the app",
  );
  for (const reserved of [
    app(me, "nas"),
    app(me, "x-oidc", config.NAS_OIDC_CLIENT_ID),
    app(me, "x-oidc", config.WEBSITE_DIRECTORY_CLIENT_ID),
    app(me, "x-oidc", "deployed-client"),
  ]) {
    assert.equal(isReservedApp(config, reserved), true, reserved.slug);
    assert.equal(canManageApp(config, member, reserved), false, reserved.slug);
    assert.equal(canManageApp(config, admin, reserved), true, reserved.slug);
  }
  assert.equal(isReservedApp(config, app(me, "notes", "hsulab-notes-1234")), false);

  assert.deepEqual(manageableAppsWhere(admin), {});
  const ownedBy = (id: string, roles: string[]) => ({
    OR: [{ ownerId: id }, { ownerRole: { key: { in: roles } } }],
  });
  assert.deepEqual(manageableAppsWhere(member), ownedBy(me, ["member"]));
  assert.deepEqual(ownedAppsWhere(admin), ownedBy(admin.user.id, ["admin"]));
  // 我的應用 lists entries: a route's sign-in app is folded into the route.
  assert.deepEqual(myAppsWhere(member), { ...ownedBy(me, ["member"]), ssoRoute: { is: null } });
});

test("我的應用: one's own apps and those of a role one holds, the admin role included", () => {
  assert.equal(ownsApp(member, app(me)), true);
  assert.equal(ownsApp(member, app(randomUUID())), false);
  assert.equal(ownsApp(admin, { ...app(null), ownerRole: { key: "admin" } }), true);
  assert.equal(ownsApp(member, { ...app(null), ownerRole: { key: "admin" } }), false);
  assert.equal(
    ownsApp(admin, app(randomUUID())),
    false,
    "administrators manage others' apps without owning them",
  );
});

test("a new app's owner: whoever creates it, administrators too", () => {
  assert.deepEqual(newAppOwner(me), { owner: { connect: { id: me } } });
});

test("everyone holding an app's owning role manages it, until they leave the role", () => {
  const team = { user: { id: me }, roles: ["member", "team:0a1b2c3d"] };
  const owned = { ...app(null), ownerRole: { key: "team:0a1b2c3d" } };
  assert.equal(canManageApp(config, team, owned), true);
  assert.equal(canManageApp(config, member, owned), false, "left the role: no longer manages it");
  assert.equal(
    canManageApp(config, { user: { id: me }, roles: ["team:0a1b2c3d"] }, owned),
    false,
    "holding the role without the member role is not enough",
  );
  assert.equal(
    canManageApp(config, team, { ...app(null, "nas"), ownerRole: { key: "team:0a1b2c3d" } }),
    false,
    "reserved apps stay administrator-only",
  );
  assert.equal(
    canManageApp(config, team, app(null)),
    false,
    "without the owning role loaded, it fails closed",
  );
});

const route = (id: string, upstreamPort = 80) => ({
  id,
  host: `${id.slice(0, 8)}.apps.hsulab.test`,
  enabled: true,
  ingress: "INTERNAL" as const,
  upstream: {
    kind: "address" as const,
    scheme: "http" as const,
    host: "10.71.0.5",
    port: upstreamPort,
    insecure: false,
  },
  access: { mode: "PUBLIC" as const, members: true, externals: false },
  sourceAllowlist: [],
  rules: [],
  tokenHeader: null,
});
const base = (routes: GatewayConfig["routes"]): GatewayConfig => ({
  format: 2,
  version: 1,
  issuedAt: new Date().toISOString(),
  suffix: "apps.hsulab.test",
  networks: ["10.71.0.0/16"],
  allowAnyUpstream: false,
  routes,
});

test("the cutover check lists saved but unpublished route changes", () => {
  const kept = randomUUID();
  const edited = randomUUID();
  const removed = randomUUID();
  const added = randomUUID();
  const published = base([route(kept), route(edited), route(removed)]);
  const { format: _f, version: _v, issuedAt: _i, ...content } = published;
  assert.deepEqual(unappliedChanges(published, content), { global: false, routes: [] });
  const desired = { ...content, routes: [route(kept), route(edited, 81), route(added)] };
  const pending = unappliedChanges(published, desired);
  assert.equal(pending.global, false);
  assert.deepEqual(
    pending.routes.map((item) => [item.routeId, item.kind]),
    [
      [edited, "changed"],
      [added, "added"],
      [removed, "removed"],
    ],
  );
  assert.equal(
    unappliedChanges(published, { ...content, networks: ["10.72.0.0/16"] }).global,
    true,
  );
  assert.equal(unappliedChanges(published, { ...content, allowAnyUpstream: true }).global, true);
  // Nothing published and nothing saved: nothing to apply.
  assert.deepEqual(unappliedChanges(null, { ...content, routes: [] }), {
    global: false,
    routes: [],
  });
  assert.equal(unappliedChanges(null, content).routes.length, 3);
});

test("an app's owner hands it to another active member or a role they hold; administrators to anyone", () => {
  const active = (...roles: string[]) => ({ kind: "person" as const, status: "ACTIVE", roles });
  const team = (key: string) => ({ kind: "role" as const, key, team: true });
  const labRole = { kind: "role" as const, key: "admin", team: false };
  // The owner (a member who may manage the app).
  assert.equal(ownerChangeError(member, active("member")), null);
  assert.equal(ownerChangeError(member, active("member", "admin")), null);
  assert.equal(ownerChangeError(member, null), "unknown_owner");
  assert.equal(
    ownerChangeError(member, { kind: "person", status: "PENDING", roles: ["member"] }),
    "owner_not_member",
  );
  assert.equal(
    ownerChangeError(member, active("website:member")),
    "owner_not_member",
    "only someone who can use lab services can own an app",
  );
  const holder = { user: { id: me }, roles: ["member", "team:0a1b2c3d"] };
  assert.equal(ownerChangeError(holder, team("team:0a1b2c3d")), null);
  assert.equal(ownerChangeError(member, team("team:0a1b2c3d")), "role_not_held");
  assert.equal(ownerChangeError(holder, labRole), "role_not_held", "the lab's role is admins'");
  // Administrators.
  assert.equal(ownerChangeError(admin, { kind: "person", status: "DISABLED", roles: [] }), null);
  assert.equal(ownerChangeError(admin, team("team:ffffffff")), null);
  assert.equal(ownerChangeError(admin, labRole), null);
  assert.equal(ownerChangeError(admin, null), "unknown_owner");
});

test("INFRA routes' apps belong to administrators or the 管理員 role only", () => {
  assert.equal(infraOwnerAllowed({ roles: ["admin", "member"] }), true);
  assert.equal(infraOwnerAllowed({ roles: ["member"] }), false);
  assert.equal(infraOwnerAllowed({ roles: [] }), false);
  assert.equal(infraOwnerAllowed({ roleKey: "admin" }), true);
  assert.equal(infraOwnerAllowed({ roleKey: "team:0a1b2c3d" }), false);
});

test("two owners are the same only when both the person and the role agree", () => {
  const person = randomUUID();
  const role = randomUUID();
  const byPerson = { ownerId: person, ownerRoleId: null };
  const byRole = { ownerId: null, ownerRoleId: role };
  assert.equal(sameOwner(byPerson, { ...byPerson }), true);
  assert.equal(sameOwner(byRole, { ...byRole }), true);
  assert.equal(sameOwner(byPerson, byRole), false);
  assert.equal(sameOwner(byPerson, { ownerId: randomUUID(), ownerRoleId: null }), false);
});

test("a team role's app without a category is listed under 成員的應用, named by the role", () => {
  const team = { id: randomUUID(), key: "team:0a1b2c3d", label: "影像組", team: true };
  const lab = { id: randomUUID(), key: "admin", label: "Administrator", team: false };
  assert.equal(appSection({ category: "未分類", ownerRole: team }), "member");
  assert.equal(appSection({ category: "研究工具", ownerRole: team }), "category");
  assert.equal(appSection({ category: "未分類", ownerRole: lab }), "uncategorized");
  assert.deepEqual(listOwner({ owner: null, ownerRole: team }), {
    kind: "role",
    id: team.id,
    key: team.key,
    name: "影像組",
  });
  assert.equal(listOwner({ owner: null, ownerRole: lab }).name, "管理員", "a system role's name");
  assert.throws(() => listOwner({ owner: null, ownerRole: null }), "never without an owner");
});
