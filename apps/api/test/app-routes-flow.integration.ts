import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { acceptConfig } from "../src/features/app-routes/gateway-agent.ts";
import { bumpAfterRestore } from "../src/features/gateway/restore.ts";
import { accessDigest } from "../src/features/app-routes/gateway-access.ts";
import {
  createAccessStreams,
  currentGeneration,
  pruneExpiredGatewaySessions,
} from "../src/features/gateway/access-state.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Run: DATABASE_URL=… OTP_SECRET=… PUBLIC_ORIGIN=http://localhost:5174 \
//   node apps/api/test/app-routes-flow.integration.ts
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.host !== "127.0.0.1:55432")
  throw new Error("This integration check runs only against the local container");
const databaseName = process.env.APP_ROUTES_TEST_DATABASE ?? "portal_role_flow_test";
assert.match(
  databaseName,
  /^portal_[a-z0-9_]+_test$/,
  "Only an isolated Portal test database is allowed",
);
databaseUrl.pathname = `/${databaseName}`;
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
const agentToken = "agent-".padEnd(40, "x");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: agentToken,
  GATEWAY_BLOCKED_CIDRS: "10.70.50.1/32",
});
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "App route checks need an empty isolated user database");
assert.equal(await db.appRoute.count(), 0);
const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 6);

const role = async (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
await role("admin");
await role("member");
await role("website:member");
const lab = await role(`lab-${suffix}`);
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
const adminUser = await person("route-admin", ["admin"]);
const memberUser = await person("route-member", ["member"]);
const websiteUser = await person("route-website", ["website:member"]);
const created: string[] = [];

async function signIn(userId: string) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}

