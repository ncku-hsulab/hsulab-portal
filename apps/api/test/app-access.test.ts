import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  canManageApp,
  canUseLabServices,
  isReservedApp,
  manageableAppsWhere,
  ownerChangeError,
} from "../src/features/admin/app-access.ts";
import { unappliedChanges } from "../src/features/app-routes/config-compiler.ts";
import type { GatewayConfig } from "../src/features/app-routes/gateway-config.ts";
import { readConfig } from "../src/lib/config.ts";

const config = readConfig({
  DATABASE_URL: "postgresql://localhost/unused",
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "x".repeat(32),
  OIDC_CLIENTS_JSON: JSON.stringify([{ client_id: "deployed-client", redirect_uris: [] }]),
  SAML_SP_JSON: JSON.stringify([{ slug: "deployed-sp", metadata: "x" }]),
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
  assert.equal(canManageApp(config, member, app(null)), false, "unowned apps are admin-managed");
  assert.equal(
    canManageApp(config, { user: { id: me }, roles: ["website:member"] }, app(me)),
    false,
    "an owner without the member role no longer manages the app",
  );
  for (const reserved of [
    app(me, "nas"),
    app(me, "deployed-sp"),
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
  assert.deepEqual(manageableAppsWhere(admin, { mine: true }), { ownerId: admin.user.id });
  assert.deepEqual(manageableAppsWhere(member), { ownerId: me });
  assert.deepEqual(manageableAppsWhere(member, { mine: false }), { ownerId: me });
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

test("an app's owner hands it to another active member; administrators to anyone or no one", () => {
  const active = (...roles: string[]) => ({ status: "ACTIVE", roles });
  // The owner (a member who may manage the app).
  assert.equal(ownerChangeError(member, randomUUID(), active("member")), null);
  assert.equal(ownerChangeError(member, randomUUID(), active("member", "admin")), null);
  assert.equal(ownerChangeError(member, null, null), "owner_required", "never ownerless");
  assert.equal(ownerChangeError(member, randomUUID(), null), "unknown_owner");
  assert.equal(
    ownerChangeError(member, randomUUID(), { status: "PENDING", roles: ["member"] }),
    "owner_not_member",
  );
  assert.equal(
    ownerChangeError(member, randomUUID(), active("website:member")),
    "owner_not_member",
    "only someone who can use lab services can own an app",
  );
  // Administrators.
  assert.equal(ownerChangeError(admin, null, null), null);
  assert.equal(ownerChangeError(admin, randomUUID(), { status: "DISABLED", roles: [] }), null);
  assert.equal(ownerChangeError(admin, randomUUID(), null), "unknown_owner");
});
