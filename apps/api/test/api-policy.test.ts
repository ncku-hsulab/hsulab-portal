import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { uniform429 } from "../src/http/api-guard.ts";
import { portalDocument } from "../src/http/openapi-doc.ts";
import {
  ANNOUNCEMENT_POLICIES,
  describeLimit,
  RAW_ROUTE_POLICIES,
  LIMITS,
  POLICIES,
  policyFor,
  TAGS,
} from "../src/lib/api-policy.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { memoryLimiter } from "../src/lib/rate-limit.ts";
import { generateKeyPairSync } from "node:crypto";

// Gateway signing on, so the routes registered only with it (the agent stream) are enumerated too.
const config = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/portal_test",
  PUBLIC_ORIGIN: "http://127.0.0.1:3000",
  OTP_SECRET: "01234567890123456789012345678901",
  GATEWAY_AGENT_TOKEN: "a".repeat(48),
  GATEWAY_CONFIG_SIGNING_KEY: generateKeyPairSync("ed25519")
    .privateKey.export({ format: "der", type: "pkcs8" })
    .toString("base64"),
});
const app = createApp({
  db: createDb(config.DATABASE_URL),
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
});
const METHODS = ["get", "post", "put", "patch", "delete"];
type Doc = {
  paths: Record<
    string,
    Record<string, { tags?: string[]; security?: unknown[]; responses?: Record<string, unknown> }>
  >;
  tags: { name: string }[];
  components: { schemas?: Record<string, unknown> };
};
const operations = (doc: Doc) =>
  Object.entries(doc.paths).flatMap(([path, item]) =>
    METHODS.filter((method) => item[method]).map((method) => ({
      key: `${method.toUpperCase()} ${path}`,
      operation: item[method]!,
    })),
  );

test("every operation has a policy, and every policy an operation", () => {
  const full = portalDocument(app, "http://127.0.0.1:3000", false) as unknown as Doc;
  const keys = new Set(operations(full).map(({ key }) => key));
  const missing = [...keys].filter((key) => !POLICIES[key]);
  assert.deepEqual(missing, [], "add these to lib/api-policy.ts");
  const stale = Object.keys(POLICIES).filter(
    (key) => !keys.has(key) && !(key in ANNOUNCEMENT_POLICIES) && !(key in RAW_ROUTE_POLICIES),
  );
  assert.deepEqual(stale, [], "these policies name no operation");
});

/** Middleware (app.use), which Hono lists as ALL routes too: not endpoints of their own. */
const MIDDLEWARE = new Set(["/api/v1/*", "/api/v1/me/*", "*", "/*"]);
/** Methods an app.all handler is declared for, one policy each. */
const ALL_METHODS = ["GET", "POST", "PATCH", "DELETE"];

/** Every route the app registered, OpenAPI or plain, as "METHOD /path" with `{param}` placeholders. */
const registered = () =>
  new Set(
    app.routes
      .filter((route) => !(route.method === "ALL" && MIDDLEWARE.has(route.path)))
      .flatMap((route) => {
        const path = route.path.replace(/:([A-Za-z_]+)(?:\{[^}]*\})?/g, "{$1}");
        return route.method === "ALL"
          ? ALL_METHODS.map((method) => `${method} ${path}`)
          : [`${route.method} ${path}`];
      }),
  );

test("every /api/v1 route declares who may call it, and every declaration names a route", () => {
  const routes = [...registered()].filter((key) => key.split(" ")[1]!.startsWith("/api/v1/"));
  assert.ok(routes.length > 250, `found only ${routes.length} routes`);
  const undeclared = routes.filter((key) => {
    const [method, path] = key.split(" ") as [string, string];
    const sample = path.replace(/\{[^}]+\}/g, "x").replace(/\*$/, "x/y");
    const matched = policyFor(method, sample);
    return !matched || matched.key !== key || matched.policy.callers.length === 0;
  });
  assert.deepEqual(undeclared, [], "declare these in lib/api-policy.ts (the guard refuses them)");
  const all = registered();
  const stale = Object.keys(POLICIES).filter((key) => !all.has(key));
  assert.deepEqual(stale, [], "these policies name no route");
});

test("paging through WAF events never consumes the administrator write budget", () => {
  const path = "/api/v1/admin/status/waf";
  const read = policyFor("GET", path + "/events")!.policy;
  assert.deepEqual(read.callers, ["browser"]);
  assert.deepEqual(read.limits ?? [], []);
  assert.deepEqual(policyFor("POST", path)!.policy.limits, ["adminNotice"]);
});

test("the API guard refuses a route with no declaration before its handler runs", async () => {
  const local = createApp({
    db: createDb(config.DATABASE_URL),
    config,
    mailer: { async sendCode() {}, async sendNotice() {} },
  });
  let ran = false;
  local.get("/api/v1/undeclared-for-test", (c) => {
    ran = true;
    return c.json({ ok: true });
  });
  const response = await local.request("/api/v1/undeclared-for-test");
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not_found" });
  assert.equal(ran, false);
});

