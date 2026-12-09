import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { createToken } from "../src/features/access-tokens/tokens.ts";
import { createApiToken, resolveApiToken } from "../src/features/api-tokens/tokens.ts";
import { digestHex } from "../src/features/app-routes/gateway-access.ts";
import { currentGeneration } from "../src/features/gateway/access-state.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// 輪替 for API 權杖 and 路由存取權杖: a new secret once, the old one for up to 24 h, 立即撤銷舊密鑰,
// owner-only, a recent identity check to rotate, audited and rate-limited. Run:
//   DATABASE_URL=postgres://…@127.0.0.1:<port>/postgres OTP_SECRET=… \
//   PUBLIC_ORIGIN=http://localhost:5174 node apps/api/test/token-rotation.integration.ts
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against a local container");
databaseUrl.pathname = "/portal_token_rotation_test";
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
});
const db = createDb(databaseUrl.href);
const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 8);
const cookieName = sessionCookieName(config.PUBLIC_ORIGIN);
const HOUR = 3_600_000;

async function person(label: string, verifiedAgoMs = 0) {
  const user = await db.user.create({
    data: {
      username: `${label}-${suffix}`,
      email: `${label}-${suffix}@hsulab.test`,
      displayName: label,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 86_400_000),
      verifiedAt: new Date(Date.now() - verifiedAgoMs),
    },
  });
  return { user, cookie: `${cookieName}=${token}` };
}

