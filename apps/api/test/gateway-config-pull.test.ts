import assert from "node:assert/strict";
import { unusedProtection } from "./fake-protection.ts";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { registerAppRouteRoutes } from "../src/features/app-routes/routes.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";

const token = "test-only-agent-token".padEnd(40, "x");

function harness(latest: { version: number; body: string; signature: string } | null) {
  const app = new OpenAPIHono();
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost:5432/unused_test",
    PUBLIC_ORIGIN: "http://localhost:5173",
    OTP_SECRET: "test-only".padEnd(32, "x"),
    GATEWAY_AGENT_TOKEN: token,
  });
  registerAppRouteRoutes({
    app,
    config,
    db: { gatewayConfigVersion: { findFirst: async () => latest } } as unknown as Db,
    origin: config.PUBLIC_ORIGIN,
    authenticateRequest: async () => null,
    clearSessionCookie() {},
    protection: unusedProtection,
    mailer: { async sendCode() {}, async sendNotice() {} },
  });
  return (query = "", bearer = token) =>
    app.request(`/api/v1/gateway-agent/config${query}`, {
      headers: { authorization: `Bearer ${bearer}` },
    });
}

test("config pull answers 204 only when `after` is exactly the latest version", async () => {
  const latest = { version: 7, body: '{"version":7}', signature: "fixture-signature" };
  const pull = harness(latest);
  assert.equal((await pull("?after=7", "wrong-token".padEnd(40, "y"))).status, 401);
  assert.equal((await pull("?after=x", "wrong-token".padEnd(40, "y"))).status, 401);
  assert.equal((await pull("?after=7")).status, 204, "unchanged");
  for (const query of ["", "?after=6", "?after=8", "?after=-1", "?after=7.0", "?after=abc"]) {
    const response = await pull(query);
    assert.equal(response.status, 200, `full signed copy for ${query || "no after"}`);
    assert.deepEqual(await response.json(), latest);
  }
});

test("config pull still answers 204 when nothing is published", async () => {
  const pull = harness(null);
  assert.equal((await pull()).status, 204);
  assert.equal((await pull("?after=3")).status, 204);
});
