import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { createApp } from "../src/app.ts";
import { signInProtection } from "../src/features/sign-in-protection/protection.ts";
import type { Verify, VerifyResult } from "../src/features/sign-in-protection/turnstile.ts";
import { LIMITS, SIGN_IN_STRICT_DIVISOR } from "../src/lib/api-policy.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { forgetKnownLimits } from "../src/lib/rate-limit.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// A dedicated local container database (any local port; CI picks a free port), never the app's.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (
  databaseUrl.hostname !== "127.0.0.1" ||
  databaseUrl.pathname !== "/portal_sign_in_protection_test"
)
  throw new Error("Use the dedicated local container database portal_sign_in_protection_test");
const db = createDb(databaseUrl.href);
const base = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const run = randomUUID().slice(0, 8);
// Each case gets addresses no other case (or earlier run) uses.
let next = 1;
const untrusted = () => `198.51.${Number.parseInt(run.slice(0, 2), 16)}.${next++}`;
const campus = () => `140.116.${Number.parseInt(run.slice(2, 4), 16)}.${next++}`;

/**
 * A tiny app around one protection instance: the visitor's address comes from `x-test-ip`
 * (tests have no socket), and `/try` answers what `check` decided.
 */
function harness(options: { turnstile?: boolean; verify?: Verify; logs?: unknown[] } = {}) {
  const config = options.turnstile
    ? { ...base, TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET_KEY: "secret-key" }
    : { ...base, TURNSTILE_SITE_KEY: undefined, TURNSTILE_SECRET_KEY: undefined };
  const protection = signInProtection({
    db,
    config,
    clientAddress: (c) => c.req.header("x-test-ip") ?? null,
    ...(options.verify && { verify: options.verify }),
    log: (event) => options.logs?.push(event),
  });
  const app = new Hono();
  app.post("/try", async (c) =>
    c.json(await protection.check(c, { rule: "guestStart", action: "guest_sign_in" })),
  );
  app.get("/challenge", async (c) => c.json({ siteKey: await protection.challengeFor(c) }));
  const attempt = async (ip: string, token?: string) =>
    (await (
      await app.request("/try", {
        method: "POST",
        headers: { "x-test-ip": ip, ...(token ? { "x-hsulab-challenge": token } : {}) },
      })
    ).json()) as { ok: boolean; reason?: string; retryAfter?: number; strict?: boolean };
  return { protection, app, attempt };
}

const limit = LIMITS.guestStart.limit;

