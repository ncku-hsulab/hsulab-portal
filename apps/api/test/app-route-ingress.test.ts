import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { appRouteInputSchema, updateAppRouteSchema } from "../src/features/app-routes/contracts.ts";
import { acceptConfig } from "../src/features/app-routes/gateway-agent.ts";
import {
  canonicalJson,
  configProblems,
  gatewayConfigV1Schema,
  parseGatewayConfig,
  signConfig,
} from "../src/features/app-routes/gateway-config.ts";
import { renderTraefik, routingProjection } from "../src/features/app-routes/gateway-routing.ts";
import { registerAppRouteRoutes } from "../src/features/app-routes/routes.ts";
import { gatewayChanges, type RouteRecord } from "../src/features/app-routes/store.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";

const keys = generateKeyPairSync("ed25519");
const privateKey = keys.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
const env = {
  DATABASE_URL: "postgresql://localhost:5432/unused_test",
  PUBLIC_ORIGIN: "http://localhost:5173",
  OTP_SECRET: "test-only".padEnd(32, "x"),
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  GATEWAY_CONFIG_SIGNING_KEY: privateKey,
  GATEWAY_AGENT_TOKEN: "test-only".padEnd(32, "x"),
};
const input = {
  name: "Example",
  hostnameLabel: "example",
  upstream: { scheme: "http", host: "10.71.0.5", port: 80, insecure: false },
  enabled: true,
  access: "PUBLIC",
  accessRoles: [],
  sourceAllowlist: [],
  listed: false,
  directoryRoles: [],
};
const legacy = {
  format: 1,
  version: 1,
  issuedAt: "2026-11-09T00:00:00.000Z",
  suffix: "apps.hsulab.test",
  networks: ["10.71.0.0/16"],
  routes: [
    {
      id: randomUUID(),
      host: "example.apps.hsulab.test",
      enabled: true,
      upstream: input.upstream,
      access: "PUBLIC",
      sourceAllowlist: [],
      rules: [{ id: randomUUID(), prefix: "/api", methods: [], mode: "TOKEN" }],
    },
  ],
};
const renderOptions = { authUrl: "http://127.0.0.1:8082", certResolver: "letsencrypt" };