try {
  const adminCookie = await signIn(adminUser.id);
  const memberCookie = await signIn(memberUser.id);
  const websiteCookie = await signIn(websiteUser.id);
  const call = (path: string, body?: unknown, cookie = adminCookie, method?: string) =>
    app.request(`/api/v1${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const error = async (response: Response) => ((await response.json()) as { error: string }).error;

  // Members and admins; network settings stay admin-only.
  assert.equal((await call("/admin/app-routes", undefined, websiteCookie)).status, 403);
  assert.equal((await call("/admin/app-routes", undefined, "")).status, 401);
  assert.equal((await call("/admin/app-routes", undefined, memberCookie)).status, 200);
  assert.equal(
    (await call("/admin/app-routes/networks", { cidr: "10.71.0.0/16", label: "x" }, memberCookie))
      .status,
    403,
  );

  // Public/private networks: canonical, unique, with hard-denied host ranges rejected.
  assert.equal(
    await error(await call("/admin/app-routes/networks", { cidr: "127.0.0.0/8", label: "x" })),
    "network_blocked",
  );
  assert.equal(
    await error(await call("/admin/app-routes/networks", { cidr: "fd20:ce::254/128", label: "x" })),
    "network_blocked",
  );
  for (const cidr of ["140.116.0.0/16", "2001:4860::/32"]) {
    const response = await call("/admin/app-routes/networks", { cidr, label: "Public approval" });
    assert.equal(response.status, 200);
    const registered = (await response.json()) as { id: string };
    assert.equal(
      (await call(`/admin/app-routes/networks/${registered.id}/delete`, {})).status,
      200,
    );
  }
  assert.equal(
    await error(await call("/admin/app-routes/networks", { cidr: "10.70.1.0/16", label: "x" })),
    "invalid_cidr",
  );
  const network = (await (
    await call("/admin/app-routes/networks", { cidr: "10.70.0.0/16", label: "實驗室" })
  ).json()) as { id: string; cidr: string };
  assert.equal(network.cidr, "10.70.0.0/16");
  assert.equal(
    (await call("/admin/app-routes/networks", { cidr: "10.70.0.0/16", label: "again" })).status,
    409,
  );

  const base = {
    name: "Jupyter",
    hostnameLabel: `nb-${suffix}`,
    upstream: { scheme: "http", host: "10.70.50.20", port: 8888, insecure: false },
    enabled: true,
    access: "SSO_ROLES",
    accessRoles: [lab.key],
    sourceAllowlist: ["140.116.0.0/16", "203.0.113.7"],
    listed: true,
    directoryRoles: [lab.key],
  };
  for (const [patch, expected] of [
    [{ upstream: { ...base.upstream, host: "8.8.8.8" } }, "network_not_approved"],
    [{ upstream: { ...base.upstream, host: "10.70.50.1" } }, "blocked_target"],
    [{ upstream: { ...base.upstream, host: "169.254.169.254" } }, "blocked_target"],
    [{ upstream: { ...base.upstream, host: "nas.lab" } }, "not_ip"],
    [{ hostnameLabel: "login" }, "reserved_hostname"],
    [{ hostnameLabel: "a.b" }, "invalid_hostname"],
    [{ sourceAllowlist: ["not-a-network"] }, "invalid_source_allowlist"],
    [{ accessRoles: [] }, "roles_required"],
    [{ accessRoles: ["no-such-role"] }, "unknown_role"],
  ] as const)
    assert.equal(
      await error(await call("/admin/app-routes", { ...base, ...patch })),
      expected,
      JSON.stringify(patch),
    );

  const createdRoute = await call("/admin/app-routes", base);
  assert.equal(createdRoute.status, 200);
  const route = (await createdRoute.json()) as {
    id: string;
    revision: number;
    applicationId: string;
    ingress: "INTERNAL" | "WAN";
    hostname: string;
    sourceAllowlist: string[];
  };
  created.push(route.id);
  assert.equal(route.ingress, "INTERNAL", "legacy create input preserves the private entrypoint");
  assert.equal(
    (await db.appRoute.findUniqueOrThrow({ where: { id: route.id } })).ingress,
    "INTERNAL",
  );
  assert.equal(route.hostname, `nb-${suffix}.apps.hsulab.test`);
  assert.deepEqual(route.sourceAllowlist, ["140.116.0.0/16", "203.0.113.7/32"]);
  const application = await db.application.findUniqueOrThrow({
    where: { id: route.applicationId },
    include: { roles: { include: { role: true } } },
  });
  assert.equal(application.type, "FORWARD_AUTH");
  assert.equal(application.url, `https://nb-${suffix}.apps.hsulab.test/`);
  assert.deepEqual(
    application.roles.map((row) => row.role.key),
    [lab.key],
  );
  assert.equal((await call("/admin/app-routes", base)).status, 409, "hostname is unique");

  // New routes are listed under 未分類 unless another category is chosen; editing follows.
  assert.equal(application.category, "未分類");
  const recategorized = await call(
    `/admin/app-routes/${route.id}`,
    { expectedRevision: route.revision, category: "研究工具" },
    adminCookie,
    "PATCH",
  );
  assert.equal(recategorized.status, 200);
  const recategorizedRoute = (await recategorized.json()) as { revision: number; category: string };
  assert.equal(recategorizedRoute.category, "研究工具");
  route.revision = recategorizedRoute.revision;
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: route.applicationId } })).category,
    "研究工具",
  );
  assert.equal(
    (
      await call(
        `/admin/app-routes/${route.id}`,
        { expectedRevision: route.revision, category: " " },
        adminCookie,
        "PATCH",
      )
    ).status,
    400,
  );
  // Routes pick from the same shared category list as every other entry.
  const overviewCategories = (
    (await (await call("/admin/app-categories")).json()) as { categories: string[] }
  ).categories;
  assert.ok(
    overviewCategories.includes("未分類") && overviewCategories.includes("研究工具"),
    JSON.stringify(overviewCategories),
  );

  // The generic app editor cannot take over a route's address, access or switch.
  assert.equal(
    await error(
      await call(
        `/admin/apps/${route.applicationId}`,
        { url: "https://elsewhere.example/" },
        adminCookie,
        "PATCH",
      ),
    ),
    "managed_by_app_route",
  );
  assert.equal(
    await error(await call(`/admin/apps/${route.applicationId}/disable`, {})),
    "managed_by_app_route",
  );

  // A network still used by a route cannot be removed.
  assert.equal(
    await error(await call(`/admin/app-routes/networks/${network.id}/delete`, {})),
    "network_in_use",
  );

  // Toggle with revision check.
  const toggled = await call(
    `/admin/app-routes/${route.id}`,
    { expectedRevision: route.revision, access: "SSO" },
    adminCookie,
    "PATCH",
  );
  assert.equal(toggled.status, 200);
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: route.applicationId } })).anyAccount,
    true,
  );
  assert.equal(
    await error(
      await call(
        `/admin/app-routes/${route.id}`,
        { expectedRevision: route.revision, enabled: false },
        adminCookie,
        "PATCH",
      ),
    ),
    "route_revision_conflict",
  );

  // Publish: pending changes listed, version conflict guarded, agent sees a signed copy.
  const before = (await (await call("/admin/app-routes")).json()) as {
    changes: { kind: string }[];
    published: unknown;
  };
  assert.equal(before.published, null);
  assert.deepEqual(
    before.changes.map((change) => change.kind),
    ["added"],
  );
  assert.equal(
    await error(await call("/admin/app-routes/publish", { expectedVersion: 7 })),
    "gateway_version_conflict",
  );
  const agentGet = (token: string) =>
    app.request("/api/v1/gateway-agent/config", { headers: { authorization: `Bearer ${token}` } });
  assert.equal((await agentGet(agentToken)).status, 204);
  const published = await call("/admin/app-routes/publish", { expectedVersion: null });
  assert.equal(published.status, 200);
  const { version } = (await published.json()) as { version: number };
  assert.equal(
    (await call("/admin/app-routes/publish", { expectedVersion: null })).status,
    409,
    "a stale publisher must reload",
  );
  assert.equal((await agentGet("wrong-token-".padEnd(40, "y"))).status, 401);
  const signed = (await (await agentGet(agentToken)).json()) as {
    version: number;
    body: string;
    signature: string;
  };
  assert.equal(signed.version, version);
  const conditional = (after: number) =>
    app.request(`/api/v1/gateway-agent/config?after=${after}`, {
      headers: { authorization: `Bearer ${agentToken}` },
    });
  assert.equal((await conditional(version)).status, 204, "the applied version is unchanged");
  assert.equal(
    (await conditional(version + 1)).status,
    200,
    "an agent ahead of Portal gets the full copy and refuses it as a rollback",
  );
  const decision = acceptConfig(signed, null, publicKey, config.GATEWAY_BLOCKED_CIDRS);
  assert.ok("config" in decision && decision.config.routes[0]?.access.mode === "SIGN_IN");
  assert.equal(decision.config.routes[0]?.ingress, "INTERNAL");
  const after = (await (await call("/admin/app-routes")).json()) as { changes: unknown[] };
  assert.deepEqual(after.changes, [], "nothing pending after publishing");
  // Admin-managed routes stay out of a member's view.
  assert.deepEqual(
    ((await (await call("/admin/app-routes", undefined, memberCookie)).json()) as { routes: [] })
      .routes,
    [],
  );

  // Agent report: bearer only, no origin needed; visible to admins.
  const report = await app.request("/api/v1/gateway-agent/report", {
    method: "POST",
    headers: { authorization: `Bearer ${agentToken}`, "content-type": "application/json" },
    body: JSON.stringify({
      agentId: "gw-test",
      appliedVersion: version,
      error: null,
      certificateNotAfter: null,
    }),
  });
  assert.equal(report.status, 200);
  const overview = (await (await call("/admin/app-routes")).json()) as {
    gateways: { agentId: string; appliedVersion: number; online: boolean }[];
  };
  assert.deepEqual(
    overview.gateways.map((gw) => [gw.agentId, gw.appliedVersion, gw.online]),
    [["gw-test", version, true]],
  );

  // Two replicas build the same signed content for a generation, in one REPEATABLE READ read.
  const replicas = [1, 2].map(
    () => createAccessStreams(db, config.GATEWAY_CONFIG_SIGNING_KEY!, agentToken).identity,
  );
  const generationNow = await currentGeneration(db);
  const [first, second] = [await replicas[0]!.signed(generationNow), await replicas[1]!.signed(0)];
  assert.equal(first.generation, second.generation);
  assert.equal(first.digest, second.digest, "deterministic across replicas");
  assert.equal(accessDigest(JSON.parse(second.body)), first.digest);
  // An expired gateway session stays in the content (the agent checks expiry) until
  // housekeeping deletes it, which bumps the generation.
  const expiredSession = await db.session.findFirstOrThrow({ where: { userId: adminUser.id } });
  const anyRoute = await db.appRoute.findFirstOrThrow();
  await db.gatewaySession.create({
    data: {
      tokenHash: "e".repeat(64),
      userId: adminUser.id,
      routeId: anyRoute.id,
      sessionId: expiredSession.id,
      expiresAt: new Date(Date.now() - 1000),
    },
  });
  const withExpired = await replicas[0]!.snapshot(await currentGeneration(db));
  assert.ok(withExpired.content.sessions.some((row) => row.hash === "e".repeat(64)));
  assert.ok((await pruneExpiredGatewaySessions(db)) >= 1);
  const pruned = await replicas[1]!.snapshot(await currentGeneration(db));
  assert.ok(pruned.generation > withExpired.generation, "housekeeping bumps the generation");
  assert.ok(!pruned.content.sessions.some((row) => row.hash === "e".repeat(64)));
  const idle = await currentGeneration(db);
  assert.equal(await pruneExpiredGatewaySessions(db), 0);
  assert.equal(await currentGeneration(db), idle, "nothing expired: no bump");

  // The state stream: config and access in one reply (acks are covered by the e2e check).
  const streamed = await app.request("/api/v1/gateway-agent/stream", {
    headers: { authorization: `Bearer ${agentToken}` },
  });
  assert.equal(streamed.status, 200);
  const both = (await streamed.json()) as {
    config: { version: number };
    access: { generation: number; digest: string };
  };
  assert.equal(both.config.version, version);
  // At least `idle`: the first stream request creates the identity key (a bump of its own).
  assert.ok(both.access.generation >= idle);
  const legacy = await app.request("/api/v1/gateway-agent/config", {
    headers: { authorization: `Bearer ${agentToken}` },
  });
  const legacyBody = JSON.parse(((await legacy.json()) as { body: string }).body) as {
    format: number;
  };
  assert.equal(legacyBody.format, 1, "agents of the previous release still read format 1");

  // A member's own route: owned, invisible to others, publishable while only theirs is pending.
  type Overview = {
    routes: { id: string; revision: number }[];
    changes: { routeId: string; kind: string }[];
    othersPending: boolean;
    published: { version: number } | null;
  };
  const view = async (cookie: string) =>
    (await (await call("/admin/app-routes", undefined, cookie)).json()) as Overview;
  const own = (await (
    await call(
      "/admin/app-routes",
      { ...base, name: "Member notebook", hostnameLabel: `mb-${suffix}` },
      memberCookie,
    )
  ).json()) as { id: string; revision: number; applicationId: string };
  created.push(own.id);
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: own.applicationId } })).ownerId,
    memberUser.id,
  );
  const memberView = await view(memberCookie);
  assert.deepEqual(
    memberView.routes.map((item) => item.id),
    [own.id],
  );
  assert.deepEqual(
    memberView.changes.map((change) => [change.routeId, change.kind]),
    [[own.id, "added"]],
  );
  assert.equal(memberView.othersPending, false);
  for (const [path, body, method] of [
    [`/admin/app-routes/${route.id}`, { expectedRevision: 1, enabled: false }, "PATCH"],
    [`/admin/app-routes/${route.id}/delete`, {}, "POST"],
    [`/admin/apps/${route.applicationId}`, { name: "Taken" }, "PATCH"],
    [`/admin/apps/${route.applicationId}/disable`, {}, "POST"],
  ] as const)
    assert.equal((await call(path, body, memberCookie, method)).status, 404, path);
  const memberPublish = await call(
    "/admin/app-routes/publish",
    { expectedVersion: version },
    memberCookie,
  );
  assert.equal(memberPublish.status, 200);
  const memberVersion = ((await memberPublish.json()) as { version: number }).version;

  // Someone else's pending change blocks a member's publication until an admin publishes.
  assert.equal(
    (
      await call(
        `/admin/app-routes/${own.id}`,
        { expectedRevision: own.revision, upstream: { ...base.upstream, port: 8889 } },
        memberCookie,
        "PATCH",
      )
    ).status,
    200,
  );
  const adminRevision = (await view(adminCookie)).routes.find(
    (item) => item.id === route.id,
  )!.revision;
  assert.equal(
    (
      await call(
        `/admin/app-routes/${route.id}`,
        { expectedRevision: adminRevision, sourceAllowlist: ["140.116.0.0/16"] },
        adminCookie,
        "PATCH",
      )
    ).status,
    200,
  );
  const blocked = await view(memberCookie);
  assert.equal(blocked.othersPending, true);
  assert.deepEqual(
    blocked.changes.map((change) => change.routeId),
    [own.id],
  );
  assert.equal(
    await error(
      await call("/admin/app-routes/publish", { expectedVersion: memberVersion }, memberCookie),
    ),
    "others_pending",
  );
  assert.equal((await view(adminCookie)).othersPending, false);
  const adminPublish = await call("/admin/app-routes/publish", { expectedVersion: memberVersion });
  assert.equal(adminPublish.status, 200);
  const adminVersion = ((await adminPublish.json()) as { version: number }).version;

  // Deleting one's own route takes effect at once: only its removal is published.
  const ownDeleted = await call(`/admin/app-routes/${own.id}/delete`, {}, memberCookie);
  assert.deepEqual(await ownDeleted.json(), {
    ok: true,
    gatewayVersion: adminVersion + 1,
    removalPending: false,
  });
  created.splice(created.indexOf(own.id), 1);
  const removal = await view(memberCookie);
  assert.deepEqual(removal.changes, []);
  assert.equal(removal.othersPending, false);

  // SSO mode lets any active account through forward-auth; SSO_ROLES needs the role.
  const host = `nb-${suffix}.apps.hsulab.test`;
  const code = "c".repeat(43);
  const memberSession = await db.session.findFirstOrThrow({ where: { userId: memberUser.id } });
  const consent = async () => {
    await db.gatewayCode.deleteMany({ where: { appId: route.applicationId } });
    await db.gatewayCode.create({
      data: {
        codeHash: (await import("node:crypto")).createHash("sha256").update(code).digest("hex"),
        stateHash: (await import("node:crypto"))
          .createHash("sha256")
          .update("s".repeat(43))
          .digest("hex"),
        appId: route.applicationId,
        userId: memberUser.id,
        sessionId: memberSession.id,
        returnUrl: `https://${host}/lab`,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    return app.request("/api/v1/gateway-agent/redeem", {
      method: "POST",
      headers: { authorization: `Bearer ${agentToken}`, "content-type": "application/json" },
      body: JSON.stringify({ code, state: "s".repeat(43), routeId: route.id, host }),
    });
  };
  assert.equal((await consent()).status, 200, "SSO: any active account is admitted");
  const current = (await (await call("/admin/app-routes")).json()) as {
    routes: { id: string; revision: number }[];
  };
  const revision = current.routes.find((item) => item.id === route.id)!.revision;
  assert.equal(
    (
      await call(
        `/admin/app-routes/${route.id}`,
        { expectedRevision: revision, access: "SSO_ROLES" },
        adminCookie,
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal((await consent()).status, 400, "SSO_ROLES: a member without the role is refused");

  // Delete removes the route and its application.
  assert.equal((await call(`/admin/app-routes/${route.id}/delete`, {})).status, 200);
  created.length = 0;
  assert.equal(await db.application.count({ where: { id: route.applicationId } }), 0);
  assert.equal((await call(`/admin/app-routes/networks/${network.id}/delete`, {})).status, 200);
  assert.ok(
    await db.auditEvent.count({ where: { actorId: adminUser.id, action: "gateway.publish" } }),
  );

  // After a restore the agents hold newer counters; the operator step moves both past them.
  const restoredLatest = await db.gatewayConfigVersion.findFirstOrThrow({
    orderBy: { version: "desc" },
  });
  const agentGeneration = (await currentGeneration(db)) + 50;
  const agentVersion = restoredLatest.version + 5;
  const bumped = await bumpAfterRestore(db, {
    accessAbove: agentGeneration,
    configAbove: agentVersion,
    signingKey: config.GATEWAY_CONFIG_SIGNING_KEY,
  });
  assert.equal(bumped.generation, agentGeneration + 1);
  assert.equal(bumped.configVersion, agentVersion + 1);
  const renumbered = await db.gatewayConfigVersion.findUniqueOrThrow({
    where: { version: agentVersion + 1 },
  });
  const accepted = acceptConfig(renumbered, agentVersion, publicKey, config.GATEWAY_BLOCKED_CIDRS);
  assert.ok("config" in accepted, "an agent holding the newer version accepts the renumbered copy");
  const original = acceptConfig(restoredLatest, null, publicKey, config.GATEWAY_BLOCKED_CIDRS);
  assert.ok("config" in original);
  assert.deepEqual(accepted.config.routes, original.config.routes, "same content");
  assert.equal(
    (await bumpAfterRestore(db, { accessAbove: 0, configAbove: 1, signingKey: "unused" }))
      .configVersion,
    agentVersion + 1,
    "never lowers either counter",
  );

  process.stdout.write(
    "App routes: member ownership and publish gating, admin-only networks, public/private networks, blocked targets, unique hosts, guarded app editor, revisions, signed publish, agent token, SSO modes, delete.\n",
  );
} finally {
  for (const id of created) {
    const route = await db.appRoute.findUnique({ where: { id } });
    if (route) {
      await db.appRoute.delete({ where: { id } });
      await db.application.delete({ where: { id: route.applicationId } });
    }
  }
  await db.gatewayAgentReport.deleteMany({ where: { agentId: "gw-test" } });
  await db.gatewayConfigVersion.deleteMany({});
  await db.upstreamNetwork.deleteMany({});
  const people = [adminUser.id, memberUser.id, websiteUser.id];
  await db.auditEvent.deleteMany({ where: { actorId: { in: people } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.role.deleteMany({ where: { key: lab.key } });
  await db.$disconnect();
}
