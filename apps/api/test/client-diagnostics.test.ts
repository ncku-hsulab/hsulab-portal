import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName } from "../src/lib/security.ts";

test("client diagnostics require a session and origin, reject raw data and cap writes", async () => {
  const actorId = randomUUID();
  let signedIn = false;
  const stored: Array<Record<string, unknown>> = [];
  const models = {
    async $queryRaw() {
      return [];
    },
    session: {
      async findUnique() {
        return signedIn
          ? {
              id: randomUUID(),
              expiresAt: new Date(Date.now() + 600_000),
              revokedAt: null,
              authMethod: "EMAIL",
              verifiedAt: new Date(),
              user: { id: actorId, status: "ACTIVE", roles: [] },
            }
          : null;
      },
    },
    auditEvent: {
      async count() {
        return stored.length;
      },
      async create({ data }: { data: Record<string, unknown> }) {
        stored.push(data);
      },
    },
  };
  const db = {
    ...models,
    async $transaction(fn: (tx: typeof models) => Promise<unknown>) {
      return fn(models);
    },
  } as unknown as Db;
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "x".repeat(32),
  });
  const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
  const detail = {
    route: "/security",
    code: "chunk_fetch_failed",
    errorName: "TypeError",
    build: "/assets/index-abc123.js",
    asset: "/assets/security-abc.js",
    online: true,
  };
  const request = (body: unknown = detail, origin = config.PUBLIC_ORIGIN) =>
    app.request("/api/v1/me/client-errors", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=test`,
        "user-agent": "Test browser",
      },
      body: JSON.stringify(body),
    });
  assert.equal((await request()).status, 401);
  signedIn = true;
  assert.equal((await request(detail, "https://attacker.example")).status, 403);
  assert.equal((await request({ ...detail, rawMessage: "private data" })).status, 400);
  // /apps is no longer a page (it redirects to the launcher at /).
  assert.equal((await request({ ...detail, route: "/apps" })).status, 400);
  assert.equal(
    (await request({ ...detail, asset: "https://attacker.example/payload.js" })).status,
    400,
  );
  for (let index = 0; index < 5; index++) assert.equal((await request()).status, 200);
  assert.equal((await request()).status, 429);
  assert.equal(stored.length, 5);
  assert.equal(stored[0]?.actorId, actorId);
  assert.deepEqual(stored[0]?.detail, { ...detail, userAgent: "Test browser" });
});
