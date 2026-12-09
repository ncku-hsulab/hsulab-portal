import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { probeBatchSchema } from "../src/features/app-routes/probe-check.ts";
import { PROBES_PER_MINUTE, latestProbeSeq } from "../src/features/app-routes/probe.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Run: DATABASE_URL=… OTP_SECRET=… PUBLIC_ORIGIN=http://localhost:5174 \
//   node apps/api/test/gateway-probe.integration.ts
// Leaves the database as it found it, so it may share CI's isolated test database.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
if (process.env.PROBE_TEST_DATABASE) databaseUrl.pathname = `/${process.env.PROBE_TEST_DATABASE}`;
assert.match(
  databaseUrl.pathname.slice(1),
  /^portal_[a-z0-9_]+_test$/,
  "Only an isolated Portal test database is allowed",
);
const keys = generateKeyPairSync("ed25519");
const agentToken = "agent-".padEnd(40, "p");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: agentToken,
  GATEWAY_BLOCKED_CIDRS: "10.71.9.0/24",
});
const db = createDb(databaseUrl.href);
const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 6);
const agentId = `probe-agent-${suffix}`;

for (const key of ["admin", "member", "website:member"])
  await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
const person = (name: string, roleKeys: string[]) =>
  db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
    },
  });
const users = {
  admin: await person("probe-admin", ["admin"]),
  member: await person("probe-member", ["member"]),
  other: await person("probe-other", ["member"]),
  website: await person("probe-website", ["website:member"]),
};
const network = await db.upstreamNetwork.create({
  data: { cidr: "10.71.0.0/16", label: `probe ${suffix}` },
});

async function signIn(userId: string) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}