test("the public document hides internal operations and lists categories in order", () => {
  const doc = portalDocument(app, "http://127.0.0.1:3000", true) as unknown as Doc;
  const keys = operations(doc).map(({ key }) => key);
  for (const hidden of [
    "POST /api/v1/auth/passkey/verify",
    "POST /api/v1/internal/alerts",
    "GET /api/v1/gateway-agent/config",
    "POST /api/v1/connect-bridge/notify",
    "POST /api/v1/notifications/act",
  ])
    assert.ok(!keys.includes(hidden), hidden);
  assert.ok(keys.includes("GET /api/v1/me"));
  // The CLI calls these before it has a token; it vendors its contract from this document.
  for (const cli of ["GET /api/v1/cli/config", "POST /api/v1/cli/automation/challenge"])
    assert.ok(keys.includes(cli), cli);
  const order = TAGS.map((tag) => tag.name as string);
  const listed = doc.tags.map((tag) => tag.name);
  assert.ok(!listed.includes("內部"));
  assert.deepEqual(
    listed,
    order.filter((name) => listed.includes(name)),
    "tags follow the policy order",
  );
  for (const { key, operation } of operations(doc)) {
    assert.equal(operation.tags?.length, 1, key);
    if (POLICIES[key]?.limits?.length)
      assert.ok(operation.responses?.["429"], `${key} documents 429`);
    assert.ok(operation.security?.length, `${key} says how to call it`);
  }
  // Schemas only internal operations use are gone.
  assert.ok(!JSON.stringify(doc).includes("PasskeyLoginVerify"));
});

test("the served document is the public one", async () => {
  const response = await app.request("/api/openapi.json");
  assert.equal(response.status, 200);
  const doc = (await response.json()) as Doc;
  assert.ok(!doc.paths["/api/v1/auth/passkey/verify"]);
  assert.ok(doc.paths["/api/v1/me"]);
});

test("API tokens never reach sign-in methods, secrets, tokens or administration", () => {
  const sensitive =
    /\/(?:auth|reauth|passkeys|mfa|email|identities|username|sessions\/|nas|connect-token|access-tokens|api-tokens|service-tokens|sso|push-subscriptions|notification-preferences)(?:\/|$)|\/admin\/(?:users|roles|audit|security|sync|status|mailboxes|automation|connect-bridge|nas)/;
  for (const [key, policy] of Object.entries(POLICIES)) {
    if (!policy.callers.includes("api_token")) continue;
    assert.ok(policy.scope, `${key} accepts tokens without a scope`);
    assert.ok(!sensitive.test(key), `${key} must not accept API tokens`);
  }
});

test("policy lookup prefers literal paths and reads parameters", () => {
  assert.equal(
    policyFor("GET", "/api/v1/admin/app-routes/sync")?.key,
    "GET /api/v1/admin/app-routes/sync",
  );
  const guests = policyFor("POST", "/api/v1/admin/app-routes/abc/guests");
  assert.equal(guests?.key, "POST /api/v1/admin/app-routes/{id}/guests");
  assert.deepEqual(guests?.params, { id: "abc" });
  assert.equal(policyFor("HEAD", "/api/v1/me")?.key, "GET /api/v1/me");
  assert.equal(policyFor("GET", "/api/v1/nope"), null);
});

test("limits read as Chinese sentences", () => {
  assert.equal(describeLimit(LIMITS.guestInvite), "每小時 20 次（每人）");
  assert.equal(describeLimit(LIMITS.announcementMemberDay), "每天 5 次（每人）");
  assert.equal(describeLimit(LIMITS.emailStart), "每 10 分鐘 30 次（每個來源 IP）");
});

test("the memory limiter keeps a fixed window per subject and stays bounded", () => {
  const take = memoryLimiter(3);
  const rule = { name: "t", limit: 2, windowMs: 10_000 };
  assert.equal(take(rule, "a", 0).limited, false);
  assert.equal(take(rule, "a", 1).limited, false);
  const third = take(rule, "a", 2_000);
  assert.equal(third.limited, true);
  assert.equal(third.retryAfter, 8);
  assert.equal(take(rule, "a", 10_000).limited, false, "a new window");
  for (const subject of ["b", "c", "d", "e"]) take(rule, subject, 10_500);
  assert.equal(take(rule, "b", 10_600).count, 1, "the oldest is forgotten when full");
});

test("every 429 gets Retry-After and retryAfter, keeping the feature's code", async () => {
  const plain = await uniform429(
    new Response(JSON.stringify({ error: "mail_unavailable" }), { status: 429 }),
  );
  assert.equal(plain.headers.get("retry-after"), "60");
  assert.deepEqual(await plain.json(), { error: "mail_unavailable", retryAfter: 60 });
  const timed = await uniform429(
    new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { "Retry-After": "5" },
    }),
  );
  assert.deepEqual(await timed.json(), { error: "rate_limited", retryAfter: 5 });
});

test("API tokens are refused where no scope is listed, before any lookup", async () => {
  // No database here: a token on an operation that never takes tokens must still fail closed.
  const response = await app.request("/api/v1/me/passkeys", {
    headers: { authorization: "Bearer hsp_x" },
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "api_token_not_allowed" });
});