try {
  // ── A trusted address is never blocked, however busy (the campus is trusted by default).
  {
    const { attempt } = harness();
    const ip = campus();
    for (let count = 0; count < limit * 3; count++)
      assert.deepEqual(await attempt(ip), { ok: true, strict: false }, `trusted request ${count}`);
    assert.equal(
      await db.signInBlock.count({ where: { subject: ip } }),
      0,
      "a trusted address is never blocked",
    );
  }

  // ── An untrusted address past the limit is blocked for 15 minutes; the block expires.
  {
    const { attempt } = harness();
    const ip = untrusted();
    for (let count = 0; count < limit; count++) assert.equal((await attempt(ip)).ok, true);
    const blocked = await attempt(ip);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, "blocked");
    assert.ok(blocked.retryAfter! > 14 * 60 && blocked.retryAfter! <= 15 * 60);
    const row = await db.signInBlock.findFirstOrThrow({ where: { subject: ip } });
    assert.equal(row.level, 1);
    assert.ok(
      await db.auditEvent.findFirst({ where: { action: "sign_in.block", targetId: ip } }),
      "the block is audited",
    );
    // Still blocked, and counted.
    assert.equal((await attempt(ip)).reason, "blocked");
    // Time passes: the block and the window end.
    await db.signInBlock.update({
      where: { id: row.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await db.rateLimitBucket.deleteMany({ where: { key: { endsWith: `:${ip}` } } });
    forgetKnownLimits(db);
    assert.equal((await attempt(ip)).ok, true, "an expired block lets the address in again");
    // A second block in a day lasts an hour.
    for (let count = 0; count < limit; count++) await attempt(ip);
    const again = await attempt(ip);
    assert.ok(again.retryAfter! > 59 * 60 && again.retryAfter! <= 60 * 60, "then 1 hour");
  }

  // ── Admin: 解除 lets the address in at once; trusting its network clears its blocks.
  {
    await db.role.upsert({
      where: { key: "admin" },
      create: { key: "admin", label: "admin" },
      update: {},
    });
    const token = sessionToken();
    const admin = await db.user.create({
      data: {
        username: `sip-${run}-admin`,
        email: `sip-${run}-admin@lab.example`,
        displayName: "管理員",
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: { connect: { key: "admin" } } }] },
        sessions: {
          create: {
            tokenHash: sessionDigest(token),
            authMethod: "PASSKEY",
            factor: "PASSKEY",
            verifiedAt: new Date(),
            expiresAt: new Date(Date.now() + 600_000),
          },
        },
      },
    });
    const cookie = `${sessionCookieName(base.PUBLIC_ORIGIN)}=${token}`;
    const api = createApp({
      db,
      config: base,
      mailer: { async sendCode() {}, async sendNotice() {} },
    });
    const call = (path: string, method = "GET", body?: unknown) =>
      api.request(`/api/v1/admin/sign-in-protection${path}`, {
        method,
        headers: { cookie, origin: base.PUBLIC_ORIGIN, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    const { attempt, protection } = harness();
    const ip = untrusted();
    for (let count = 0; count <= limit; count++) await attempt(ip);
    assert.equal((await attempt(ip)).reason, "blocked");

    const overview = (await (await call("")).json()) as {
      blocks: { id: string; subject: string; suggestedNetwork: string | null }[];
      networks: { cidr: string }[];
    };
    const listed = overview.blocks.find((block) => block.subject === ip);
    assert.ok(listed, "the block is listed");
    assert.equal(listed.suggestedNetwork, `${ip.split(".").slice(0, 3).join(".")}.0/24`);
    assert.ok(overview.networks.some((network) => network.cidr === "140.116.0.0/16"));

    assert.equal((await call(`/blocks/${listed.id}/clear`, "POST")).status, 200);
    assert.ok(
      await db.auditEvent.findFirst({
        where: { action: "sign_in.unblock", actorId: admin.id, targetId: ip },
      }),
      "解除 is audited",
    );
    await db.rateLimitBucket.deleteMany({ where: { key: { endsWith: `:${ip}` } } });
    forgetKnownLimits(db);
    assert.equal((await attempt(ip)).ok, true, "解除 lets the address in at once");

    // Blocked again, then its /24 is trusted: the block ends and limits stop applying.
    for (let count = 0; count <= limit; count++) await attempt(ip);
    assert.equal((await attempt(ip)).reason, "blocked");
    const trusted = await call("/networks", "POST", {
      cidr: listed.suggestedNetwork,
      label: "測試網段",
    });
    assert.equal(trusted.status, 200, await trusted.clone().text());
    assert.equal(
      (await call("/networks", "POST", { cidr: "0.0.0.0/0", label: "全部" })).status,
      400,
    );
    protection.forgetTrusted();
    assert.equal((await attempt(ip)).ok, true, "a trusted network is never blocked");
    assert.equal(
      await db.signInBlock.count({ where: { subject: ip, clearedAt: null } }),
      0,
      "trusting the network cleared its block",
    );
    const { id } = (await trusted.json()) as { id: string };
    assert.equal((await call(`/networks/${id}/delete`, "POST")).status, 200);
    await db.user.delete({ where: { id: admin.id } });
  }

  // ── Turnstile is off when its keys are not set: no challenge, nothing breaks.
  {
    const { attempt, app } = harness();
    assert.equal((await attempt(untrusted())).ok, true);
    const challenge = (await (
      await app.request("/challenge", { headers: { "x-test-ip": untrusted() } })
    ).json()) as { siteKey: string | null };
    assert.equal(challenge.siteKey, null);
  }

  // ── Turnstile on: a token is needed and bound to the action; trusted networks skip it.
  {
    const asked: string[] = [];
    let answer: VerifyResult = "ok";
    const { attempt, app } = harness({
      turnstile: true,
      verify: async ({ action }) => {
        asked.push(action);
        return answer;
      },
    });
    const ip = untrusted();
    assert.equal((await attempt(ip)).reason, "challenge", "no token: challenge");
    assert.deepEqual(await attempt(ip, "token"), { ok: true, strict: false });
    assert.deepEqual(asked, ["guest_sign_in"], "checked for this action");
    // A passed check covers what follows (a resend) for 10 minutes, for this action only.
    const passed = await app.request("/try", {
      method: "POST",
      headers: { "x-test-ip": ip, "x-hsulab-challenge": "token" },
    });
    const cookie = passed.headers.get("set-cookie")?.split(";")[0] ?? "";
    assert.match(cookie, /^hsulab_human_dev=/, "a passed check is remembered");
    const again = (await (
      await app.request("/try", { method: "POST", headers: { "x-test-ip": ip, cookie } })
    ).json()) as { ok: boolean };
    assert.equal(again.ok, true, "no new token needed right after a pass");
    assert.equal(asked.length, 2, "and Cloudflare is not asked again");
    answer = "invalid";
    assert.equal((await attempt(ip, "token")).reason, "challenge");
    assert.equal((await attempt(campus())).ok, true, "trusted networks skip the challenge");
    const key = async (address: string) =>
      (
        (await (await app.request("/challenge", { headers: { "x-test-ip": address } })).json()) as {
          siteKey: string | null;
        }
      ).siteKey;
    assert.equal(await key(untrusted()), "site-key");
    assert.equal(await key(campus()), null);
  }

  // ── Cloudflare unreachable: the request goes on, under stricter limits, and it is logged.
  {
    const logs: unknown[] = [];
    const { attempt } = harness({ turnstile: true, verify: async () => "unavailable", logs });
    const ip = untrusted();
    const strict = Math.max(1, Math.floor(limit / SIGN_IN_STRICT_DIVISOR));
    for (let count = 0; count < strict; count++)
      assert.deepEqual(await attempt(ip, "token"), { ok: true, strict: true });
    assert.equal((await attempt(ip, "token")).reason, "blocked", "the strict limit applies");
    assert.ok(strict < limit);
    assert.deepEqual((logs[0] as { event: string }).event, "turnstile.unavailable");
  }

  console.log(
    "Sign-in protection: trusted networks, progressive blocks, 解除, Turnstile and its fallback passed",
  );
} finally {
  await db.signInBlock.deleteMany({
    where: {
      OR: [{ subject: { startsWith: "198.51." } }, { subject: { startsWith: "140.116." } }],
    },
  });
  await db.$disconnect();
}