const call = (path: string, cookie: string, body: unknown = {}) =>
  app.request(`/api/v1${path}`, {
    method: "POST",
    headers: {
      cookie,
      origin,
      "x-requested-with": "XMLHttpRequest",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

const owner = await person("rot");
const stranger = await person("other");
const stale = await person("stale", 2 * HOUR);
const application = await db.application.create({
  data: {
    slug: `rot-${suffix}`,
    name: "Rotation app",
    category: "tools",
    type: "BOOKMARK",
    url: `https://rot-${suffix}.apps.hsulab.test/`,
  },
});
const route = await db.appRoute.create({
  data: {
    hostnameLabel: `rot-${suffix}`,
    applicationId: application.id,
    upstreamScheme: "http",
    upstreamHost: "10.0.0.9",
    upstreamPort: 8080,
    sourceAllowlist: [],
  },
});

try {
  // ── API 權杖 ──
  const api = await createApiToken(db, owner.user.id, {
    name: "deploy",
    scopes: ["profile:read"],
    expiresInDays: 30,
  });
  assert.ok(api);
  const oldApi = api.token;

  // Rotating needs a recent identity check, and only the owner can.
  assert.equal((await call(`/me/api-tokens/${api.item.id}/rotate`, stranger.cookie)).status, 404);
  const staleOwn = await createApiToken(db, stale.user.id, {
    name: "stale",
    scopes: ["profile:read"],
    expiresInDays: 30,
  });
  const refused = await call(`/me/api-tokens/${staleOwn!.item.id}/rotate`, stale.cookie);
  assert.equal(refused.status, 403);
  assert.equal(((await refused.json()) as { error: string }).error, "recent_login_required");

  // 輪替 with no body: a new secret, and the old one works for 24 hours.
  const before = Date.now();
  const rotated = await call(`/me/api-tokens/${api.item.id}/rotate`, owner.cookie);
  assert.equal(rotated.status, 200);
  const created = (await rotated.json()) as {
    token: string;
    item: { previousValidUntil: string | null; rotatedAt: string | null };
  };
  assert.notEqual(created.token, oldApi);
  const until = Date.parse(created.item.previousValidUntil!);
  assert.ok(until >= before + 24 * HOUR - 5_000 && until <= Date.now() + 24 * HOUR + 5_000);
  assert.ok(await resolveApiToken(db, oldApi, null), "the old secret still works");
  assert.ok(await resolveApiToken(db, created.token, null), "the new secret works");
  assert.ok(
    await db.auditEvent.findFirst({
      where: { action: "api_token.rotate", targetId: api.item.id, actorId: owner.user.id },
    }),
  );
  // …and stops working after the overlap.
  assert.equal(await resolveApiToken(db, oldApi, null, new Date(until + 1_000)), null);

  // 立即撤銷舊密鑰: only the owner; then the old secret fails at once, the new one keeps working.
  assert.equal(
    (await call(`/me/api-tokens/${api.item.id}/revoke-previous`, stranger.cookie)).status,
    404,
  );
  const ended = await call(`/me/api-tokens/${api.item.id}/revoke-previous`, stale.cookie);
  assert.equal(ended.status, 404, "another person's token is not found");
  const revokedPrevious = await call(`/me/api-tokens/${api.item.id}/revoke-previous`, owner.cookie);
  assert.equal(revokedPrevious.status, 200);
  assert.equal(
    ((await revokedPrevious.json()) as { previousValidUntil: string | null }).previousValidUntil,
    null,
  );
  assert.equal(await resolveApiToken(db, oldApi, null), null, "the old secret fails now");
  assert.ok(await resolveApiToken(db, created.token, null));
  assert.ok(
    await db.auditEvent.findFirst({
      where: { action: "api_token.revoke_previous", targetId: api.item.id },
    }),
  );
  // Nothing left to end: 404.
  assert.equal(
    (await call(`/me/api-tokens/${api.item.id}/revoke-previous`, owner.cookie)).status,
    404,
  );

  // ── 路由存取權杖 (personal) ──
  const personal = await createToken(
    db,
    owner.user.id,
    { name: "laptop", routeIds: [route.id], expiresAt: null, kind: "PERSONAL", rateLimit: null },
    null,
  );
  const generation = await currentGeneration(db);
  assert.equal(
    (await call(`/me/access-tokens/${personal.item.id}/rotate`, stranger.cookie)).status,
    404,
  );
  const routeRotated = await call(`/me/access-tokens/${personal.item.id}/rotate`, owner.cookie, {
    overlapHours: 24,
  });
  assert.equal(routeRotated.status, 200);
  const newRoute = (await routeRotated.json()) as { token: string };
  let row = await db.accessToken.findUniqueOrThrow({ where: { id: personal.item.id } });
  assert.equal(row.tokenHash, digestHex(newRoute.token));
  assert.equal(row.previousHash, digestHex(personal.token), "the gateway keeps the old secret");
  assert.ok(row.previousValidUntil!.getTime() > Date.now() + 23 * HOUR);
  assert.ok((await currentGeneration(db)) > generation, "the gateway hears about it");
  assert.ok(
    await db.auditEvent.findFirst({
      where: { action: "access_token.rotate", targetId: personal.item.id },
    }),
  );
  // More than 24 hours is refused.
  assert.equal(
    (
      await call(`/me/access-tokens/${personal.item.id}/rotate`, owner.cookie, {
        overlapHours: 25,
      })
    ).status,
    400,
  );
  const afterRotate = await currentGeneration(db);
  assert.equal(
    (await call(`/me/access-tokens/${personal.item.id}/revoke-previous`, owner.cookie)).status,
    200,
  );
  row = await db.accessToken.findUniqueOrThrow({ where: { id: personal.item.id } });
  assert.equal(row.previousHash, null);
  assert.equal(row.previousValidUntil, null);
  assert.ok((await currentGeneration(db)) > afterRotate, "the gateway drops the old secret");
  assert.ok(
    await db.auditEvent.findFirst({
      where: { action: "access_token.revoke_previous", targetId: personal.item.id },
    }),
  );

  // ── 輪替 is rate-limited per person (30 an hour, rotations and 立即撤銷舊密鑰 together) ──
  let limited: Response | null = null;
  for (let attempt = 0; attempt < 40 && !limited; attempt += 1) {
    const response = await call(`/me/api-tokens/${api.item.id}/rotate`, owner.cookie, {
      overlapHours: 0,
    });
    if (response.status === 429) limited = response;
    else assert.equal(response.status, 200);
  }
  assert.ok(limited, "rotating is rate-limited");
  assert.ok(limited.headers.get("retry-after"));

  console.log("token rotation: all checks passed");
} finally {
  await db.user.deleteMany({ where: { email: { endsWith: `${suffix}@hsulab.test` } } });
  await db.accessToken.deleteMany({ where: { name: "laptop", ownerId: null } });
  await db.appRoute.deleteMany({ where: { id: route.id } });
  await db.application.deleteMany({ where: { id: application.id } });
  await db.$disconnect();
}
