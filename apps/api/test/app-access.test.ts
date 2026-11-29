import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  canManageApp,
  canUseLabServices,
  isReservedApp,
  manageableAppsWhere,
} from "../src/features/admin/app-access.ts";
import { globalGatewayChanged, othersPending } from "../src/features/app-routes/store.ts";
import type { GatewayConfig } from "../src/features/app-routes/gateway-config.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";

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

test("a member may publish only when every pending change is theirs", async () => {
  const mine = randomUUID();
  const theirs = randomUUID();
  const removedMine = randomUUID();
  const removedTheirs = randomUUID();
  const owners: Record<string, string | null> = { [mine]: me, [theirs]: randomUUID() };
  const deletions: Record<string, string | null> = { [removedMine]: me, [removedTheirs]: null };
  const db = {
    appRoute: {
      async findMany({ where }: { where: { id: { in: string[] } } }) {
        return where.id.in
          .filter((id) => id in owners)
          .map((id) => ({ id, application: { ownerId: owners[id] } }));
      },
    },
    auditEvent: {
      async findMany({ where }: { where: { targetId: { in: string[] } } }) {
        return where.targetId.in
          .filter((id) => id in deletions)
          .map((id) => ({ targetId: id, detail: { hostname: "x", ownerId: deletions[id] } }));
      },
    },
  } as unknown as Db;
  const published = base([route(mine), route(theirs), route(removedMine), route(removedTheirs)]);
  const unchanged = { ...published, routes: [...published.routes] };

  assert.equal(globalGatewayChanged(published, unchanged), false);
  assert.equal(await othersPending(db, published, unchanged, me), false);
  // Own edit and own removal.
  const ownOnly = base([route(mine, 81), route(theirs), route(removedTheirs)]);
  assert.equal(await othersPending(db, published, ownOnly, me), false);
  // Someone else's edit, someone else's removal, a new network, or no publication yet.
  assert.equal(
    await othersPending(
      db,
      published,
      base([...ownOnly.routes.slice(0, 1), route(theirs, 82), route(removedTheirs)]),
      me,
    ),
    true,
  );
  assert.equal(
    await othersPending(db, published, base([route(mine), route(theirs), route(removedMine)]), me),
    true,
  );
  assert.equal(
    await othersPending(db, published, { ...unchanged, networks: ["10.72.0.0/16"] }, me),
    true,
  );
  assert.equal(
    await othersPending(db, published, { ...unchanged, allowAnyUpstream: true }, me),
    true,
  );
  assert.equal(await othersPending(db, null, unchanged, me), true);
});
