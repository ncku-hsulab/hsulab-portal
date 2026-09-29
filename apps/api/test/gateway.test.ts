import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { SignJWT, jwtVerify } from "jose";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionDigest } from "../src/lib/security.ts";

test("gateway exchanges a single-use code for an app-audience cookie", async () => {
  const userId = "00000000-0000-4000-8000-000000000001";
  const appId = "00000000-0000-4000-8000-000000000002";
  const sessionId = "00000000-0000-4000-8000-000000000003";
  const portalToken = "portal-session-token";
  const sessionExpiresAt = new Date(Date.now() + 60_000);
  let revokedAt: Date | null = null;
  let userStatus = "ACTIVE";
  let userRoles = [{ role: { key: "member" } }];
  const route = {
    id: appId,
    slug: "research-app",
    name: "Research",
    url: "http://127.0.0.1:4000/",
    type: "FORWARD_AUTH",
    enabled: true,
    roles: [{ role: { key: "member" } }],
  };
  type CodeRow = {
    codeHash: string;
    stateHash: string;
    appId: string;
    userId: string;
    sessionId: string | null;
    returnUrl: string;
    expiresAt: Date;
    consumedAt: Date | null;
  };
  const codes = new Map<string, CodeRow>();
  const db = {
    application: {
      async findMany() {
        return [route];
      },
      async findUnique() {
        return route;
      },
    },
    session: {
      async findUnique({ where }: { where: { tokenHash?: string; id?: string } }) {
        return where.tokenHash === sessionDigest(portalToken) || where.id === sessionId
          ? {
              id: sessionId,
              userId,
              revokedAt,
              expiresAt: sessionExpiresAt,
              user: { status: userStatus, roles: userRoles },
            }
          : null;
      },
    },
    gatewayCode: {
      async create({ data }: { data: Omit<CodeRow, "consumedAt"> }) {
        codes.set(data.codeHash, { ...data, consumedAt: null });
      },
      async findUnique({ where }: { where: { codeHash: string } }) {
        const code = codes.get(where.codeHash);
        return code
          ? {
              ...code,
              app: route,
              user: { status: "ACTIVE", roles: userRoles },
              session: code.sessionId ? { userId, revokedAt, expiresAt: sessionExpiresAt } : null,
            }
          : null;
      },
      async updateMany({ where }: { where: { codeHash: string } }) {
        const code = codes.get(where.codeHash);
        if (!code || code.consumedAt) return { count: 0 };
        code.consumedAt = new Date();
        return { count: 1 };
      },
    },
  } as unknown as Db;
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost:5432/portal_test",
    PUBLIC_ORIGIN: "http://127.0.0.1:3000",
    OTP_SECRET: randomBytes(32).toString("hex"),
    FORWARD_AUTH_SECRET: randomBytes(32).toString("hex"),
    GATEWAY_TOKEN_KEY: randomBytes(32).toString("base64"),
  });
  const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
  const forwardHeaders = {
    "x-hsulab-proxy-secret": config.FORWARD_AUTH_SECRET ?? "",
    "x-forwarded-proto": "http",
    "x-forwarded-host": "127.0.0.1:4000",
    "x-forwarded-uri": "/private",
    "x-forwarded-method": "GET",
    accept: "text/html",
  };
  async function issueCode() {
    const initial = await app.request("/api/v1/forward-auth", { headers: forwardHeaders });
    assert.equal(initial.status, 302);
    const stateCookie = initial.headers.get("set-cookie")?.split(";")[0];
    assert.ok(stateCookie);
    const authorize = new URL(initial.headers.get("location") ?? "");
    const portal = await app.request(`${authorize.pathname}${authorize.search}`, {
      headers: { cookie: `hsulab_session_dev=${portalToken}` },
    });
    assert.equal(portal.status, 303);
    return { callbackUrl: new URL(portal.headers.get("location") ?? ""), stateCookie };
  }
  const { callbackUrl, stateCookie } = await issueCode();
  const callback = await app.request(`${callbackUrl.pathname}${callbackUrl.search}`, {
    headers: { cookie: stateCookie, host: "127.0.0.1:4000" },
  });
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get("cache-control"), "no-store");
  const gatewayCookie = callback.headers.get("set-cookie")?.split(";")[0];
  assert.ok(gatewayCookie);
  assert.match(callback.headers.get("set-cookie") ?? "", /Max-Age=(?:[1-5]?\d|60)(?:;|$)/);
  const verified = await jwtVerify(
    gatewayCookie.split("=")[1] ?? "",
    Buffer.from(config.GATEWAY_TOKEN_KEY ?? "", "base64"),
    { issuer: config.PUBLIC_ORIGIN, audience: appId, algorithms: ["HS256"] },
  );
  assert.ok((verified.payload.exp ?? Infinity) <= Math.floor(sessionExpiresAt.getTime() / 1000));
  const allowed = await app.request("/api/v1/forward-auth", {
    headers: { ...forwardHeaders, cookie: gatewayCookie },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get("x-auth-request-user"), userId);
  const apiHeaders = { ...forwardHeaders, "x-forwarded-method": "POST" };
  const legacyToken = await new SignJWT({ app_id: appId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(config.PUBLIC_ORIGIN)
    .setAudience(appId)
    .setSubject(userId)
    .setExpirationTime("5m")
    .sign(Buffer.from(config.GATEWAY_TOKEN_KEY ?? "", "base64"));
  assert.equal(
    (
      await app.request("/api/v1/forward-auth", {
        headers: { ...apiHeaders, cookie: `hsulab_gateway_dev=${legacyToken}` },
      })
    ).status,
    401,
  );
  revokedAt = new Date();
  assert.equal(
    (
      await app.request("/api/v1/forward-auth", {
        headers: { ...apiHeaders, cookie: gatewayCookie },
      })
    ).status,
    401,
  );
  revokedAt = null;
  userRoles = [];
  assert.equal(
    (
      await app.request("/api/v1/forward-auth", {
        headers: { ...apiHeaders, cookie: gatewayCookie },
      })
    ).status,
    403,
  );
  const forbiddenPage = await app.request("/api/v1/forward-auth", {
    headers: { ...forwardHeaders, cookie: gatewayCookie },
  });
  assert.equal(forbiddenPage.status, 403, "missing app role must not start a login loop");
  assert.equal(forbiddenPage.headers.get("location"), null);
  userRoles = [{ role: { key: "member" } }];
  userStatus = "DISABLED";
  assert.equal(
    (
      await app.request("/api/v1/forward-auth", {
        headers: { ...apiHeaders, cookie: gatewayCookie },
      })
    ).status,
    401,
  );
  userStatus = "ACTIVE";
  assert.equal(
    (
      await app.request("/api/v1/forward-auth", {
        headers: { ...apiHeaders, cookie: gatewayCookie },
      })
    ).status,
    200,
  );
  const replay = await app.request(`${callbackUrl.pathname}${callbackUrl.search}`, {
    headers: { cookie: stateCookie, host: "127.0.0.1:4000" },
  });
  assert.equal(replay.status, 400);
  assert.equal(replay.headers.get("cache-control"), "no-store");
  const forged = await app.request("/api/v1/forward-auth", {
    headers: { ...forwardHeaders, "x-hsulab-proxy-secret": "wrong" },
  });
  assert.equal(forged.status, 403);

  const revoked = await issueCode();
  revokedAt = new Date();
  assert.equal(
    (
      await app.request(`${revoked.callbackUrl.pathname}${revoked.callbackUrl.search}`, {
        headers: { cookie: revoked.stateCookie, host: "127.0.0.1:4000" },
      })
    ).status,
    400,
  );
  revokedAt = null;

  const demoted = await issueCode();
  userRoles = [];
  assert.equal(
    (
      await app.request(`${demoted.callbackUrl.pathname}${demoted.callbackUrl.search}`, {
        headers: { cookie: demoted.stateCookie, host: "127.0.0.1:4000" },
      })
    ).status,
    400,
  );
  userRoles = [{ role: { key: "member" } }];

  const legacy = await issueCode();
  const legacyRecord = [...codes.values()].at(-1);
  assert.ok(legacyRecord);
  legacyRecord.sessionId = null;
  assert.equal(
    (
      await app.request(`${legacy.callbackUrl.pathname}${legacy.callbackUrl.search}`, {
        headers: { cookie: legacy.stateCookie, host: "127.0.0.1:4000" },
      })
    ).status,
    400,
  );
});