function harness(extra: Record<string, string> = {}, role: string | null = "admin") {
  const config = readConfig({ ...env, ...extra });
  let record: RouteRecord | null = null;
  let published: { version: number; body: string; signature: string; createdAt: Date } | null =
    null;
  let inTransaction = false;
  let publishing = false;
  let ownerId: string | null = null;
  const userId = randomUUID();
  const appRoute = {
    async findMany() {
      if (publishing)
        assert.equal(inTransaction, true, "publication reads its route set inside the transaction");
      return record ? [record] : [];
    },
    async findUnique() {
      return record;
    },
    async findFirst() {
      return record;
    },
    async findUniqueOrThrow() {
      assert.ok(record);
      return record;
    },
    async create({ data }: { data: Record<string, unknown> }) {
      record = {
        ...data,
        id: randomUUID(),
        revision: 1,
        updatedAt: new Date(),
        rules: [],
        application: {
          id: data.applicationId,
          name: input.name,
          ownerId,
          slug: `route-${String(data.hostnameLabel)}`,
          oidcClientId: null,
          listed: false,
          roles: [],
          directoryRoles: [],
        },
      } as unknown as RouteRecord;
      return record;
    },
    async updateMany({
      where,
      data,
    }: {
      where: { revision: number };
      data: Record<string, unknown>;
    }) {
      if (!record || record.revision !== where.revision) return { count: 0 };
      record = { ...record, ...data, revision: record.revision + 1 } as RouteRecord;
      return { count: 1 };
    },
    async update() {},
  };
  const tx = {
    appRoute,
    application: {
      async findMany() {
        return [];
      },
      async create({ data }: { data: { ownerId?: string } }) {
        ownerId = data.ownerId ?? null;
        return { id: randomUUID() };
      },
      async update({ data }: { data: { name: string } }) {
        assert.ok(record);
        record.application.name = data.name;
      },
    },
    nasAccount: {
      async count() {
        return 0;
      },
    },
    upstreamNetwork: {
      async findMany() {
        return [{ cidr: "10.71.0.0/16" }];
      },
    },
    role: {
      async count() {
        return 0;
      },
      async findMany() {
        return [];
      },
    },
    gatewayAgentReport: {
      async findMany() {
        return [];
      },
    },
    gatewayConfigVersion: {
      async findFirst() {
        return published;
      },
      async create({ data }: { data: { version: number; body: string; signature: string } }) {
        assert.equal(inTransaction, true);
        published = { ...data, createdAt: new Date() };
      },
    },
    auditEvent: {
      async create() {},
      async findMany() {
        return [];
      },
    },
  };
  const db = {
    ...tx,
    async $transaction(
      run: (db: typeof tx) => Promise<unknown>,
      options?: { isolationLevel: string },
    ) {
      if (options) assert.equal(options.isolationLevel, "Serializable");
      inTransaction = true;
      try {
        return await run(tx);
      } finally {
        inTransaction = false;
      }
    },
  } as unknown as Db;
  const app = new OpenAPIHono();
  registerAppRouteRoutes({
    app,
    db,
    config,
    origin: config.PUBLIC_ORIGIN,
    mailer: { async sendCode() {}, async sendNotice() {} },
    clearSessionCookie() {},
    authenticateRequest: async () =>
      role === null
        ? null
        : {
            user: {
              id: userId,
              username: "admin",
              email: "admin@hsulab.test",
              displayName: "Admin",
              status: "ACTIVE",
              emailVerifiedAt: new Date(),
              mfaRecoveryRequired: false,
              createdAt: new Date(),
              updatedAt: new Date(),
              nasTier: null,
              nasAccessUpdatedAt: null,
              showRecentApps: true,
            },
            roles: [role],
            sessionId: randomUUID(),
            method: "PASSKEY",
            verifiedAt: new Date(),
            recoveryRequired: false,
            via: "cookie",
          },
  });
  const call = async (path = "", body?: unknown, method = "POST") => {
    publishing = path === "/publish";
    try {
      return await app.request(`/api/v1/admin/app-routes${path}`, {
        method: body === undefined ? "GET" : method,
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } finally {
      publishing = false;
    }
  };
  return { call, published: () => published };
}

test("ingress input defaults only on creation; invalid modes and non-public WAN addresses fail", () => {
  assert.equal(appRouteInputSchema.parse(input).ingress, "INTERNAL");
  assert.deepEqual(updateAppRouteSchema.parse({ expectedRevision: 1 }), { expectedRevision: 1 });
  for (const ingress of [null, "TUNNEL", "wan", ""]) {
    assert.equal(appRouteInputSchema.safeParse({ ...input, ingress }).success, false);
    assert.equal(updateAppRouteSchema.safeParse({ expectedRevision: 1, ingress }).success, false);
  }
  assert.equal(readConfig(env).GATEWAY_WAN_ENABLED, false);
  assert.equal(
    readConfig({ ...env, GATEWAY_WAN_ADDRESS: "140.116.167.101" }).GATEWAY_WAN_ADDRESS,
    "140.116.167.101",
  );
  for (const address of [
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.0.1",
    "172.16.0.1",
    "192.168.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "example.test",
    "140.116.1.2:443",
  ])
    assert.throws(() => readConfig({ ...env, GATEWAY_WAN_ADDRESS: address }), address);
  assert.equal(
    readConfig({ ...env, GATEWAY_WAN_ADDRESS: "140.116.1.2" }).GATEWAY_WAN_ADDRESS,
    "140.116.1.2",
  );
});

test("old signed routes default INTERNAL; ingress changes are diffed and signature protected", () => {
  const body = canonicalJson(legacy);
  const accepted = acceptConfig(
    { version: 1, body, signature: signConfig(body, privateKey) },
    null,
    publicKey,
    undefined,
  );
  assert.ok("config" in accepted);
  assert.equal(accepted.config.routes[0]!.ingress, "INTERNAL");
  const next = structuredClone(accepted.config);
  next.routes[0]!.ingress = "WAN";
  const changes = gatewayChanges(accepted.config, next);
  assert.deepEqual(changes[0]!.details, [{ field: "ingress", from: "INTERNAL", to: "WAN" }]);
  assert.equal(
    gatewayConfigV1Schema.safeParse({
      ...legacy,
      routes: [{ ...legacy.routes[0], ingress: "TUNNEL" }],
    }).success,
    false,
  );
  const nextBody = canonicalJson(next);
  assert.deepEqual(
    acceptConfig(
      { version: 1, body: nextBody, signature: signConfig(body, privateKey) },
      null,
      publicKey,
      undefined,
      true,
    ),
    { refused: "bad_signature" },
  );
  const signed = { version: 1, body: nextBody, signature: signConfig(nextBody, privateKey) };
  // Without WAN here, only the WAN route is quarantined; the configuration is still applied.
  const withoutWan = acceptConfig(signed, null, publicKey, undefined);
  assert.ok("config" in withoutWan);
  assert.deepEqual(withoutWan.quarantined, [{ routeId: next.routes[0]!.id, code: "wan_disabled" }]);
  const withWan = acceptConfig(signed, null, publicKey, undefined, true);
  assert.ok("config" in withWan);
  assert.deepEqual(withWan.quarantined, []);
});

test("all routers stay on their exclusive ingress, including the reserved paths, on or off", () => {
  for (const ingress of ["INTERNAL", "WAN"] as const) {
    for (const enabled of [true, false]) {
      const config = parseGatewayConfig({
        ...legacy,
        routes: [{ ...legacy.routes[0], ingress, enabled }],
      });
      const rendered = renderTraefik(routingProjection(config), renderOptions);
      const routers = Object.values(rendered.http.routers);
      // One router for the app and one for `/_hsulab/`; switching off changes neither.
      assert.equal(routers.length, 2);
      for (const router of routers)
        assert.deepEqual((router as { entryPoints: string[] }).entryPoints, [
          ingress === "WAN" ? "apps-wan" : "websecure",
        ]);
    }
  }
});

test("WAN drafts retain CAS and omitted-field semantics while unavailable; publication gates all WAN routes", async () => {
  for (const enabled of [true, false]) {
    for (const extra of [
      {},
      { GATEWAY_WAN_ENABLED: "true" },
      { GATEWAY_WAN_ADDRESS: "140.116.1.2" },
    ]) {
      const h = harness(extra);
      const created = await h.call("", { ...input, ingress: "WAN", enabled });
      assert.equal(created.status, 200);
      const route = await created.json();
      assert.equal(route.ingress, "WAN");
      const updated = await h.call(
        `/${route.id}`,
        { name: "Renamed", expectedRevision: 1 },
        "PATCH",
      );
      assert.equal(updated.status, 200);
      assert.equal((await updated.json()).ingress, "WAN");
      assert.equal(
        (await h.call(`/${route.id}`, { ingress: "INTERNAL", expectedRevision: 1 }, "PATCH"))
          .status,
        409,
      );
      const response = await h.call("/publish", { expectedVersion: null });
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: "wan_ingress_not_configured" });
      assert.equal(h.published(), null);
      const overview = await (await h.call()).json();
      assert.equal(overview.wanConfigured, false);
      assert.equal(overview.wanAddress, extra.GATEWAY_WAN_ADDRESS ?? null);
    }
  }
});

