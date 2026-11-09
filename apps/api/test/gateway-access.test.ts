import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  AccessIndex,
  checkAccess,
  digestHex,
  TokenLimiter,
  type AccessState,
  type CheckRequest,
} from "../src/features/app-routes/gateway-access.ts";
import type { GatewayConfig } from "../src/features/app-routes/gateway-config.ts";

test("memory access enforces roles, expiry, revocation, limits and credential isolation", () => {
  const routeId = randomUUID(),
    userId = randomUUID(),
    ruleId = randomUUID(),
    tokenId = randomUUID();
  const token = `hsl_${"a".repeat(43)}`,
    now = Date.now();
  const config: GatewayConfig = {
    format: 1,
    allowAnyUpstream: false,
    version: 1,
    issuedAt: new Date(now).toISOString(),
    suffix: "apps.hsulab.test",
    networks: ["10.70.0.0/16"],
    routes: [
      {
        id: routeId,
        host: "lab.apps.hsulab.test",
        ingress: "INTERNAL",
        enabled: true,
        access: "SSO_ROLES",
        sourceAllowlist: [],
        tokenHeader: null,
        upstream: { scheme: "http", host: "10.70.0.46", port: 5000, insecure: false },
        rules: [{ id: ruleId, prefix: "/api", methods: [], mode: "SSO_OR_TOKEN" }],
      },
    ],
  };
  const state: AccessState = {
    format: 1,
    generation: 1,
    issuedAt: config.issuedAt,
    users: [{ id: userId, username: "member", email: "member@hsulab.test", roles: ["member"] }],
    sessions: [
      { hash: digestHex("session"), user: userId, route: routeId, expiresAt: now + 60_000 },
    ],
    routes: [{ id: routeId, roles: ["member"] }],
    tokens: [
      {
        id: tokenId,
        hash: digestHex(token),
        owner: userId,
        routes: [routeId],
        rateLimit: 1,
        expiresAt: now + 60_000,
      },
    ],
  };
  const index = new AccessIndex(state),
    limiter = new TokenLimiter();
  let headers: Record<string, string> = {
    cookie: "__Host-hsulab_gw=session; app=keep",
    "x-auth-request-user": "forged",
  };
  const request: CheckRequest = {
    routeId,
    ruleKey: "default",
    method: "GET",
    proto: "https",
    host: "lab.apps.hsulab.test",
    uri: "/",
    accept: "application/json",
    headers: (name) => headers[name],
  };
  const options = {
    portalOrigin: "https://portal.hsulab.test",
    now,
    newState: () => "s".repeat(43),
  };
  const check = () => checkAccess(config, index, limiter, request, options);
  assert.equal(checkAccess(config, null, limiter, request, options).status, 503);
  assert.equal(check().status, 200);
  assert.equal(check().headers.cookie, "app=keep");
  assert.equal(check().headers["x-auth-request-user"], userId);
  index.users.delete(userId);
  assert.equal(check().status, 401);
  index.users.set(userId, { ...state.users[0]!, roles: [] });
  assert.equal(check().status, 403);
  index.users.set(userId, state.users[0]!);
  options.now = now + 60_001;
  assert.equal(check().status, 401);
  options.now = now;
  request.ruleKey = ruleId;
  headers = { authorization: `Bearer ${token}` };
  options.now = now + 60_001;
  assert.equal(check().status, 401, "token expiry still applies before the cache deadline");
  options.now = now;
  assert.equal(check().status, 200);
  assert.equal(check().status, 429);
  index.tokens.delete(digestHex(token));
  assert.equal(check().status, 401);
  config.routes[0]!.access = "PUBLIC";
  request.ruleKey = "default";
  headers.cookie = "__Host-hsulab_gw=session; app=keep";
  assert.equal(check().status, 200);
  assert.equal(check().headers.authorization, undefined);
  assert.equal(check().headers.cookie, "app=keep");
  assert.equal(check().headers["x-auth-request-user"], undefined);
  for (const uri of [
    "/public/../admin",
    "/public%2fadmin",
    "/%252e%252e/admin",
    "/public//admin",
    "/public\\admin",
  ]) {
    request.uri = uri;
    assert.equal(check().status, 400, uri);
  }
});

test("protected checks fail closed at 300 seconds; public routes and rules still strip credentials and serve", () => {
  const now = Date.now(),
    routeId = randomUUID(),
    ruleId = randomUUID(),
    tokenId = randomUUID();
  const token = `hsl_${"b".repeat(43)}`;
  const config: GatewayConfig = {
    format: 1,
    allowAnyUpstream: false,
    version: 1,
    issuedAt: new Date(now).toISOString(),
    suffix: "apps.hsulab.test",
    networks: ["10.70.0.0/16"],
    routes: [
      {
        id: routeId,
        host: "lab.apps.hsulab.test",
        ingress: "INTERNAL",
        enabled: true,
        access: "SSO",
        sourceAllowlist: [],
        tokenHeader: null,
        upstream: { scheme: "http", host: "10.70.0.46", port: 5000, insecure: false },
        rules: [{ id: ruleId, prefix: "/api", methods: [], mode: "TOKEN" }],
      },
    ],
  };
  const state: AccessState = {
    format: 1,
    generation: 1,
    issuedAt: config.issuedAt,
    users: [],
    sessions: [],
    routes: [{ id: routeId, roles: null }],
    tokens: [
      {
        id: tokenId,
        hash: digestHex(token),
        owner: null,
        routes: [routeId],
        rateLimit: null,
        expiresAt: null,
      },
    ],
  };
  const index = new AccessIndex(state),
    limiter = new TokenLimiter();
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    cookie: "__Host-hsulab_gw=private; app=keep",
    "x-auth-request-user": "forged",
  };
  const request: CheckRequest = {
    routeId,
    ruleKey: ruleId,
    method: "GET",
    proto: "https",
    host: config.routes[0]!.host,
    uri: "/api",
    accept: "application/json",
    headers: (name) => headers[name],
  };
  const options = {
    portalOrigin: "https://portal.hsulab.test",
    now: now + 299_999,
    newState: () => "state",
  };
  assert.equal(
    checkAccess(config, index, limiter, request, options).status,
    200,
    "non-expiring token before limit",
  );
  options.now = now + 300_000;
  for (const mode of ["TOKEN", "SSO_OR_TOKEN", "SSO"] as const) {
    config.routes[0]!.rules[0]!.mode = mode;
    const result = checkAccess(config, index, limiter, request, options);
    assert.equal(result.status, 503, mode);
    assert.equal(JSON.parse(result.body!).error, "access_state_stale");
  }
  request.ruleKey = "default";
  assert.equal(checkAccess(config, index, limiter, request, options).status, 503);
  config.routes[0]!.access = "PUBLIC";
  for (const cached of [index, null]) {
    const result = checkAccess(config, cached, limiter, request, options);
    assert.equal(result.status, 200);
    assert.equal(result.headers.cookie, "app=keep");
    assert.equal(result.headers.authorization, undefined);
    assert.equal(result.headers["x-auth-request-user"], undefined);
  }
  config.routes[0]!.access = "SSO";
  config.routes[0]!.rules[0]!.mode = "PUBLIC";
  request.ruleKey = ruleId;
  assert.equal(
    checkAccess(config, null, limiter, request, options).status,
    200,
    "public path rule without auth state",
  );
  assert.equal(index.fresh(now - 1), false, "future timestamps fail closed");
});
