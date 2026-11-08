import assert from "node:assert/strict";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Db } from "../src/lib/db.ts";
import { readConfig } from "../src/lib/config.ts";
import { registerAppRouteRoutes } from "../src/features/app-routes/routes.ts";
import {
  checkRouteInput,
  desiredConfig,
  nextConfig,
  type RouteInput,
} from "../src/features/app-routes/store.ts";

const db = {
  upstreamNetwork: {
    async findMany() {
      return [];
    },
  },
  appRoute: {
    async findMany() {
      return [];
    },
  },
  role: {
    async count() {
      return 0;
    },
  },
} as unknown as Db;
const input: RouteInput = {
  name: "Example",
  hostnameLabel: "example",
  upstream: { scheme: "http", host: "8.8.8.8", port: 80, insecure: false },
  enabled: false,
  access: "PUBLIC",
  accessRoles: [],
  directoryRoles: [],
  listed: false,
  sourceAllowlist: [],
};
const options = {
  suffix: "apps.hsulab.test",
  portalHost: "portal.hsulab.test",
  blocked: "10.70.50.2/32",
};

test("server input validation allows unregistered IPs only in the enabled mode, retaining all denials", async () => {
  for (const host of ["8.8.8.8", "10.71.0.5", "2001:4860:4860::8888", "fd12:3456::5"]) {
    for (const access of ["PUBLIC", "SSO"] as const) {
      const route = { ...input, access, upstream: { ...input.upstream, host } };
      assert.deepEqual(await checkRouteInput(db, route, options), {
        problem: "network_not_approved",
      });
      assert.deepEqual(await checkRouteInput(db, route, { ...options, allowAnyUpstream: true }), {
        sourceAllowlist: [],
      });
    }
  }
  for (const allowAnyUpstream of [false, true]) {
    for (const host of [
      "127.0.0.1",
      "169.254.169.254",
      "fd20:ce::254",
      "224.0.0.1",
      "10.43.0.1",
      "10.70.50.1",
      "10.70.50.100",
      "10.70.50.2",
      "::1",
      "ff02::1",
    ])
      assert.deepEqual(
        await checkRouteInput(
          db,
          { ...input, upstream: { ...input.upstream, host } },
          { ...options, allowAnyUpstream },
        ),
        { problem: "blocked_target" },
      );
    assert.deepEqual(
      await checkRouteInput(
        db,
        { ...input, upstream: { ...input.upstream, host: "example.test" } },
        { ...options, allowAnyUpstream },
      ),
      { problem: "not_ip" },
    );
  }
});

test("server allows ordinary Pod/Service IPs in any-mode, preserving restricted cluster denial", async () => {
  for (const host of ["10.42.1.2", "10.43.4.5"]) {
    const route = { ...input, upstream: { ...input.upstream, host } };
    assert.deepEqual(await checkRouteInput(db, route, options), { problem: "blocked_target" });
    assert.deepEqual(await checkRouteInput(db, route, { ...options, allowAnyUpstream: true }), {
      sourceAllowlist: [],
    });
  }
});

test("publication carries the deployment policy in the exact validated body", async () => {
  assert.equal((await desiredConfig(db, options.suffix)).allowAnyUpstream, false);
  const desired = await desiredConfig(db, options.suffix, true);
  const body = nextConfig(desired, 1, options.blocked);
  assert.equal(body.allowAnyUpstream, true);
  assert.deepEqual(body.networks, []);
});

test("overview exposes the deployment policy and policy-only pending change without claiming activation", async () => {
  const overviewDb = {
    ...db,
    role: {
      async findMany() {
        return [];
      },
    },
    gatewayConfigVersion: {
      async findFirst() {
        return null;
      },
    },
    gatewayAgentReport: {
      async findMany() {
        return [];
      },
    },
  } as unknown as Db;
  for (const enabled of [false, true]) {
    const app = new OpenAPIHono();
    const config = readConfig({
      DATABASE_URL: "postgresql://localhost:5432/unused_test",
      PUBLIC_ORIGIN: "http://localhost:5173",
      OTP_SECRET: "test-only".padEnd(32, "x"),
      APP_ROUTE_SUFFIX: "apps.hsulab.test",
      GATEWAY_ALLOW_ANY_UPSTREAM: String(enabled),
    });
    registerAppRouteRoutes({
      app,
      db: overviewDb,
      config,
      origin: config.PUBLIC_ORIGIN,
      mailer: { async sendCode() {}, async sendNotice() {} },
      clearSessionCookie() {},
      authenticate: async () => ({
        user: {
          id: crypto.randomUUID(),
          username: "admin",
          email: "test@hsulab.test",
          displayName: "Admin",
          status: "ACTIVE",
          emailVerifiedAt: new Date(),
          mfaRecoveryRequired: false,
          createdAt: new Date(),
          updatedAt: new Date(),
          nasTier: null,
          nasAccessUpdatedAt: null,
        },
        roles: ["admin"],
        sessionId: crypto.randomUUID(),
        method: "PASSKEY",
        verifiedAt: new Date(),
        recoveryRequired: false,
      }),
    });
    const response = await app.request("/api/v1/admin/app-routes");
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.allowAnyUpstream, enabled);
    assert.equal(result.upstreamPolicyChanged, enabled);
    assert.equal(result.configured, false, "no signing key or agent token supplied");
    assert.deepEqual(result.networks, []);
  }
});