test("configured WAN publishes signed ingress; INTERNAL publishes without WAN; admin and version guards remain", async () => {
  for (const ingress of ["WAN", "INTERNAL"]) {
    const h = harness(
      ingress === "WAN" ? { GATEWAY_WAN_ENABLED: "true", GATEWAY_WAN_ADDRESS: "140.116.1.2" } : {},
    );
    assert.equal((await h.call("", { ...input, ingress })).status, 200);
    assert.equal((await h.call("/publish", { expectedVersion: 99 })).status, 409);
    assert.equal(h.published(), null);
    assert.equal((await h.call("/publish", { expectedVersion: null })).status, 200);
    const published = h.published()!;
    const accepted = acceptConfig(published, null, publicKey, undefined, ingress === "WAN");
    assert.ok("config" in accepted);
    assert.equal(accepted.config.routes[0]!.ingress, ingress);
    assert.equal((await (await h.call()).json()).wanConfigured, ingress === "WAN");
  }
  for (const role of [null, "website:member"]) {
    const h = harness({}, role);
    assert.equal(
      (await h.call("", { ...input, ingress: "WAN" })).status,
      role === null ? 401 : 403,
    );
    assert.equal(
      (await h.call("/publish", { expectedVersion: null })).status,
      role === null ? 401 : 403,
    );
  }
  // Members draft their own routes; the first publication sets up the gateway, so it is admin's.
  const member = harness({}, "member");
  assert.equal((await member.call("", input)).status, 200);
  const first = await member.call("/publish", { expectedVersion: null });
  assert.equal(first.status, 409);
  assert.deepEqual(await first.json(), { error: "others_pending" });
  assert.equal((await (await member.call()).json()).othersPending, true);
  assert.equal(member.published(), null);
});