try {
  const cookies = {
    admin: await signIn(users.admin.id),
    member: await signIn(users.member.id),
    other: await signIn(users.other.id),
    website: await signIn(users.website.id),
  };
  const call = (path: string, body: unknown, cookie: string) =>
    app.request(`/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const agent = async (
    path: string,
    body?: unknown,
    token = agentToken,
    signal?: AbortSignal,
  ): Promise<Response> =>
    app.request(`/api/v1/gateway-agent${path}`, {
      method: body === undefined ? "GET" : "POST",
      ...(signal ? { signal } : {}),
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const error = async (response: Response) => ((await response.json()) as { error: string }).error;
  const target = { host: "10.71.0.20", port: 8080, scheme: "http" };

  // Lab-services managers only.
  assert.equal((await call("/admin/app-routes/probe", target, "")).status, 401);
  assert.equal((await call("/admin/app-routes/probe", target, cookies.website)).status, 403);

  // Validated exactly like a route upstream.
  for (const [host, code] of [
    ["notebook.lab", "not_ip"],
    ["127.0.0.1", "blocked_target"],
    ["169.254.169.254", "blocked_target"],
    ["10.42.0.9", "blocked_target"],
    ["10.71.9.5", "blocked_target"],
    ["10.80.0.1", "network_not_approved"],
  ] as const) {
    const response = await call("/admin/app-routes/probe", { ...target, host }, cookies.member);
    assert.equal(response.status, 400, host);
    assert.equal(await error(response), code, host);
  }
  for (const body of [
    { ...target, path: "no-slash" },
    { ...target, path: "/a b" },
    { ...target, port: 70000 },
    { ...target, scheme: "ftp" },
  ])
    assert.equal(
      (await call("/admin/app-routes/probe", body, cookies.member)).status,
      400,
      JSON.stringify(body),
    );

  // Agent round trip on the access-state long poll.
  const first = await agent("/state?after=-1");
  assert.equal(first.status, 200);
  const { generation } = (await first.json()) as { generation: number };
  const cursor = await latestProbeSeq(db);
  const waiting = agent(`/state?after=${generation}&probe=${cursor}`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const queuedAt = Date.now();
  const queued = await call(
    "/admin/app-routes/probe",
    { ...target, scheme: "https", insecure: true, path: "/health?x=1", websocket: true },
    cookies.member,
  );
  assert.equal(queued.status, 202);
  const { id } = (await queued.json()) as { id: string };
  const delivered = await waiting;
  const latency = Date.now() - queuedAt;
  assert.equal(delivered.status, 202);
  assert.ok(latency < 5000, `probe delivered in ${latency} ms`);
  const batch = probeBatchSchema.parse(await delivered.json());
  assert.equal(batch.probes.length, 1);
  assert.deepEqual(
    { ...batch.probes[0], seq: undefined },
    {
      id,
      seq: undefined,
      scheme: "https",
      host: "10.71.0.20",
      port: 8080,
      insecure: true,
      path: "/health?x=1",
      websocket: true,
    },
  );
  assert.equal(batch.cursor, batch.probes[0]!.seq);
  process.stdout.write(`Probe reached the waiting agent in ${latency} ms.\n`);
  // Past the cursor, the same probe is not handed out again.
  const stopAgain = new AbortController();
  const again = agent(
    `/state?after=${generation}&probe=${batch.cursor}`,
    undefined,
    agentToken,
    stopAgain.signal,
  );
  const raced = await Promise.race([
    again.then((response) => response.status),
    new Promise((resolve) => setTimeout(() => resolve("waiting"), 1200)),
  ]);
  assert.equal(raced, "waiting");
  stopAgain.abort();
  assert.equal((await again).status, 204, "an aborted wait ends unchanged");
  // An agent without the probe parameter is answered exactly as before.
  assert.equal((await agent(`/state?after=-1`)).status, 200);

  // Results: only fixed codes, agent token only, the first answer per agent wins.
  await db.gatewayAgentReport.upsert({
    where: { agentId },
    create: { agentId, appliedVersion: null, lastSeenAt: new Date() },
    update: { lastSeenAt: new Date() },
  });
  const report = {
    agentId,
    probeId: id,
    tcp: "ok",
    http: { status: 302 },
    tls: "invalid",
    websocket: "rejected",
    latencyMs: 4,
  };
  assert.equal((await agent("/probe-results", report, "wrong-token".padEnd(40, "x"))).status, 401);
  assert.equal((await agent("/probe-results", { ...report, body: "<html>" })).status, 400);
  assert.equal((await agent("/probe-results", { ...report, tcp: "ECONNRESET" })).status, 400);
  assert.equal((await agent("/probe-results", { ...report, probeId: randomUUID() })).status, 404);
  const pending = (await (
    await call(`/admin/app-routes/probe/${id}`, undefined, cookies.member)
  ).json()) as {
    status: string;
  };
  assert.equal(pending.status, "pending", "an online agent has not answered yet");
  assert.equal((await agent("/probe-results", report)).status, 200);
  assert.equal((await agent("/probe-results", { ...report, tcp: "refused" })).status, 200);
  // Other agents online in a shared test database also answer, so the probe can finish.
  const online = await db.gatewayAgentReport.findMany({
    where: { lastSeenAt: { gt: new Date(Date.now() - 120_000) }, agentId: { not: agentId } },
  });
  for (const row of online)
    await agent("/probe-results", { ...report, agentId: row.agentId, tcp: "timeout" });

  // Ownership: the requester or an admin; anyone else sees not_found.
  const read = await call(`/admin/app-routes/probe/${id}`, undefined, cookies.member);
  assert.equal(read.status, 200);
  const view = (await read.json()) as {
    status: string;
    hint: string | null;
    target: Record<string, unknown>;
    results: Record<string, unknown>[];
  };
  assert.equal(view.status, "done");
  assert.equal(view.hint, null, "not a cluster address");
  assert.deepEqual(view.target, {
    scheme: "https",
    host: "10.71.0.20",
    port: 8080,
    insecure: true,
    path: "/health?x=1",
    websocket: true,
  });
  assert.deepEqual(
    view.results.find((row) => row.gatewayId === agentId),
    {
      gatewayId: agentId,
      gatewayName: agentId,
      tcp: "ok",
      http: { status: 302 },
      tls: "invalid",
      websocket: "rejected",
      latencyMs: 4,
    },
  );
  assert.equal((await call(`/admin/app-routes/probe/${id}`, undefined, cookies.other)).status, 404);
  assert.equal((await call(`/admin/app-routes/probe/${id}`, undefined, cookies.admin)).status, 200);
  assert.equal(
    (await call(`/admin/app-routes/probe/${id}`, undefined, cookies.website)).status,
    403,
  );
  assert.equal(
    (await call(`/admin/app-routes/probe/${randomUUID()}`, undefined, cookies.member)).status,
    404,
  );

  // Expiry after ten minutes: no results, and late answers are dropped.
  await db.gatewayProbe.update({
    where: { id },
    data: { createdAt: new Date(Date.now() - 11 * 60_000) },
  });
  const expired = (await (
    await call(`/admin/app-routes/probe/${id}`, undefined, cookies.member)
  ).json()) as {
    status: string;
    results: unknown[];
  };
  assert.equal(expired.status, "expired");
  assert.deepEqual(expired.results, []);
  assert.equal((await agent("/probe-results", { ...report, agentId: "late-agent" })).status, 404);

  // Ten per person per minute.
  for (let index = 0; index < 10; index += 1)
    assert.equal((await call("/admin/app-routes/probe", target, cookies.other)).status, 202);
  const limited = await call("/admin/app-routes/probe", target, cookies.other);
  assert.equal(limited.status, 429);
  const limitBody = (await limited.json()) as { error: string; retryAfter: number };
  assert.equal(limitBody.error, "rate_limited");
  assert.ok(limitBody.retryAfter >= 1 && limitBody.retryAfter <= 60);
  assert.equal(limited.headers.get("retry-after"), String(limitBody.retryAfter));

  // Sixty per minute in all.
  const recent = await db.gatewayProbe.count({
    where: { createdAt: { gt: new Date(Date.now() - 60_000) } },
  });
  await db.gatewayProbe.createMany({
    data: Array.from({ length: Math.max(0, PROBES_PER_MINUTE - recent) }, () => ({
      userId: users.member.id,
      scheme: "http",
      host: "10.71.0.20",
      port: 80,
      insecure: false,
      path: "/",
      websocket: false,
    })),
  });
  const global = await call("/admin/app-routes/probe", target, cookies.admin);
  assert.equal(global.status, 429);
  assert.equal(await error(global), "rate_limited");
  process.stdout.write("Gateway probe integration checks passed.\n");
} finally {
  const ids = Object.values(users).map((user) => user.id);
  await db.gatewayProbe.deleteMany({ where: { userId: { in: ids } } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.upstreamNetwork.delete({ where: { id: network.id } });
  await db.gatewayAgentReport.deleteMany({ where: { agentId } });
  await db.$disconnect();
}
