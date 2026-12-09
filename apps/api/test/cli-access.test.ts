import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { isRecentlyVerified } from "../src/http/context.ts";
import {
  cliResources,
  cliSessionLabel,
  portalResource,
  sanitizeDeviceName,
} from "../src/features/cli-access/client.ts";
import type { AccessTokenResolver } from "../src/features/cli-access/tokens.ts";
import { cliResourceServer } from "../src/features/cli-access/tokens.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { deviceLabel } from "../src/lib/device.ts";
import { sessionCookieName } from "../src/lib/security.ts";

const base = {
  DATABASE_URL: "postgresql://localhost:5432/portal_test",
  PUBLIC_ORIGIN: "https://portal.hsulab.test",
  OTP_SECRET: "01234567890123456789012345678901",
};
const config = readConfig({ ...base, WEBSITE_API_RESOURCE: "https://hsulab.test/api" });
const mailer = { async sendCode() {}, async sendNotice() {} };
const userId = "11111111-2222-4333-8444-555555555555";
const sessionId = "66666666-7777-4888-9999-000000000000";

/** Only `session.findUnique` by id or token hash is reached by the routes under test. */
function fakeDb(found: { recoveryOnly?: boolean } = {}) {
  const session = {
    id: sessionId,
    userId,
    tokenHash: "x",
    authMethod: "PASSKEY",
    recoveryOnly: found.recoveryOnly ?? false,
    userAgent: "HsuLab CLI (test)",
    ipAddress: null,
    // Approved by a browser sign-in verified eleven minutes ago: not recent.
    verifiedAt: new Date(Date.now() - 660_000),
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    createdAt: new Date(),
    user: {
      id: userId,
      username: "cli-user",
      email: "cli@hsulab.test",
      displayName: "CLI User",
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      mfaRecoveryRequired: false,
      nasTier: null,
      workspaceTabs: [],
      consoleTabs: [],
      roles: [{ role: { key: "member" } }],
    },
  };
  return { session: { findUnique: async () => session } } as unknown as Db;
}

function api(options: { resolver?: AccessTokenResolver; db?: Db } = {}) {
  return createApp({
    db: options.db ?? fakeDb(),
    config,
    mailer,
    ...(options.resolver && { accessTokens: options.resolver }),
  });
}
const valid: AccessTokenResolver = async (value) =>
  value === "good" ? { sessionId, userId } : null;
const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=browser-session`;

test("device names are printable, single-line and at most 64 characters", () => {
  assert.equal(sanitizeDeviceName("  build\u0007‮ box \n two "), "build box two");
  assert.equal(sanitizeDeviceName("x".repeat(80))?.length, 64);
  assert.equal(sanitizeDeviceName("\u0000​"), null);
  assert.equal(sanitizeDeviceName(42), null);
  assert.equal(cliSessionLabel("laptop"), "HsuLab CLI (laptop)");
  assert.equal(cliSessionLabel(undefined), "HsuLab CLI");
  assert.equal(deviceLabel("HsuLab CLI (laptop)"), "HsuLab CLI (laptop)");
  assert.equal(deviceLabel("Mozilla/5.0 (Macintosh) Safari/605.1"), "Safari · macOS");
});

test("resource servers exist only for the CLI and the configured APIs", () => {
  assert.equal(portalResource(config), "https://portal.hsulab.test/api");
  assert.deepEqual(cliResources(config), [
    "https://portal.hsulab.test/api",
    "https://hsulab.test/api",
  ]);
  assert.deepEqual(cliResourceServer(config, "https://hsulab.test/api", "hsulab-cli"), {
    scope: "",
    audience: "https://hsulab.test/api",
    accessTokenTTL: 300,
    accessTokenFormat: "opaque",
  });
  assert.equal(cliResourceServer(config, "https://hsulab.test/api", "lab-website"), null);
  assert.equal(cliResourceServer(config, "https://evil.test/api", "hsulab-cli"), null);
  const portalOnly = readConfig(base);
  assert.deepEqual(cliResources(portalOnly), ["https://portal.hsulab.test/api"]);
  assert.equal(cliResourceServer(portalOnly, "https://hsulab.test/api", "hsulab-cli"), null);
  for (const bad of [
    "http://hsulab.test/api",
    "https://hsulab.test/",
    "https://hsulab.test/api/",
    "https://hsulab.test/api?x=1",
    "https://user:pass@hsulab.test/api",
  ])
    assert.throws(() => readConfig({ ...base, WEBSITE_API_RESOURCE: bad }), bad);
});

test("the CLI bootstrap document needs no sign-in", async () => {
  const response = await api().request("/api/v1/cli/config");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    issuer: null,
    clientId: "hsulab-cli",
    portalResource: "https://portal.hsulab.test/api",
    websiteResource: "https://hsulab.test/api",
    websiteApiBase: "https://hsulab.test/api/v1",
  });
});

test("Bearer alone authenticates when present; invalid tokens get invalid_token", async () => {
  for (const app of [api({ resolver: valid }), api()]) {
    const response = await app.request("/api/v1/me", {
      headers: { authorization: "Bearer nope", cookie },
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "invalid_token" });
    assert.equal(response.headers.get("www-authenticate"), 'Bearer error="invalid_token"');
  }
  const empty = await api({ resolver: valid }).request("/api/v1/me", {
    headers: { authorization: "Bearer" },
  });
  assert.equal(empty.status, 401);
  const me = await api({ resolver: valid }).request("/api/v1/me", {
    headers: { authorization: "Bearer good" },
  });
  assert.equal(me.status, 200);
  assert.deepEqual(((await me.json()) as { roles: string[] }).roles, ["member"]);
  const mismatch: AccessTokenResolver = async () => ({ sessionId, userId: crypto.randomUUID() });
  const other = await api({ resolver: mismatch }).request("/api/v1/me", {
    headers: { authorization: "Bearer good" },
  });
  assert.equal(other.status, 401);
});

test("CLI sessions get the browser's ten-minute recent-verification window", () => {
  const now = Date.now();
  for (const via of ["cookie", "bearer"] as const) {
    assert.equal(isRecentlyVerified({ via, verifiedAt: new Date(now - 60_000) }), true);
    assert.equal(isRecentlyVerified({ via, verifiedAt: new Date(now - 601_000) }), false);
  }
});

test("Origin is skipped only with Bearer; a stale CLI session is not recent", async () => {
  const body = JSON.stringify({ username: "renamed", expectedUsername: "cli-user" });
  const headers = { "content-type": "application/json" };
  const viaBearer = await api({ resolver: valid }).request("/api/v1/me/username", {
    method: "POST",
    headers: { ...headers, authorization: "Bearer good" },
    body,
  });
  assert.equal(viaBearer.status, 403);
  assert.deepEqual(await viaBearer.json(), { error: "recent_login_required" });
  const viaCookie = await api({ resolver: valid }).request("/api/v1/me/username", {
    method: "POST",
    headers: { ...headers, cookie },
    body,
  });
  assert.deepEqual(await viaCookie.json(), { error: "invalid_origin" });
});

test("sign-in, sign-out and re-verification routes refuse Bearer", async () => {
  for (const [method, path] of [
    ["POST", "/api/v1/auth/logout"],
    ["POST", "/api/v1/auth/email/start"],
    ["GET", "/api/v1/me/reauth"],
    ["POST", "/api/v1/me/reauth/email/start"],
  ] as const) {
    const response = await api({ resolver: valid }).request(path, {
      method,
      headers: { authorization: "Bearer good", cookie },
    });
    assert.equal(response.status, 401, path);
    assert.deepEqual(await response.json(), { error: "bearer_not_allowed" });
  }
});