test("creation persists INTERNAL by default and changing ingress alone becomes a pending signed diff", async () => {
  const h = harness();
  const created = await h.call("", input);
  assert.equal(created.status, 200);
  const route = await created.json();
  assert.equal(route.ingress, "INTERNAL");
  assert.equal((await h.call("/publish", { expectedVersion: null })).status, 200);
  const response = await h.call(`/${route.id}`, { expectedRevision: 1, ingress: "WAN" }, "PATCH");
  assert.equal(response.status, 200);
  const updated = await response.json();
  assert.equal(updated.id, route.id);
  assert.equal(updated.applicationId, route.applicationId);
  assert.equal(updated.ingress, "WAN");
  assert.equal(updated.revision, 2);
  const overview = await (await h.call()).json();
  assert.deepEqual(overview.changes[0].fields, ["ingress"]);
  assert.deepEqual(overview.changes[0].details, [
    { field: "ingress", from: "INTERNAL", to: "WAN" },
  ]);
  const rejected = await h.call("/publish", { expectedVersion: 1 });
  assert.equal(rejected.status, 400);
  assert.equal(h.published()!.version, 1);
});

test("internal and WAN routes live under their own suffix and certificate wildcard", () => {
  const routes = [
    { ...legacy.routes[0], id: randomUUID(), host: "lab.int.hsulab.test", ingress: "INTERNAL" },
    { ...legacy.routes[0], id: randomUUID(), host: "site.apps.hsulab.test", ingress: "WAN" },
  ];
  const config = parseGatewayConfig({
    ...legacy,
    internalSuffix: "int.hsulab.test",
    routes,
  });
  assert.deepEqual(configProblems(config), []);
  const rendered = renderTraefik(routingProjection(config), renderOptions);
  for (const [name, router] of Object.entries(rendered.http.routers)) {
    const { entryPoints, tls } = router as {
      entryPoints: string[];
      tls: { domains: { main: string }[] };
    };
    const wan = name.includes(routes[1]!.id);
    assert.deepEqual(entryPoints, [wan ? "apps-wan" : "websecure"]);
    assert.deepEqual(tls.domains, [{ main: wan ? "*.apps.hsulab.test" : "*.int.hsulab.test" }]);
  }
  // A route under the other ingress's suffix is refused on both sides.
  const crossed = parseGatewayConfig({
    ...legacy,
    internalSuffix: "int.hsulab.test",
    routes: [{ ...routes[0], host: "lab.apps.hsulab.test" }],
  });
  assert.match(configProblems(crossed).join(), /host must be one label under int\.hsulab\.test/);
  // Without an internal suffix, older configurations keep a single shared suffix.
  const shared = parseGatewayConfig({
    ...legacy,
    routes: [{ ...routes[0], host: "lab.apps.hsulab.test" }],
  });
  assert.equal(shared.internalSuffix, undefined);
  assert.deepEqual(configProblems(shared), []);
});

test("an internal suffix moves only INTERNAL routes; the overview names both", async () => {
  const h = harness({
    APP_ROUTE_INTERNAL_SUFFIX: "int.hsulab.test",
    GATEWAY_WAN_ENABLED: "true",
    GATEWAY_WAN_ADDRESS: "140.116.1.2",
  });
  const internal = await (await h.call("", { ...input, hostnameLabel: "lab" })).json();
  assert.equal(internal.hostname, "lab.int.hsulab.test");
  const wan = await (await h.call("", { ...input, hostnameLabel: "site", ingress: "WAN" })).json();
  assert.equal(wan.hostname, "site.apps.hsulab.test");
});
