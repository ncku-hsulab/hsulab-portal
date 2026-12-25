import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  verify,
  type KeyObject,
} from "node:crypto";
import { gunzipSync } from "node:zlib";
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from "jose";
import { createApp } from "../src/app.ts";
import { removeSignInMethod } from "../src/features/account/remove-sign-in-method.ts";
import { canonicalJson } from "../src/features/app-routes/gateway-config.ts";
import {
  BRIDGE_TOKEN_PREFIX,
  bridgeTokenDigest,
} from "../src/features/connect-bridge/credentials.ts";
import {
  advanceRevokedCutoff,
  directoryGeneration,
} from "../src/features/connect-bridge/directory.ts";
import { storeChainRoots } from "../src/features/connect-bridge/chain-roots.ts";
import { storeRevocations } from "../src/features/connect-bridge/revocations.ts";
import { BRIDGE_BODY_LIMIT } from "../src/features/connect-bridge/routes.ts";
import { ConnectKeys, endorsementInput } from "../src/features/connect-bridge/keys.ts";
import { processBatch } from "../src/features/connect-bridge/notify.ts";
import { catalog } from "../src/features/notifications/catalog.ts";
import type { ChannelAdapter, OutgoingMessage } from "../src/features/notifications/channels.ts";
import { deliverNotifications } from "../src/features/notifications/delivery.ts";
import { readConfig } from "../src/lib/config.ts";
import { visibleTo } from "../src/lib/realtime/events.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Its own database: run with DATABASE_URL pointing at a migrated, empty portal_s2_test.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host) || databaseUrl.pathname !== "/portal_s2_test")
  throw new Error("This integration check runs only against the local portal_s2_test database");
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("portal_s2_test must be empty");

const agentToken = "test-only-gateway-agent-token".padEnd(40, "x");
const base = {
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5173",
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  GATEWAY_AGENT_TOKEN: agentToken,
};
delete (base as Record<string, unknown>).OIDC_ISSUER;
/** Portal's member keys (P2 `memberKeys`): one that signs and one that only is listed. */
const [memberKey, oldMemberKey] = [generateKeyPairSync("ed25519"), generateKeyPairSync("ed25519")];
const rawKey = (key: KeyObject) => String(key.export({ format: "jwk" }).x);
const config = readConfig({
  ...base,
  CONNECT_SEALING_KEY: "test-only-connect-sealing-key".padEnd(40, "k"),
  CONNECT_MEMBER_KEY: memberKey.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  CONNECT_MEMBER_PUBLIC_KEYS: [memberKey, oldMemberKey].map((key) => rawKey(key.publicKey)).join(),
});
const absent = readConfig({ ...base, CONNECT_SEALING_KEY: undefined });
const origin = config.PUBLIC_ORIGIN;
const cookieName = sessionCookieName(origin);
/** The last email code sent (re-verification by email in the auth_time test). */
const sentCodes: string[] = [];
const mailer = {
  async sendCode(_to: string, code: string) {
    sentCodes.push(code);
  },
  async sendNotice() {},
};

// A fake CLI resolver: this value stands for a Portal API access token bound to a CLI session.
const cliTokens = new Map<string, { sessionId: string; userId: string }>();
const api = createApp({
  db,
  config,
  mailer,
  accessTokens: async (value) => cliTokens.get(value) ?? null,
});
const off = createApp({ db, config: absent, mailer });
const hour = 3_600_000;
/** The largest directory snapshot a machine can get: one control frame (hsulab-connect PROTOCOL.md 8.3). */
const CONTROL_FRAME = 16 * 1024 * 1024;

async function person(name: string, roles: string[], verifiedAgoMs = 0) {
  for (const key of roles)
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(Date.now() - verifiedAgoMs),
      expiresAt: new Date(Date.now() + 24 * hour),
    },
  });
  return { user, session, cookie: `${cookieName}=${token}` };
}

const asPerson = (who: { cookie: string }, init: RequestInit = {}) => ({
  ...init,
  headers: {
    cookie: who.cookie,
    origin,
    "content-type": "application/json",
    ...(init.headers as Record<string, string>),
  },
});
const asBridge = (token: string, init: RequestInit = {}) => ({
  ...init,
  headers: {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    ...(init.headers as Record<string, string>),
  },
});
const resetLimits = () => db.connectBridgeRate.deleteMany({});

const admin = await person("admin1", ["member", "admin"]);
const staleAdmin = await person("admin2", ["member", "admin"], 10 * 60_000);
const member = await person("member1", ["member"]);

// ── BridgeCredential lifecycle ───────────────────────────────────────────────

{
  const stale = await api.request(
    "/api/v1/admin/connect-bridge/credentials",
    asPerson(staleAdmin, { method: "POST" }),
  );
  assert.equal(stale.status, 403);
  assert.equal((await stale.json()).error, "recent_login_required");
  const notAdmin = await api.request(
    "/api/v1/admin/connect-bridge/credentials",
    asPerson(member, { method: "POST" }),
  );
  assert.equal(notAdmin.status, 403);
}
const created = await api.request(
  "/api/v1/admin/connect-bridge/credentials",
  asPerson(admin, { method: "POST" }),
);
assert.equal(created.status, 200);
const first = (await created.json()) as { token: string; item: { id: string; prefix: string } };
assert.ok(first.token.startsWith(BRIDGE_TOKEN_PREFIX));
const stored = await db.bridgeCredential.findUniqueOrThrow({ where: { id: first.item.id } });
assert.equal(stored.tokenHash, bridgeTokenDigest(first.token), "only the hash is kept");
assert.ok(!JSON.stringify(stored).includes(first.token));
assert.deepEqual(stored.scopes, [
  "stream:read",
  "notify:write",
  "leases:write",
  "routes:write",
  "roster:write",
]);
assert.equal(
  (
    await api.request(
      "/api/v1/admin/connect-bridge/credentials",
      asPerson(admin, { method: "POST" }),
    )
  ).status,
  409,
  "one current credential: rotate instead",
);
assert.equal(
  await db.auditEvent.count({ where: { action: "connect_bridge.credential_create" } }),
  1,
);

// ── Isolation in both directions ─────────────────────────────────────────────

{
  // The bridge credential is not a Portal API token, a gateway agent token or a session.
  const me = await api.request("/api/v1/me", asBridge(first.token));
  assert.equal(me.status, 401);
  assert.equal((await me.json()).error, "invalid_token");
  const tokenExchange = await api.request(
    "/api/v1/me/connect-token",
    asBridge(first.token, {
      method: "POST",
      body: JSON.stringify({ resource: config.CONNECT_AUDIENCE }),
    }),
  );
  assert.equal(tokenExchange.status, 401);
  const agent = await api.request(
    "/api/v1/gateway-agent/usage",
    asBridge(first.token, { method: "POST", body: JSON.stringify({ items: [] }) }),
  );
  assert.equal(agent.status, 401);
  const adminApi = await api.request(
    "/api/v1/admin/connect-bridge/credentials",
    asBridge(first.token),
  );
  assert.equal(adminApi.status, 401);
  const cookieAsBearer = await api.request("/api/v1/me", asBridge(admin.cookie.split("=")[1]!));
  assert.equal(cookieAsBearer.status, 401);

  // And the bridge accepts nothing else.
  const cliValue = "cli-access-token-value";
  cliTokens.set(cliValue, { sessionId: admin.session.id, userId: admin.user.id });
  for (const [label, init] of [
    ["session cookie", { headers: { cookie: admin.cookie } }],
    ["CLI access token", asBridge(cliValue)],
    ["gateway agent token", asBridge(agentToken)],
    ["access token", asBridge(`hsl_${"a".repeat(43)}`)],
    ["bridge-shaped unknown", asBridge(`${BRIDGE_TOKEN_PREFIX}${"b".repeat(43)}`)],
    ["no credential", {}],
  ] as const) {
    const response = await api.request("/api/v1/connect-bridge/stream", init);
    assert.equal(response.status, 401, label);
    assert.equal((await response.json()).error, "invalid_bridge_credential", label);
  }
  // A credential without the scope.
  const narrow = `${BRIDGE_TOKEN_PREFIX}${"n".repeat(43)}`;
  await db.bridgeCredential.create({
    data: {
      tokenHash: bridgeTokenDigest(narrow),
      prefix: narrow.slice(0, 12),
      scopes: ["notify:write"],
    },
  });
  const scoped = await api.request("/api/v1/connect-bridge/stream", asBridge(narrow));
  assert.equal(scoped.status, 403);
  await db.bridgeCredential.updateMany({
    where: { tokenHash: bridgeTokenDigest(narrow) },
    data: { revokedAt: new Date() },
  });
  // Failures reach the audit log, rate-limited (one row, the rest counted as suppressed).
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await db.auditEvent.count({ where: { action: "connect_bridge.auth_failed" } }), 1);
}

// ── P1 / P2: the signed directory ────────────────────────────────────────────

type Snapshot = {
  kind: "snapshot";
  generation: number;
  digest: string;
  keyId: string;
  body: string;
  signature: string;
};
const streamKeys = async () => {
  const response = await api.request("/api/v1/connect-bridge/stream-keys");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, max-age=3600");
  return (await response.json()) as {
    keys: { kid: string; x: string; kty: string; crv: string }[];
    memberKeys: { x: string }[];
  };
};
{
  const { keys, memberKeys } = await streamKeys();
  const listed = memberKeys.map((key) => key.x);
  assert.deepEqual(listed, [rawKey(memberKey.publicKey), rawKey(oldMemberKey.publicKey)]);
  assert.ok(!keys.some((key) => listed.includes(key.x)), "a STREAM key is never a member key");
}
async function checkSnapshot(snapshot: Snapshot) {
  const { keys } = await streamKeys();
  const jwk = keys.find((key) => key.kid === snapshot.keyId);
  assert.ok(jwk, "P2 publishes the signing key");
  assert.equal(jwk.kty, "OKP");
  assert.equal(jwk.crv, "Ed25519");
  const raw = Buffer.from(jwk.x, "base64url");
  assert.equal(jwk.kid, `sha256:${createHash("sha256").update(raw).digest("hex")}`);
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: jwk.x }, format: "jwk" });
  assert.ok(
    verify(null, Buffer.from(snapshot.body), key, Buffer.from(snapshot.signature, "base64url")),
  );
  const content = JSON.parse(snapshot.body) as Record<string, unknown>;
  assert.equal(canonicalJson(content), snapshot.body, "the body is canonical");
  delete content.issuedAt;
  assert.equal(snapshot.digest, createHash("sha256").update(canonicalJson(content)).digest("hex"));
  assert.equal(content.generation, snapshot.generation);
  assert.equal(content.keyId, snapshot.keyId);
  return content as {
    users: {
      id: string;
      status: string;
      roles: string[];
      admin: boolean;
      hasPasskey: boolean;
      passkeyKeyIds: string[];
      retiredRootKeyId?: string;
    }[];
    roles: { id: string; name: string }[];
    revokedSessions: { sid: string; exp: number }[];
    revocations: unknown[];
    machineRoutes: { routeId: string; machineId: string; mode: string; lease: string | null }[];
  };
}
const poll = (query = "", init: RequestInit = {}) =>
  api.request(`/api/v1/connect-bridge/stream${query}`, asBridge(first.token, init));

await resetLimits();
const boot = await poll("", { headers: { "accept-encoding": "gzip" } });
assert.equal(boot.status, 200);
assert.equal(boot.headers.get("content-encoding"), "gzip");
const bootSnapshot = JSON.parse(
  gunzipSync(Buffer.from(await boot.arrayBuffer())).toString(),
) as Snapshot;
let content = await checkSnapshot(bootSnapshot);
assert.deepEqual(
  content.users.map((user) => user.id).sort(),
  [admin.user.id, staleAdmin.user.id, member.user.id].sort(),
);
assert.ok(content.users.find((user) => user.id === admin.user.id)!.roles.length === 2, "role IDs");
assert.equal(content.machineRoutes.length, 0);
{
  // An unprompted snapshot again within the minute is refused.
  const again = await poll();
  assert.equal(again.status, 429);
  assert.ok(Number(again.headers.get("retry-after")) > 0);
  // `generation=0&digest=` is "no state" too.
  assert.equal((await poll("?generation=0&digest=")).status, 429);
  // A digest mismatch is always answered at once.
  const mismatch = await poll(`?generation=${bootSnapshot.generation}&digest=${"0".repeat(64)}`);
  assert.equal(mismatch.status, 200);
  assert.equal(((await mismatch.json()) as Snapshot).digest, bootSnapshot.digest);
  assert.equal((await poll("?generation=abc&digest=x")).status, 400);
}

// Long poll: a second one on the same credential gets 409; a change wakes the first.
const application = await db.application.create({
  data: {
    slug: "jupyter-gpu1",
    name: "Jupyter",
    category: "lab",
    type: "FORWARD_AUTH",
    url: "https://jupyter.apps.hsulab.test",
  },
});
const machineId = randomUUID();
let current = bootSnapshot;
async function changeAndPoll(change: () => Promise<unknown>, expectBump = true) {
  const before = await directoryGeneration(db);
  const abort = new AbortController();
  const waiting = poll(`?generation=${current.generation}&digest=${current.digest}`, {
    signal: abort.signal,
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  await change();
  const after = await directoryGeneration(db);
  assert.equal(after > before, expectBump, `generation ${before} → ${after}`);
  if (!expectBump) {
    // Nothing to wake it: end the poll (the client went away), which frees the credential.
    await new Promise((resolve) => setTimeout(resolve, 400));
    abort.abort();
    assert.equal((await waiting).status, 204);
    return null;
  }
  const response = await waiting;
  assert.equal(response.status, 200);
  current = (await response.json()) as Snapshot;
  return checkSnapshot(current);
}
{
  const waiting = poll(`?generation=${current.generation}&digest=${current.digest}`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const second = await poll(`?generation=${current.generation}&digest=${current.digest}`);
  assert.equal(second.status, 409);
  await db.appRoute.create({
    data: {
      id: randomUUID(),
      hostnameLabel: "jupyter-gpu1",
      applicationId: application.id,
      machineId,
      machineService: "jupyter",
      machineMode: "AUTO",
      leaseKind: "TEMPORARY",
      leaseExpiresAt: new Date(Date.now() + 120_000),
    },
  });
  const woke = await waiting;
  assert.equal(woke.status, 200);
  current = (await woke.json()) as Snapshot;
  content = await checkSnapshot(current);
  assert.deepEqual(
    content.machineRoutes.map((route) => [route.machineId, route.mode, route.lease]),
    [[machineId, "AUTO", "TEMPORARY"]],
  );
  assert.equal(
    (content.machineRoutes[0] as unknown as { host: string }).host,
    "jupyter-gpu1.apps.hsulab.test",
  );
}
const route = await db.appRoute.findFirstOrThrow({ where: { hostnameLabel: "jupyter-gpu1" } });
// Trigger coverage.
content = (await changeAndPoll(() =>
  db.appRoute.update({ where: { id: route.id }, data: { machineMode: "TUNNEL" } }),
))!;
assert.equal(content.machineRoutes[0]!.mode, "TUNNEL");
// A lease renewal is not a directory change.
await changeAndPoll(
  () =>
    db.appRoute.update({
      where: { id: route.id },
      data: { leaseExpiresAt: new Date(Date.now() + 120_000), lastSeenAt: new Date() },
    }),
  false,
);
content = (await changeAndPoll(() =>
  db.appRoute.update({
    where: { id: route.id },
    data: {
      machineId: null,
      machineService: null,
      machineMode: null,
      upstreamScheme: "http",
      upstreamHost: "10.70.0.20",
      upstreamPort: 8888,
    },
  }),
))!;
assert.equal(content.machineRoutes.length, 0, "a detach shows as removed");
await db.appRoute.update({
  where: { id: route.id },
  data: {
    machineId,
    machineService: "jupyter",
    machineMode: "DIRECT",
    upstreamScheme: null,
    upstreamHost: null,
    upstreamPort: null,
  },
});
current = (await (
  await poll(`?generation=${current.generation}&digest=${current.digest}`)
).json()) as Snapshot;
assert.equal((await checkSnapshot(current)).machineRoutes.length, 1, "attached again");
content = (await changeAndPoll(() => db.appRoute.delete({ where: { id: route.id } })))!;
assert.equal(content.machineRoutes.length, 0, "a delete (old row) bumps and removes it");
content = (await changeAndPoll(() =>
  db.user.update({ where: { id: member.user.id }, data: { status: "DISABLED" } }),
))!;
assert.equal(content.users.find((user) => user.id === member.user.id)!.status, "DISABLED");
content = (await changeAndPoll(() =>
  db.session.update({ where: { id: staleAdmin.session.id }, data: { revokedAt: new Date() } }),
))!;
assert.deepEqual(
  content.revokedSessions.map((row) => row.sid),
  [staleAdmin.session.id],
);
assert.equal(typeof content.revokedSessions[0]!.exp, "number");
// Revoked sessions leave once expired (housekeeping moves the cutoff).
await db.session.update({
  where: { id: staleAdmin.session.id },
  data: { expiresAt: new Date(Date.now() - 1000) },
});
assert.equal(await advanceRevokedCutoff(db), true);
assert.equal(await advanceRevokedCutoff(db), false, "nothing more to move");
{
  const response = await poll(`?generation=${current.generation}&digest=${current.digest}`);
  current = (await response.json()) as Snapshot;
  content = await checkSnapshot(current);
  assert.equal(content.revokedSessions.length, 0);
}
await db.user.update({ where: { id: member.user.id }, data: { status: "ACTIVE" } });

// users[].admin follows role changes, by the same rule as the P6 `admin` claim.
{
  current = (await (
    await poll(`?generation=${current.generation}&digest=${current.digest}`)
  ).json()) as Snapshot;
  content = await checkSnapshot(current);
  const adminOf = (id: string) => content.users.find((user) => user.id === id)!.admin;
  assert.equal(adminOf(admin.user.id), true);
  assert.equal(adminOf(member.user.id), false);
  const adminRole = await db.role.findUniqueOrThrow({ where: { key: "admin" } });
  content = (await changeAndPoll(() =>
    db.userRole.create({ data: { userId: member.user.id, roleId: adminRole.id } }),
  ))!;
  assert.equal(adminOf(member.user.id), true, "granting the admin role flips it");
  content = (await changeAndPoll(() =>
    db.userRole.delete({
      where: { userId_roleId: { userId: member.user.id, roleId: adminRole.id } },
    }),
  ))!;
  assert.equal(adminOf(member.user.id), false, "removing it flips it back");
  // Renaming the role's key away from `admin` (Role trigger) also flips it.
  content = (await changeAndPoll(() =>
    db.role.update({ where: { id: adminRole.id }, data: { key: "admin-renamed" } }),
  ))!;
  assert.equal(adminOf(admin.user.id), false);
  content = (await changeAndPoll(() =>
    db.role.update({ where: { id: adminRole.id }, data: { key: "admin" } }),
  ))!;
  assert.equal(adminOf(admin.user.id), true);
}

// users[].hasPasskey follows passkey registration and removal; /me/passkeys shows the keys.
{
  const hasPasskey = (id: string) => content.users.find((user) => user.id === id)!.hasPasskey;
  assert.equal(hasPasskey(member.user.id), false);
  const cose = Buffer.from(
    "a50102032620012158200000000000000000000000000000000000000000000000000000000000000022582000",
    "hex",
  );
  content = (await changeAndPoll(() =>
    db.passkeyCredential.create({
      data: {
        userId: member.user.id,
        credentialId: "Y3JlZC1tZW1iZXI",
        publicKey: cose,
        counter: 0,
        transports: ["internal"],
        deviceType: "multiDevice",
        backedUp: true,
      },
    }),
  ))!;
  assert.equal(hasPasskey(member.user.id), true, "registering one bumps and sets it");
  const listed = (await (await api.request("/api/v1/me/passkeys", asPerson(member))).json()) as {
    credentialId: string;
    publicKey: string;
  }[];
  assert.deepEqual(
    listed.map((item) => [item.credentialId, item.publicKey]),
    [["Y3JlZC1tZW1iZXI", cose.toString("base64url")]],
  );
  const others = (await (
    await api.request("/api/v1/me/passkeys", asPerson(admin))
  ).json()) as unknown[];
  assert.equal(others.length, 0, "only the owner's own passkeys");
  content = (await changeAndPoll(() =>
    db.passkeyCredential.deleteMany({ where: { userId: member.user.id } }),
  ))!;
  assert.equal(hasPasskey(member.user.id), false, "removing it bumps and clears it");
}

// users[].passkeyKeyIds: the signing-capable passkeys (ES256/EdDSA) by COSE key ID, sorted;
// adding, reassigning and removing one bumps the generation.
{
  const listed = (id: string) => content.users.find((user) => user.id === id)!;
  const keyIds = (id: string) => listed(id).passkeyKeyIds;
  assert.deepEqual(keyIds(member.user.id), []);
  const es256 = (fill: number) =>
    Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.alloc(32, fill),
      Buffer.from("225820", "hex"),
      Buffer.alloc(32, fill + 1),
    ]);
  // RS256 (alg -257): signs in, cannot sign for Connect, so it is not listed.
  const rs256 = Buffer.concat([
    Buffer.from("a401030339010020590100", "hex"),
    Buffer.alloc(256, 7),
    Buffer.from("2143010001", "hex"),
  ]);
  const keyId = (cose: Buffer) => `sha256:${createHash("sha256").update(cose).digest("hex")}`;
  const passkey = (credentialId: string, cose: Buffer) => ({
    userId: member.user.id,
    credentialId,
    publicKey: new Uint8Array(cose),
    counter: 0,
    transports: ["internal"],
    deviceType: "multiDevice",
    backedUp: true,
  });
  const [one, two] = [es256(1), es256(9)];
  content = (await changeAndPoll(() =>
    db.passkeyCredential.createMany({
      data: [passkey("a2V5LW9uZQ", one), passkey("a2V5LXR3bw", two), passkey("a2V5LXJzYQ", rs256)],
    }),
  ))!;
  assert.equal(content.users.find((user) => user.id === member.user.id)!.hasPasskey, true);
  assert.deepEqual(keyIds(member.user.id), [keyId(one), keyId(two)].sort(), "signing ones, sorted");
  content = (await changeAndPoll(() =>
    db.passkeyCredential.update({
      where: { credentialId: "a2V5LXR3bw" },
      data: { userId: staleAdmin.user.id },
    }),
  ))!;
  assert.deepEqual(keyIds(member.user.id), [keyId(one)], "reassigning bumps");
  assert.deepEqual(keyIds(staleAdmin.user.id), [keyId(two)]);
  content = (await changeAndPoll(() =>
    db.passkeyCredential.deleteMany({
      where: { userId: { in: [member.user.id, staleAdmin.user.id] } },
    }),
  ))!;
  assert.deepEqual(keyIds(member.user.id), [], "removing bumps and clears");
  assert.deepEqual(keyIds(staleAdmin.user.id), []);

  // A chain root stays listed from its registration to a new root, removed or not, revoked or not.
  const userId = member.user.id;
  await changeAndPoll(() =>
    storeChainRoots(db, [{ userId, rootKeyId: keyId(one), generation: 1 }]),
  );
  content = (await changeAndPoll(() =>
    db.passkeyCredential.create({ data: passkey("a2V5LXJvb3Q", one) }),
  ))!;
  assert.equal("retiredRootKeyId" in listed(userId), false, "a registered root is not retired");
  // A verified email: the last Passkey may be removed.
  const { emailVerifiedAt } = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!emailVerifiedAt)
    await changeAndPoll(() =>
      db.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } }),
    );
  const credential = await db.passkeyCredential.findUniqueOrThrow({
    where: { credentialId: "a2V5LXJvb3Q" },
  });
  const remove = () => removeSignInMethod(db, userId, { kind: "passkey", id: credential.id }, []);
  content = (await changeAndPoll(remove))!;
  assert.deepEqual(keyIds(userId), [keyId(one)], "removed, not revoked: still bound to the member");
  assert.equal(listed(userId).retiredRootKeyId, keyId(one), "and named as not registered");
  assert.equal(listed(userId).hasPasskey, false);
  const revocation = {
    chainSeq: 2,
    headHash: "h".repeat(43),
    envelope: { payload: "", signatures: [] },
  };
  content = (await changeAndPoll(() =>
    storeRevocations(db, [{ userId, keyId: keyId(one), ...revocation }]),
  ))!;
  assert.deepEqual(keyIds(userId), [keyId(one)], "a revocation changes nothing about that");
  assert.equal(listed(userId).retiredRootKeyId, keyId(one));
  content = (await changeAndPoll(() =>
    storeChainRoots(db, [{ userId, rootKeyId: keyId(two), generation: 2 }]),
  ))!;
  assert.deepEqual(keyIds(userId), [], "a new chain root replaces it");
  assert.equal("retiredRootKeyId" in listed(userId), false);

  // The largest set one request carries is stored without its bad entry, and Connect can read the snapshot.
  const link = { payload: "p".repeat(1_100), signatures: [{ type: "webauthn", signature: "s" }] };
  const signed = { ...revocation.envelope, chains: [{ links: Array(50).fill(link) }] };
  const entry = (index: number) => ({
    userId,
    keyId: `sha256:${index.toString(16).padStart(64, "0")}`,
    ...revocation,
    envelope: signed,
  });
  const entrySize = JSON.stringify(entry(100)).length + 1;
  const full = Array.from({ length: Math.floor(BRIDGE_BODY_LIMIT / entrySize) - 1 }, (_, i) =>
    entry(i),
  );
  const send = (revocations: unknown[]) =>
    api.request(
      "/api/v1/connect-bridge/revocations",
      asBridge(first.token, { method: "POST", body: JSON.stringify({ revocations }) }),
    );
  const bad = { userId, keyId: `sha256:${"b".repeat(64)}` };
  content = (await changeAndPoll(async () => {
    const response = await send([bad, ...full]);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      stored: full.length,
      refused: [{ ...bad, code: "invalid_entry" }],
    });
  }))!;
  assert.equal(content.revocations.length, full.length + 1);
  const snapshotSize = Buffer.byteLength(JSON.stringify(current));
  assert.ok(snapshotSize < CONTROL_FRAME, `the snapshot reaches the machines (${snapshotSize})`);
  assert.equal((await send([...full, ...full])).status, 413);
}

// A credential revoked during the long poll gets no snapshot when the wait ends.
{
  const waiting = poll(`?generation=${current.generation}&digest=${current.digest}`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  await db.bridgeCredential.update({
    where: { id: first.item.id },
    data: { revokedAt: new Date() },
  });
  await db.connectDirectoryState.update({
    where: { id: 1 },
    data: { generation: { increment: 1 } },
  });
  const answer = await waiting;
  assert.equal(answer.status, 401, "re-checked after the wait, before signing");
  assert.deepEqual(await answer.json(), { error: "invalid_bridge_credential" });
  await db.bridgeCredential.update({ where: { id: first.item.id }, data: { revokedAt: null } });
  const fresh = await poll(`?generation=${current.generation}&digest=${current.digest}`);
  assert.equal(fresh.status, 200);
  current = (await fresh.json()) as Snapshot;
}

// ── Rotation and revoke ──────────────────────────────────────────────────────

const rotated = await api.request(
  "/api/v1/admin/connect-bridge/credentials/rotate",
  asPerson(admin, { method: "POST", body: JSON.stringify({ overlapMinutes: 60 }) }),
);
assert.equal(rotated.status, 200);
const second = (await rotated.json()) as {
  token: string;
  item: { id: string };
  previousValidUntil: string;
};
assert.ok(new Date(second.previousValidUntil).getTime() > Date.now() + 59 * 60_000);
const keysCall = (token: string) =>
  api.request(
    "/api/v1/connect-bridge/leases/renew",
    asBridge(token, { method: "POST", body: JSON.stringify({ routeIds: [] }) }),
  );
await resetLimits();
assert.equal((await keysCall(first.token)).status, 200, "old one works during the overlap");
await resetLimits();
assert.equal((await keysCall(second.token)).status, 200);
const third = (await (
  await api.request(
    "/api/v1/admin/connect-bridge/credentials/rotate",
    asPerson(admin, { method: "POST", body: "{}" }),
  )
).json()) as { token: string; item: { id: string } };
await resetLimits();
assert.equal(
  (await keysCall(first.token)).status,
  401,
  "an older predecessor ends at the next rotation",
);
await resetLimits();
assert.equal((await keysCall(second.token)).status, 200);
const zero = (await (
  await api.request(
    "/api/v1/admin/connect-bridge/credentials/rotate",
    asPerson(admin, { method: "POST", body: JSON.stringify({ overlapMinutes: 0 }) }),
  )
).json()) as { token: string; item: { id: string } };
await resetLimits();
assert.equal((await keysCall(third.token)).status, 401, "overlap 0 ends it at once");
assert.equal(
  (
    await api.request(
      `/api/v1/admin/connect-bridge/credentials/${zero.item.id}/revoke`,
      asPerson(admin, { method: "POST" }),
    )
  ).status,
  200,
);
await resetLimits();
assert.equal((await keysCall(zero.token)).status, 401, "revoke is immediate");
const live = (await (
  await api.request("/api/v1/admin/connect-bridge/credentials", asPerson(admin, { method: "POST" }))
).json()) as { token: string };
const bridge = live.token;
assert.equal(
  await db.auditEvent.count({ where: { action: "connect_bridge.credential_rotate" } }),
  3,
);
assert.equal(
  await db.auditEvent.count({ where: { action: "connect_bridge.credential_revoke" } }),
  1,
);

// ── P3 notify ────────────────────────────────────────────────────────────────

const disabled = await person("gone1", ["member"]);
await db.user.update({ where: { id: disabled.user.id }, data: { status: "DISABLED" } });
const requestId = randomUUID();
const requestData = {
  requestId,
  machineId,
  machineName: "gpu1",
  requesterUserId: member.user.id,
  permissions: ["SSH", "FORWARD"],
  sshAccounts: ["xiaoming"],
  durationSec: 4 * 3600,
  reason: "thesis run",
  expiresAt: new Date(Date.now() + 24 * hour).toISOString(),
};
const denyUrl = `${config.CONNECT_AUDIENCE}/api/v1/requests/${requestId}/deny`;
const events = [
  {
    id: `connect.access_request:${requestId}:${admin.user.id}`,
    topic: "connect.access_request",
    recipient: admin.user.id,
    data: requestData,
    actions: [
      { id: "deny", method: "POST", url: denyUrl, token: "eyJhbGciOiJFUzI1NiJ9.test-only.sig" },
    ],
  },
  {
    id: "evt-wrong-target",
    topic: "connect.access_request",
    recipient: staleAdmin.user.id,
    data: requestData,
    actions: [
      { id: "deny", method: "POST", url: "https://evil.example/deny", token: "x".repeat(20) },
    ],
  },
  {
    id: "evt-disabled",
    topic: "connect.grant_ended",
    recipient: disabled.user.id,
    data: { grantId: randomUUID(), machineId, by: "revoke" },
  },
  {
    id: "evt-unknown",
    topic: "connect.grant_ended",
    recipient: randomUUID(),
    data: { grantId: randomUUID(), machineId },
  },
  { id: "evt-topic", topic: "security.new_sign_in", recipient: admin.user.id, data: {} },
  {
    id: "evt-data",
    topic: "connect.access_decided",
    recipient: member.user.id,
    data: { requestId },
  },
];
await resetLimits();
const notified = await api.request(
  "/api/v1/connect-bridge/notify",
  asBridge(bridge, { method: "POST", body: JSON.stringify({ events }) }),
);
assert.equal(notified.status, 200);
const outcome = (await notified.json()) as {
  accepted: string[];
  duplicates: string[];
  dropped: { id: string; reason: string }[];
  ignoredActions: string[];
};
assert.deepEqual(outcome.accepted, [events[0]!.id, "evt-wrong-target"]);
assert.deepEqual(Object.fromEntries(outcome.dropped.map((row) => [row.id, row.reason])), {
  "evt-disabled": "inactive_recipient",
  "evt-unknown": "unknown_recipient",
  "evt-topic": "unknown_topic",
  "evt-data": "invalid_event",
});
assert.deepEqual(outcome.ignoredActions, ["evt-wrong-target"]);
{
  const row = await db.notification.findFirstOrThrow({
    where: { recipientId: admin.user.id, topic: "connect.access_request" },
    include: { forwards: true },
  });
  assert.equal(row.category, "connect");
  assert.equal(row.url, `/connect/requests/${requestId}`);
  assert.equal(row.actorId, member.user.id, "the requester is the actor");
  assert.equal(row.forwards.length, 1);
  assert.equal(row.forwards[0]!.url, denyUrl);
  assert.ok(!row.forwards[0]!.sealed.includes("test-only"), "the token is sealed");
  assert.equal(
    await db.notificationForward.count({
      where: { notification: { recipientId: staleAdmin.user.id } },
    }),
    0,
  );
}
{
  // ≤ 1 request per 10 s.
  const soon = await api.request(
    "/api/v1/connect-bridge/notify",
    asBridge(bridge, { method: "POST", body: JSON.stringify({ events: events.slice(0, 1) }) }),
  );
  assert.equal(soon.status, 429);
  assert.ok(Number(soon.headers.get("retry-after")) >= 1);
  // Idempotent by event ID.
  await resetLimits();
  const again = await api.request(
    "/api/v1/connect-bridge/notify",
    asBridge(bridge, { method: "POST", body: JSON.stringify({ events: events.slice(0, 2) }) }),
  );
  const repeat = (await again.json()) as { accepted: string[]; duplicates: string[] };
  assert.deepEqual(repeat.accepted, []);
  assert.deepEqual(repeat.duplicates, [events[0]!.id, "evt-wrong-target"]);
  assert.equal(await db.notification.count({ where: { topic: "connect.access_request" } }), 2);
  // ≤ 200 events per request.
  await resetLimits();
  const tooMany = await api.request(
    "/api/v1/connect-bridge/notify",
    asBridge(bridge, {
      method: "POST",
      body: JSON.stringify({
        events: Array.from({ length: 201 }, (_, index) => ({ ...events[2]!, id: `bulk-${index}` })),
      }),
    }),
  );
  assert.equal(tooMany.status, 400);
  assert.equal((await tooMany.json()).error, "too_many_events");
  // ≤ 2,000 events per hour; a refused batch writes and counts nothing.
  await resetLimits();
  await db.connectBridgeRate.create({
    data: { key: "notify:events", windowStart: new Date(), count: 1990 },
  });
  const batch = Array.from({ length: 20 }, (_, index) => ({
    ...events[2]!,
    id: `hourly-${index}`,
  }));
  const hourly = await processBatch(db, { config }, batch);
  assert.ok("retryAfterSeconds" in hourly && hourly.retryAfterSeconds > 60);
  assert.equal(await db.connectNotifyEvent.count({ where: { id: { startsWith: "hourly-" } } }), 0);
  const rate = await db.connectBridgeRate.findUniqueOrThrow({ where: { key: "notify:events" } });
  assert.equal(rate.count, 1990);
}

// D4: the push carries 核准 (opens) and 拒絕 (forwarded to Connect), and the token goes after delivery.
{
  await db.pushSubscription.create({
    data: {
      userId: admin.user.id,
      endpoint: "https://push.example.test/1",
      p256dh: "p",
      auth: "a",
      label: "test",
    },
  });
  const sent: OutgoingMessage[] = [];
  const push: ChannelAdapter = {
    respectsQuietHours: false,
    async send(recipient, message) {
      if (recipient.id === admin.user.id) sent.push(message);
      return { status: "sent" };
    },
  };
  const email: ChannelAdapter = {
    respectsQuietHours: false,
    async send() {
      return { status: "sent" };
    },
  };
  await deliverNotifications(db, {
    channels: { EMAIL: email, PUSH: push },
    topics: catalog,
    origin,
    forwardSecret: config.CONNECT_SEALING_KEY,
  });
  const message = sent.find((item) => item.path === `/connect/requests/${requestId}`);
  assert.ok(message);
  assert.deepEqual(message.actions, [
    { action: "approve", title: "核准", kind: "open" },
    { action: "deny", title: "拒絕", kind: "forward" },
  ]);
  assert.equal(message.token, undefined, "no Portal action token");
  assert.deepEqual(message.forward, [
    { action: "deny", url: denyUrl, token: "eyJhbGciOiJFUzI1NiJ9.test-only.sig", done: "已拒絕" },
  ]);
  assert.equal(await db.notificationForward.count(), 0, "removed once the push settled");
}

// connect.grant_added: the owner hears about every accepted grant (no action button).
{
  await resetLimits();
  const grant = {
    machineId,
    machineName: "gpu1",
    granteeName: "王小明",
    permissions: ["SSH"],
    sshAccounts: ["xiaoming"],
    until: new Date(Date.now() + 4 * hour).toISOString(),
    fingerprint: "apple river stone cloud",
  };
  const response = await api.request(
    "/api/v1/connect-bridge/notify",
    asBridge(bridge, {
      method: "POST",
      body: JSON.stringify({
        events: [
          { id: "grant-1", topic: "connect.grant_added", recipient: admin.user.id, data: grant },
          {
            id: "grant-permanent",
            topic: "connect.grant_added",
            recipient: admin.user.id,
            data: { ...grant, until: null, fingerprint: "fe96 7d41 55c8 13f5" },
          },
          {
            id: "grant-extra",
            topic: "connect.grant_added",
            recipient: admin.user.id,
            data: { ...grant, extra: 1 },
          },
          {
            id: "grant-name",
            topic: "connect.grant_added",
            recipient: admin.user.id,
            data: { ...grant, machineName: "../x" },
          },
          {
            id: "grant-until",
            topic: "connect.grant_added",
            recipient: admin.user.id,
            data: { ...grant, until: "tomorrow" },
          },
          {
            id: "grant-action",
            topic: "connect.grant_added",
            recipient: member.user.id,
            data: grant,
            actions: [{ id: "deny", method: "POST", url: denyUrl, token: "t".repeat(20) }],
          },
        ],
      }),
    }),
  );
  assert.equal(response.status, 200);
  const result = (await response.json()) as {
    accepted: string[];
    dropped: { id: string; reason: string }[];
    ignoredActions: string[];
  };
  assert.deepEqual(result.accepted, ["grant-1", "grant-permanent", "grant-action"]);
  assert.deepEqual(
    result.dropped.map((row) => [row.id, row.reason]),
    [
      ["grant-extra", "invalid_event"],
      ["grant-name", "invalid_event"],
      ["grant-until", "invalid_event"],
    ],
  );
  assert.deepEqual(result.ignoredActions, ["grant-action"], "no button on grant_added");
  const rows = await db.notification.findMany({
    where: { topic: "connect.grant_added" },
    include: { deliveries: true, forwards: true },
  });
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.url, "/connect/m/gpu1/access");
    assert.equal(row.category, "connect");
    assert.deepEqual(
      row.deliveries.map((item) => item.channel).sort(),
      ["PUSH"],
      "email is opt-in",
    );
    assert.equal(row.forwards.length, 0);
  }
}

// ── P4 leases ────────────────────────────────────────────────────────────────

{
  const make = async (
    label: string,
    lease: "TEMPORARY" | "SERVICE" | null,
    expiresAt: Date | null,
  ) => {
    const app = await db.application.create({
      data: {
        slug: label,
        name: label,
        category: "lab",
        type: "FORWARD_AUTH",
        url: `https://${label}.apps.hsulab.test`,
      },
    });
    return db.appRoute.create({
      data: {
        hostnameLabel: label,
        upstreamScheme: "http",
        upstreamHost: "10.70.0.21",
        upstreamPort: 80,
        applicationId: app.id,
        leaseKind: lease,
        leaseExpiresAt: expiresAt,
      },
    });
  };
  const temporary = await make("temp1", "TEMPORARY", new Date(Date.now() + 30_000));
  const service = await make("svc1", "SERVICE", null);
  const expired = await make("old1", "TEMPORARY", new Date(Date.now() - 1000));
  const plain = await make("plain1", null, null);
  await resetLimits();
  const renew = await api.request(
    "/api/v1/connect-bridge/leases/renew",
    asBridge(bridge, {
      method: "POST",
      body: JSON.stringify({
        routeIds: [temporary.id, service.id, expired.id, plain.id, randomUUID()],
      }),
    }),
  );
  assert.equal(renew.status, 200);
  const result = (await renew.json()) as { renewed: string[]; ignored: string[] };
  assert.deepEqual(result.renewed, [temporary.id]);
  assert.equal(result.ignored.length, 4);
  const after = await db.appRoute.findUniqueOrThrow({ where: { id: temporary.id } });
  assert.ok(after.leaseExpiresAt!.getTime() > Date.now() + 100_000);
  assert.equal(
    (await db.appRoute.findUniqueOrThrow({ where: { id: expired.id } })).leaseExpiresAt!.getTime() <
      Date.now(),
    true,
  );
  const soon = await api.request(
    "/api/v1/connect-bridge/leases/renew",
    asBridge(bridge, { method: "POST", body: JSON.stringify({ routeIds: [] }) }),
  );
  assert.equal(soon.status, 429);
  await resetLimits();
  const tooMany = await api.request(
    "/api/v1/connect-bridge/leases/renew",
    asBridge(bridge, {
      method: "POST",
      body: JSON.stringify({ routeIds: Array.from({ length: 1001 }, () => randomUUID()) }),
    }),
  );
  assert.equal(tooMany.status, 400);
}

// ── P5 machine events ────────────────────────────────────────────────────────

{
  await db.upstreamNetwork.create({ data: { cidr: "10.70.0.0/16", label: "lab" } });
  const send = (event: unknown) =>
    api.request(
      "/api/v1/connect-bridge/machine-events",
      asBridge(bridge, { method: "POST", body: JSON.stringify(event) }),
    );
  const outside = await send({
    type: "machine.addresses_changed",
    machineId,
    services: [{ service: "jupyter", directCandidate: "192.168.9.9:8888" }],
  });
  assert.equal(outside.status, 422);
  assert.deepEqual(await outside.json(), {
    error: "invalid_direct_candidate",
    code: "network_not_approved",
    service: "jupyter",
  });
  const loopback = await send({
    type: "machine.addresses_changed",
    machineId,
    services: [{ service: "ssh", directCandidate: "127.0.0.1:22" }],
  });
  assert.equal((await loopback.json()).code, "blocked_target");
  const malformed = await send({
    type: "machine.addresses_changed",
    machineId,
    services: [{ service: "web", directCandidate: "gpu1.local:80" }],
  });
  assert.equal((await malformed.json()).code, "invalid_candidate");
  const unchanged = await db.auditEvent.count({ where: { action: "app_route.machine_address" } });
  assert.equal(unchanged, 0, "a refused event changes nothing");

  // Routes attached to the machine (two services) and one to another machine.
  const attach = async (label: string, service: string, machine = machineId) => {
    const app = await db.application.create({
      data: {
        slug: `route-${label}`,
        name: label,
        category: "lab",
        type: "FORWARD_AUTH",
        url: `https://${label}.apps.hsulab.test/`,
        ownerId: member.user.id,
      },
    });
    return db.appRoute.create({
      data: {
        hostnameLabel: label,
        applicationId: app.id,
        machineId: machine,
        machineService: service,
        machineMode: "AUTO",
      },
    });
  };
  const nb = await attach("nb", "jupyter");
  const nb2 = await attach("nb2", "jupyter");
  const tb = await attach("tb", "tensorboard");
  const elsewhere = await attach("elsewhere", "jupyter", randomUUID());
  const candidates = async () =>
    Object.fromEntries(
      (
        await db.appRoute.findMany({
          where: { machineId: { not: null } },
          select: { hostnameLabel: true, machineDirectCandidate: true },
        })
      ).map((row) => [row.hostnameLabel, row.machineDirectCandidate]),
    );

  await resetLimits();
  // The coalescer's batch order is tested directly in machine-upstream.test.ts. Here, check
  // the HTTP write and its audit without assuming how quickly two requests can reach PostgreSQL.
  const addresses = await send({
    type: "machine.addresses_changed",
    machineId,
    services: [
      { service: "jupyter", directCandidate: "10.70.0.20:8888" },
      { service: "ssh", directCandidate: null },
    ],
  });
  assert.equal(addresses.status, 200);
  assert.deepEqual(await addresses.json(), { routes: 2 });
  assert.deepEqual(await candidates(), {
    nb: "10.70.0.20:8888",
    nb2: "10.70.0.20:8888",
    tb: null,
    elsewhere: null,
  });
  const addressAudits = await db.auditEvent.findMany({
    where: { action: "app_route.machine_address" },
  });
  assert.equal(addressAudits.length, 2, "one audit per changed route");
  assert.ok(addressAudits.every((row) => (row.detail as { source?: string }).source === "MACHINE"));
  // The same addresses again change nothing.
  assert.deepEqual(
    await (
      await send({
        type: "machine.addresses_changed",
        machineId,
        services: [{ service: "jupyter", directCandidate: "10.70.0.20:8888" }],
      })
    ).json(),
    { routes: 0 },
  );

  // service.removed deletes that service's routes through the normal delete.
  const removedService = await send({ type: "service.removed", machineId, service: "jupyter" });
  assert.equal(removedService.status, 200);
  assert.deepEqual(await removedService.json(), { routes: 2 });
  assert.equal(await db.appRoute.count({ where: { id: { in: [nb.id, nb2.id] } } }), 0);
  assert.equal(
    await db.application.count({ where: { slug: { in: ["route-nb", "route-nb2"] } } }),
    0,
    "their Portal entries go with them",
  );
  const deleted = await db.auditEvent.findFirstOrThrow({
    where: { action: "app_route.delete", targetId: nb.id },
  });
  assert.deepEqual(
    [
      (deleted.detail as { source?: string }).source,
      (deleted.detail as { reason?: string }).reason,
      (deleted.detail as { ownerId?: string }).ownerId,
    ],
    ["MACHINE", "service_removed", member.user.id],
  );

  // machine.removed deletes the rest of that machine's routes, and only those; P1 follows.
  const beforeRemoval = await directoryGeneration(db);
  const removedMachine = await send({ type: "machine.removed", machineId });
  assert.deepEqual(await removedMachine.json(), { routes: 1 });
  assert.equal(await db.appRoute.count({ where: { id: tb.id } }), 0);
  assert.equal(await db.appRoute.count({ where: { id: elsewhere.id } }), 1);
  assert.ok((await directoryGeneration(db)) > beforeRemoval, "the stream learns of it");
  assert.deepEqual(await (await send({ type: "machine.removed", machineId })).json(), {
    routes: 0,
  });
  assert.equal((await send({ type: "machine.renamed", machineId })).status, 400);
  await db.appRoute.delete({ where: { id: elsewhere.id } });
}

// ── Attaching routes to machines (D12) and the P1 stream ────────────────────

{
  const routeBody = (machine: unknown) =>
    JSON.stringify({
      name: "Notebook",
      hostnameLabel: "notebook",
      ingress: "INTERNAL",
      upstream: null,
      machine,
      enabled: true,
      access: "SSO",
      accessRoles: [],
      sourceAllowlist: [],
      listed: false,
      directoryRoles: [],
    });
  const target = { machineId, service: "jupyter", mode: "AUTO" };
  // A removed machine can never confirm a service: refused.
  const refused = await api.request(
    "/api/v1/admin/app-routes",
    asPerson(admin, { method: "POST", body: routeBody(target) }),
  );
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), { error: "service_not_public" });
  // A machine Connect has not told Portal about yet: the route is saved and waits for the
  // machine (no gateway serves it until then).
  const early = await api.request(
    "/api/v1/admin/app-routes",
    asPerson(admin, {
      method: "POST",
      body: routeBody({ ...target, machineId: randomUUID() }),
    }),
  );
  assert.equal(early.status, 200);
  const waiting = (await early.json()) as { id: string; status: string; statusReason: string };
  assert.deepEqual(
    [waiting.status, waiting.statusReason],
    ["waiting_machine", "service_not_public"],
  );
  assert.equal(
    (
      await api.request(
        `/api/v1/admin/app-routes/${waiting.id}/delete`,
        asPerson(admin, { method: "POST", body: "{}" }),
      )
    ).status,
    200,
  );
  assert.equal(await db.appRoute.count({ where: { hostnameLabel: "notebook" } }), 0);
  const both = await api.request(
    "/api/v1/admin/app-routes",
    asPerson(admin, {
      method: "POST",
      body: routeBody(target).replace(
        '"upstream":null',
        '"upstream":{"scheme":"http","host":"10.70.0.9","port":80,"insecure":false}',
      ),
    }),
  );
  assert.deepEqual(await both.json(), { error: "invalid_target" }, "exactly one target");

  const asked: unknown[] = [];
  const attaching = createApp({
    db,
    config,
    mailer,
    machineServices: {
      async attachProblem(item) {
        asked.push(item);
        return item.service === "jupyter" ? null : "machine_owner_required";
      },
    },
  });
  const latest = async () => {
    const response = await api.request(
      `/api/v1/connect-bridge/stream?generation=${current.generation}&digest=${current.digest}`,
      asBridge(bridge),
    );
    assert.equal(response.status, 200);
    current = (await response.json()) as Snapshot;
    return (await checkSnapshot(current)).machineRoutes;
  };
  const created = await attaching.request(
    "/api/v1/admin/app-routes",
    asPerson(admin, { method: "POST", body: routeBody(target) }),
  );
  assert.equal(created.status, 200);
  const route = (await created.json()) as {
    id: string;
    upstream: unknown;
    machine: { machineId: string; mode: string; directCandidate: string | null };
    receipt: { revision: number };
  };
  assert.equal(route.upstream, null);
  assert.deepEqual(route.machine, { ...target, directCandidate: null });
  assert.deepEqual(asked, [{ machineId, service: "jupyter", actorId: admin.user.id }]);
  assert.deepEqual(
    (await latest()).map((item) => [item.routeId, item.machineId, item.mode]),
    [[route.id, machineId, "AUTO"]],
    "attach reaches the stream",
  );
  const other = await attaching.request(
    `/api/v1/admin/app-routes/${route.id}`,
    asPerson(admin, {
      method: "PATCH",
      body: JSON.stringify({
        expectedRevision: route.receipt.revision,
        machine: { ...target, service: "ssh" },
      }),
    }),
  );
  assert.deepEqual(await other.json(), { error: "machine_owner_required" });
  // A mode change on the same service is not a new attachment.
  const tunnel = await attaching.request(
    `/api/v1/admin/app-routes/${route.id}`,
    asPerson(admin, {
      method: "PATCH",
      body: JSON.stringify({
        expectedRevision: route.receipt.revision,
        machine: { ...target, mode: "TUNNEL" },
      }),
    }),
  );
  assert.equal(tunnel.status, 200);
  assert.equal(asked.length, 2);
  assert.equal((await latest())[0]!.mode, "TUNNEL");
  // Detach: an IP upstream instead (the machine target is cleared with it).
  const detached = await attaching.request(
    `/api/v1/admin/app-routes/${route.id}`,
    asPerson(admin, {
      method: "PATCH",
      body: JSON.stringify({
        expectedRevision: route.receipt.revision + 1,
        upstream: { scheme: "http", host: "10.70.0.9", port: 80, insecure: false },
      }),
    }),
  );
  assert.equal(detached.status, 200);
  assert.equal(((await detached.json()) as { machine: unknown }).machine, null);
  assert.deepEqual(await latest(), [], "detach reaches the stream");
  const reattached = await attaching.request(
    `/api/v1/admin/app-routes/${route.id}`,
    asPerson(admin, {
      method: "PATCH",
      body: JSON.stringify({ expectedRevision: route.receipt.revision + 2, machine: target }),
    }),
  );
  assert.equal(reattached.status, 200);
  assert.equal((await latest()).length, 1);
  const removed = await attaching.request(
    `/api/v1/admin/app-routes/${route.id}/delete`,
    asPerson(admin, { method: "POST", body: "{}" }),
  );
  assert.equal(removed.status, 200);
  assert.deepEqual(await latest(), [], "delete reaches the stream");
}

// ── P5 machine.services_changed: the D12 service sets ───────────────────────

{
  const machine = randomUUID();
  const send = async (event: unknown) => {
    const response = await api.request(
      "/api/v1/connect-bridge/machine-events",
      asBridge(bridge, { method: "POST", body: JSON.stringify(event) }),
    );
    return { status: response.status, body: (await response.json()) as unknown };
  };
  const services = (version: number, list: [string, boolean][]) =>
    send({
      type: "machine.services_changed",
      machineId: machine,
      policyVersion: version,
      services: list.map(([name, publicRoute]) => ({ name, publicRoute })),
    });
  const stored = async () =>
    (
      await db.connectMachineService.findMany({
        where: { machineId: machine },
        orderBy: { service: "asc" },
      })
    ).map((row) => [row.service, row.publicRoute]);
  await resetLimits();
  assert.deepEqual(
    await services(2, [
      ["jupyter", false],
      ["web", true],
    ]),
    { status: 200, body: { routes: 0 } },
  );
  assert.deepEqual(await stored(), [
    ["jupyter", false],
    ["web", true],
  ]);
  assert.deepEqual(await services(1, [["jupyter", true]]), {
    status: 200,
    body: { ignored: "stale" },
  });
  assert.deepEqual(await stored(), [
    ["jupyter", false],
    ["web", true],
  ]);
  assert.equal(
    (await db.connectMachinePolicy.findUniqueOrThrow({ where: { machineId: machine } }))
      .policyVersion,
    2,
  );
  const bad = await send({
    type: "machine.services_changed",
    machineId: machine,
    policyVersion: 3,
    services: [
      { name: "jupyter", publicRoute: true },
      { name: "jupyter", publicRoute: false },
    ],
  });
  assert.deepEqual(bad, { status: 400, body: { error: "invalid_request" } });

  const attach = () =>
    api.request(
      "/api/v1/admin/app-routes",
      asPerson(admin, {
        method: "POST",
        body: JSON.stringify({
          name: "Lab notebook",
          hostnameLabel: "lab-notebook",
          ingress: "INTERNAL",
          upstream: null,
          machine: { machineId: machine, service: "jupyter", mode: "TUNNEL" },
          enabled: true,
          access: "SSO",
          accessRoles: [],
          sourceAllowlist: [],
          listed: false,
          directoryRoles: [],
        }),
      }),
    );
  const before = await attach();
  assert.equal(before.status, 200, "saved before the machine allows it");
  assert.equal(((await before.json()) as { status: string }).status, "waiting_machine");
  // The set is replaced as a whole: web is gone, jupyter now allows public routes, and the
  // waiting route goes live.
  assert.deepEqual(await services(3, [["jupyter", true]]), { status: 200, body: { routes: 1 } });
  assert.deepEqual(await stored(), [["jupyter", true]]);
  assert.deepEqual(await services(4, [["jupyter", false]]), { status: 200, body: { routes: 1 } });
  assert.equal(await db.appRoute.count({ where: { machineId: machine } }), 1, "kept, not deleted");

  assert.deepEqual(await send({ type: "machine.removed", machineId: machine }), {
    status: 200,
    body: { routes: 1 },
  });
  // A tombstone stays (last version, removedAt) and no services; a late set is stale.
  const tombstone = await db.connectMachinePolicy.findUniqueOrThrow({
    where: { machineId: machine },
  });
  assert.equal(tombstone.policyVersion, 4);
  assert.ok(tombstone.removedAt);
  assert.equal(await db.connectMachineService.count({ where: { machineId: machine } }), 0);
  for (const version of [4, 5])
    assert.deepEqual(await services(version, [["jupyter", true]]), {
      status: 200,
      body: { ignored: "stale" },
    });
  assert.equal(await db.connectMachineService.count({ where: { machineId: machine } }), 0);
  assert.deepEqual(await (await attach()).json(), {
    error: "service_not_public",
  });
}

// ── P5 ordering: a services_changed right after a removal does not bring it back ──

{
  const machine = randomUUID();
  const send = (event: unknown) =>
    api.request(
      "/api/v1/connect-bridge/machine-events",
      asBridge(bridge, { method: "POST", body: JSON.stringify(event) }),
    );
  await resetLimits();
  const set = (version: number) => ({
    type: "machine.services_changed",
    machineId: machine,
    policyVersion: version,
    services: [{ name: "jupyter", publicRoute: true }],
  });
  assert.equal((await send(set(1))).status, 200);
  // The removal waits in its 250 ms batch; the set that follows flushes it first.
  const removal = send({ type: "machine.removed", machineId: machine });
  await new Promise((resolve) => setTimeout(resolve, 30));
  const late = await send(set(2));
  assert.deepEqual(await late.json(), { ignored: "stale" }, "applied after the removal");
  assert.equal((await removal).status, 200);
  const row = await db.connectMachinePolicy.findUniqueOrThrow({ where: { machineId: machine } });
  assert.ok(row.removedAt);
  assert.equal(row.policyVersion, 1);
  // A machine removed before any set still gets a tombstone.
  const unknown = randomUUID();
  await send({ type: "machine.removed", machineId: unknown });
  assert.deepEqual(await (await send({ ...set(1), machineId: unknown })).json(), {
    ignored: "stale",
  });
}

// ── P5 budgets: a resync of more than 60 machines is not throttled ─────────────

{
  await resetLimits();
  const machines = Array.from({ length: 75 }, () => randomUUID());
  for (const machine of machines) {
    const response = await api.request(
      "/api/v1/connect-bridge/machine-events",
      asBridge(bridge, {
        method: "POST",
        body: JSON.stringify({
          type: "machine.services_changed",
          machineId: machine,
          policyVersion: 1,
          services: [],
        }),
      }),
    );
    assert.equal(response.status, 200, "service sets have their own budget");
  }
  // Other events still count against the 60 a minute, concurrently and exactly (atomic take).
  const others = await Promise.all(
    Array.from({ length: 70 }, (_, index) =>
      api.request(
        "/api/v1/connect-bridge/machine-events",
        asBridge(bridge, {
          method: "POST",
          body: JSON.stringify({ type: "machine.removed", machineId: machines[index % 75] }),
        }),
      ),
    ),
  );
  const statuses = others.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 200).length, 60);
  assert.equal(statuses.filter((status) => status === 429).length, 10);
  await db.connectMachinePolicy.deleteMany({ where: { machineId: { in: machines } } });
  await resetLimits();
}

// ── P8 machine changes: realtime events for the people Connect names ─────────

{
  await resetLimits();
  const machine = randomUUID();
  const viewer = await person("p8viewer", ["member"]);
  const outsider = await person("p8outsider", ["member"]);
  const team = await db.role.create({ data: { key: "team:p8", label: "P8 team", team: true } });
  const send = (body: unknown) =>
    api.request(
      "/api/v1/connect-bridge/machine-changes",
      asBridge(bridge, { method: "POST", body: JSON.stringify(body) }),
    );
  const before = await db.realtimeEvent.findFirst({
    orderBy: { id: "desc" },
    select: { id: true },
  });
  const ok = await send({
    changes: [
      {
        machineId: machine,
        kinds: ["state", "policy"],
        userIds: [viewer.user.id],
        roleIds: [team.id, randomUUID()],
      },
      { machineId: machine, kinds: ["removed"], userIds: [], roleIds: [] },
    ],
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { published: 2 });
  const rows = await db.realtimeEvent.findMany({
    where: { id: { gt: before?.id ?? 0n }, kind: "connect" },
    orderBy: { id: "asc" },
  });
  assert.equal(rows.length, 2, "one event per change, in one insert");
  assert.deepEqual(rows[0]!.data, { machineId: machine, kinds: ["state", "policy"] });
  assert.deepEqual(rows[0]!.userIds, [viewer.user.id]);
  assert.deepEqual(
    [...rows[0]!.roles].sort(),
    ["admin", "team:p8"],
    "administrators and the named roles; an unknown role ID is dropped",
  );
  assert.equal(rows[0]!.everyone, false);
  assert.deepEqual(rows[1]!.roles, ["admin"], "a removed machine still reaches administrators");
  const roles = (who: { user: { id: string } }) =>
    db.userRole
      .findMany({ where: { userId: who.user.id }, select: { role: { select: { key: true } } } })
      .then((list) => list.map((row) => row.role.key));
  const sees = async (who: { user: { id: string } }, row: (typeof rows)[number]) =>
    visibleTo(row, { userId: who.user.id, roles: await roles(who) });
  assert.equal(await sees(viewer, rows[0]!), true);
  assert.equal(await sees(admin, rows[0]!), true);
  assert.equal(await sees(outsider, rows[0]!), false, "nobody outside the audience hears it");

  const bad = [
    { changes: [] },
    { changes: [{ machineId: machine, kinds: ["online"], userIds: [], roleIds: [] }] },
    { changes: [{ machineId: "gpu-1", kinds: ["state"], userIds: [], roleIds: [] }] },
    { changes: [{ machineId: machine, kinds: ["state"], userIds: [], roleIds: [], data: {} }] },
    {
      changes: Array.from({ length: 201 }, () => ({
        machineId: machine,
        kinds: ["state"],
        userIds: [],
        roleIds: [],
      })),
    },
  ];
  for (const body of bad)
    assert.equal((await send(body)).status, 400, JSON.stringify(body).slice(0, 80));
  const asMember = await api.request(
    "/api/v1/connect-bridge/machine-changes",
    asPerson(viewer, {
      method: "POST",
      body: JSON.stringify({
        changes: [{ machineId: machine, kinds: ["state"], userIds: [], roleIds: [] }],
      }),
    }),
  );
  assert.equal(asMember.status, 401, "only the bridge credential publishes");
  await resetLimits();
}

// ── D12 owner rule: only the machine owner and administrators attach ─────────

{
  const machine = randomUUID();
  const send = (event: unknown) =>
    api.request(
      "/api/v1/connect-bridge/machine-events",
      asBridge(bridge, { method: "POST", body: JSON.stringify(event) }),
    );
  const set = (version: number, ownerUserId?: string) =>
    send({
      type: "machine.services_changed",
      machineId: machine,
      policyVersion: version,
      ...(ownerUserId ? { ownerUserId } : {}),
      services: [{ name: "jupyter", publicRoute: true }],
    });
  const other = await person("stranger1", ["member"]);
  let label = 0;
  const attach = (who: { cookie: string }) =>
    api.request(
      "/api/v1/admin/app-routes",
      asPerson(who, {
        method: "POST",
        body: JSON.stringify({
          name: "Owner check",
          hostnameLabel: `owner-check-${++label}`,
          ingress: "INTERNAL",
          upstream: null,
          machine: { machineId: machine, service: "jupyter", mode: "TUNNEL" },
          enabled: true,
          access: "SSO",
          accessRoles: [],
          sourceAllowlist: [],
          listed: false,
          directoryRoles: [],
        }),
      }),
    );
  await resetLimits();
  // Owner unknown (Connect has not sent it yet): administrators only.
  assert.equal((await set(1)).status, 200);
  const unknownOwner = await attach(member);
  assert.equal(unknownOwner.status, 400);
  assert.deepEqual(await unknownOwner.json(), { error: "machine_owner_required" });
  assert.equal((await attach(admin)).status, 200, "an administrator may");
  // Owner known: the owner may, another member may not.
  assert.equal((await set(2, member.user.id)).status, 200);
  assert.equal(
    (await db.connectMachinePolicy.findUniqueOrThrow({ where: { machineId: machine } }))
      .ownerUserId,
    member.user.id,
  );
  const owned = await attach(member);
  assert.equal(owned.status, 200, "the owner may");
  const stranger = await attach(other);
  assert.deepEqual(await stranger.json(), { error: "machine_owner_required" });
  // PATCHing another member's own route onto the machine is refused the same way.
  const own = await api.request(
    "/api/v1/admin/app-routes",
    asPerson(other, {
      method: "POST",
      body: JSON.stringify({
        name: "Elsewhere",
        hostnameLabel: "owner-check-ip",
        ingress: "INTERNAL",
        upstream: { scheme: "http", host: "10.70.0.9", port: 80, insecure: false },
        machine: null,
        enabled: true,
        access: "SSO",
        accessRoles: [],
        sourceAllowlist: [],
        listed: false,
        directoryRoles: [],
      }),
    }),
  );
  assert.equal(own.status, 200);
  const ownRoute = (await own.json()) as { id: string; receipt: { revision: number } };
  const moved = await api.request(
    `/api/v1/admin/app-routes/${ownRoute.id}`,
    asPerson(other, {
      method: "PATCH",
      body: JSON.stringify({
        expectedRevision: ownRoute.receipt.revision,
        machine: { machineId: machine, service: "jupyter", mode: "AUTO" },
      }),
    }),
  );
  assert.equal(moved.status, 400);
  assert.deepEqual(await moved.json(), { error: "machine_owner_required" });
  for (const route of await db.appRoute.findMany({
    where: { OR: [{ machineId: machine }, { id: ownRoute.id }] },
    select: { id: true },
  }))
    assert.equal(
      (
        await api.request(
          `/api/v1/admin/app-routes/${route.id}/delete`,
          asPerson(admin, { method: "POST", body: "{}" }),
        )
      ).status,
      200,
    );
  await resetLimits();
}

// ── P6 / P7 tokens ───────────────────────────────────────────────────────────

const exchange = (init: RequestInit, resource = config.CONNECT_AUDIENCE) =>
  api.request("/api/v1/me/connect-token", {
    ...init,
    method: "POST",
    body: JSON.stringify({ resource }),
  });
{
  const response = await exchange(asPerson(admin));
  assert.equal(response.status, 200);
  const issued = (await response.json()) as { access_token: string; expires_in: number };
  assert.equal(issued.expires_in, 300);
  const keySet = await api.request("/.well-known/connect-token-keys.json");
  assert.equal(keySet.status, 200);
  assert.equal(keySet.headers.get("cache-control"), "public, max-age=3600");
  assert.equal(keySet.headers.get("content-type"), "application/jwk-set+json");
  const jwks = (await keySet.json()) as {
    keys: { kty: string; crv: string; alg: string; use: string; kid: string }[];
  };
  assert.ok(
    jwks.keys.every(
      (key) => key.kty === "EC" && key.crv === "P-256" && key.alg === "ES256" && key.use === "sig",
    ),
  );
  const header = decodeProtectedHeader(issued.access_token);
  assert.deepEqual(header, { alg: "ES256", kid: header.kid, typ: "JWT" });
  assert.ok(jwks.keys.some((key) => key.kid === header.kid));
  const { payload } = await jwtVerify(issued.access_token, createLocalJWKSet(jwks as never), {
    issuer: origin,
    audience: config.CONNECT_AUDIENCE,
    algorithms: ["ES256"],
  });
  assert.deepEqual(Object.keys(payload).sort(), [
    "admin",
    "amr",
    "aud",
    "auth_time",
    "exp",
    "iat",
    "iss",
    "roles",
    "sid",
    "sub",
    "username",
  ]);
  assert.equal(payload.sub, admin.user.id);
  assert.equal(payload.sid, admin.session.id);
  assert.equal(payload.admin, true);
  assert.deepEqual(payload.amr, [String(admin.session.factor ?? "EMAIL").toLowerCase()]);
  assert.equal(payload.auth_time, Math.floor(admin.session.verifiedAt.getTime() / 1000));
  assert.deepEqual(payload.roles, ["admin", "member"]);
  assert.equal(payload.exp! - payload.iat!, 300);
  // The gateway identity keys are a different set.
  const gatewayKeys = await api.request("/.well-known/hsulab-gateway-keys.json");
  const gatewayKids = ((await gatewayKeys.json()) as { keys: { kid: string }[] }).keys.map(
    (key) => key.kid,
  );
  assert.ok(!gatewayKids.includes(String(header.kid)));

  // The CLI path: its Portal API access token (kept fresh by the existing OAuth refresh).
  const cli = "cli-member-token";
  cliTokens.set(cli, { sessionId: member.session.id, userId: member.user.id });
  const viaCli = await exchange(asBridge(cli));
  assert.equal(viaCli.status, 200);
  const cliClaims = (
    await jwtVerify(
      ((await viaCli.json()) as { access_token: string }).access_token,
      createLocalJWKSet(jwks as never),
    )
  ).payload;
  assert.equal(cliClaims.admin, false);
  assert.equal(cliClaims.sid, member.session.id);

  // Rejections.
  assert.equal((await exchange(asPerson(admin), "https://evil.example")).status, 400);
  const noOrigin = await api.request("/api/v1/me/connect-token", {
    method: "POST",
    headers: { cookie: admin.cookie, "content-type": "application/json" },
    body: JSON.stringify({ resource: config.CONNECT_AUDIENCE }),
  });
  assert.equal(noOrigin.status, 403, "CSRF: a cross-site POST is refused");
  assert.equal(
    (await exchange({ headers: { origin, "content-type": "application/json" } })).status,
    401,
    "not signed in",
  );
  await db.user.update({ where: { id: member.user.id }, data: { mfaRecoveryRequired: true } });
  assert.equal((await exchange(asPerson(member))).status, 401, "MFA-restricted: no token");
  await db.user.update({
    where: { id: member.user.id },
    data: { mfaRecoveryRequired: false, status: "DISABLED" },
  });
  assert.equal((await exchange(asPerson(member))).status, 401, "disabled: no token");
  await db.user.update({ where: { id: member.user.id }, data: { status: "ACTIVE" } });
  await db.session.update({ where: { id: admin.session.id }, data: { revokedAt: new Date() } });
  assert.equal((await exchange(asPerson(admin))).status, 401, "revoked session: no token");
}

// connect.chain_created: a security notice to the person only, no buttons.
{
  await resetLimits();
  const root = `sha256:${"ab".repeat(32)}`;
  const response = await api.request(
    "/api/v1/connect-bridge/notify",
    asBridge(bridge, {
      method: "POST",
      body: JSON.stringify({
        events: [
          {
            id: "chain-1",
            topic: "connect.chain_created",
            recipient: member.user.id,
            data: { chainRootKeyId: root, deviceLabel: "MacBook Air", method: "first_use" },
          },
          {
            id: "chain-extra",
            topic: "connect.chain_created",
            recipient: member.user.id,
            data: {
              chainRootKeyId: root,
              deviceLabel: "x",
              method: "passkey",
              userId: member.user.id,
            },
          },
          {
            id: "chain-kid",
            topic: "connect.chain_created",
            recipient: member.user.id,
            data: { chainRootKeyId: "sha256:XYZ", deviceLabel: "x", method: "passkey" },
          },
          {
            id: "chain-method",
            topic: "connect.chain_created",
            recipient: member.user.id,
            data: { chainRootKeyId: root, deviceLabel: "x", method: "device" },
          },
          {
            id: "chain-label",
            topic: "connect.chain_created",
            recipient: member.user.id,
            data: { chainRootKeyId: root, deviceLabel: "x".repeat(81), method: "passkey" },
          },
        ],
      }),
    }),
  );
  assert.equal(response.status, 200);
  const result = (await response.json()) as {
    accepted: string[];
    dropped: { id: string; reason: string }[];
  };
  assert.deepEqual(result.accepted, ["chain-1"]);
  assert.deepEqual(
    result.dropped.map((row) => row.reason),
    ["invalid_event", "invalid_event", "invalid_event", "invalid_event"],
  );
  const row = await db.notification.findFirstOrThrow({
    where: { topic: "connect.chain_created" },
    include: { deliveries: true, forwards: true },
  });
  assert.equal(row.recipientId, member.user.id);
  assert.equal(row.url, "/security/passkeys");
  assert.deepEqual(row.deliveries.map((item) => item.channel).sort(), ["PUSH"], "email is opt-in");
  assert.equal(row.forwards.length, 0);
  // A batch carrying a recipient list instead of one user is malformed as a whole.
  await resetLimits();
  const listed = await api.request(
    "/api/v1/connect-bridge/notify",
    asBridge(bridge, {
      method: "POST",
      body: JSON.stringify({
        events: [
          {
            id: "chain-2",
            topic: "connect.chain_created",
            recipient: [member.user.id, admin.user.id],
            data: { chainRootKeyId: root, deviceLabel: "x", method: "passkey" },
          },
        ],
      }),
    }),
  );
  assert.equal(listed.status, 400);
}

// ── auth_time: moves only with a real verification ─────────────────────────────

{
  const claimsOf = async (init: RequestInit) => {
    const response = await exchange(init);
    assert.equal(response.status, 200);
    const token = ((await response.json()) as { access_token: string }).access_token;
    return JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
      auth_time: number;
      iat: number;
      sid: string;
    };
  };
  const timed = await person("timed1", ["member"], 20 * 60_000);
  const signedInAt = Math.floor(timed.session.verifiedAt.getTime() / 1000);
  // A CLI session: approved by that browser sign-in, so it carries the same verification time.
  const cliSession = await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: timed.user.id,
      tokenHash: sessionDigest(sessionToken()),
      authMethod: "PASSKEY",
      verifiedAt: timed.session.verifiedAt,
      expiresAt: new Date(Date.now() + 24 * hour),
      userAgent: "HsuLab CLI (test)",
    },
  });
  cliTokens.set("cli-timed-1", { sessionId: cliSession.id, userId: timed.user.id });

  const first = await claimsOf(asPerson(timed));
  assert.equal(first.auth_time, signedInAt, "dashboard: the session's verification time");
  const firstCli = await claimsOf(asBridge("cli-timed-1"));
  assert.equal(firstCli.auth_time, signedInAt, "CLI: the approving sign-in's time");
  assert.equal(firstCli.sid, cliSession.id);

  await new Promise((resolve) => setTimeout(resolve, 1100));
  // A plain reissue keeps it; so does a refreshed CLI token (a new access token, same session).
  const reissued = await claimsOf(asPerson(timed));
  assert.ok(reissued.iat > first.iat);
  assert.equal(reissued.auth_time, signedInAt, "a reissue never advances auth_time");
  cliTokens.set("cli-timed-2", { sessionId: cliSession.id, userId: timed.user.id });
  const refreshed = await claimsOf(asBridge("cli-timed-2"));
  assert.equal(refreshed.auth_time, signedInAt, "a refresh is not a re-authentication");

  // 確認是你本人 by email code advances it, for that browser session only.
  const start = await api.request(
    "/api/v1/me/reauth/email/start",
    asPerson(timed, { method: "POST" }),
  );
  assert.equal(start.status, 200);
  const verified = await api.request(
    "/api/v1/me/reauth/email/verify",
    asPerson(timed, { method: "POST", body: JSON.stringify({ code: sentCodes.at(-1) }) }),
  );
  assert.equal(verified.status, 200);
  const after = await claimsOf(asPerson(timed));
  assert.ok(after.auth_time > signedInAt);
  assert.ok(Math.abs(after.auth_time - Math.floor(Date.now() / 1000)) <= 2, "now, not later");
  assert.equal((await claimsOf(asBridge("cli-timed-2"))).auth_time, signedInAt, "the CLI's stays");
}

// ── STREAM key rotation: endorsements in the signed snapshot ──────────────────

type StreamKey = {
  kid: string;
  x: string;
  notBefore: string;
  notAfter: string | null;
  prevKid: string | null;
  endorsement: string | null;
};
const rawKid = (x: string) =>
  `sha256:${createHash("sha256").update(Buffer.from(x, "base64url")).digest("hex")}`;
const edVerify = (x: string, message: string, signature: string) =>
  verify(
    null,
    Buffer.from(message),
    createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" }),
    Buffer.from(signature, "base64url"),
  );
/**
 * A tiny reference verifier, as a daemon would run it: accept a snapshot signed by `keyId` only
 * if that key is trusted, or an endorsement chain in `streamKeys` leads to it from a trusted key.
 * The endorsement input is JCS({kid, notBefore, prevKid, x}): written out here by hand.
 */
function daemonAccepts(trusted: Map<string, string>, snapshot: Snapshot): boolean {
  const content = JSON.parse(snapshot.body) as { keyId: string; streamKeys: StreamKey[] };
  const trust = new Map(trusted);
  for (let round = 0; round <= content.streamKeys.length && !trust.has(content.keyId); round++)
    for (const entry of content.streamKeys) {
      if (trust.has(entry.kid) || !entry.prevKid || !entry.endorsement) continue;
      const endorser = trust.get(entry.prevKid);
      if (!endorser || rawKid(entry.x) !== entry.kid) continue;
      const input = `{"kid":${JSON.stringify(entry.kid)},"notBefore":${JSON.stringify(entry.notBefore)},"prevKid":${JSON.stringify(entry.prevKid)},"x":${JSON.stringify(entry.x)}}`;
      if (edVerify(endorser, input, entry.endorsement)) trust.set(entry.kid, entry.x);
    }
  const signer = trust.get(content.keyId);
  return Boolean(signer) && edVerify(signer!, snapshot.body, snapshot.signature);
}
const freshSnapshot = async () => {
  await resetLimits();
  const response = await api.request("/api/v1/connect-bridge/stream", asBridge(bridge));
  assert.equal(response.status, 200);
  const snapshot = (await response.json()) as Snapshot;
  await checkSnapshot(snapshot);
  return snapshot;
};
{
  const keys = new ConnectKeys(db, config.CONNECT_SEALING_KEY!);
  const day = 24 * hour;
  const first = await freshSnapshot();
  const firstContent = JSON.parse(first.body) as { keyId: string; streamKeys: StreamKey[] };
  const oldest = firstContent.streamKeys.find((entry) => entry.kid === firstContent.keyId)!;
  assert.equal(oldest.endorsement, null, "the first key has no endorsement");
  const pinned = new Map([[oldest.kid, oldest.x]]);
  assert.ok(daemonAccepts(pinned, first));

  // Rotation 1: the successor is published 2 h ahead, endorsed, and goes out at once.
  const before = await directoryGeneration(db);
  const t1 = new Date(Date.now() + 31 * day);
  await keys.maintain("STREAM", t1);
  assert.ok((await directoryGeneration(db)) > before, "a new key bumps the generation");
  const upcoming = await freshSnapshot();
  const upcomingContent = JSON.parse(upcoming.body) as { keyId: string; streamKeys: StreamKey[] };
  assert.equal(upcomingContent.keyId, oldest.kid, "the old key signs until the lead time ends");
  const next = upcomingContent.streamKeys.find((entry) => entry.kid !== oldest.kid)!;
  assert.equal(next.prevKid, oldest.kid);
  assert.equal(next.notAfter, null);
  assert.equal(next.notBefore, new Date(t1.getTime() + 2 * hour).toISOString());
  assert.ok(
    edVerify(
      oldest.x,
      endorsementInput({
        kid: next.kid,
        x: next.x,
        notBefore: next.notBefore,
        prevKid: oldest.kid,
      }),
      next.endorsement!,
    ),
    "the predecessor endorsed it",
  );
  const stored = await db.connectSigningKey.findUniqueOrThrow({ where: { kid: next.kid } });
  assert.equal(stored.endorsement, next.endorsement, "kept with the key row");

  // Take-over, then rotation 2 and its take-over.
  await keys.maintain("STREAM", new Date(t1.getTime() + 3 * hour));
  const t2 = new Date(t1.getTime() + 31 * day);
  await keys.maintain("STREAM", t2);
  await keys.maintain("STREAM", new Date(t2.getTime() + 3 * hour));
  const later = await freshSnapshot();
  const laterContent = JSON.parse(later.body) as { keyId: string; streamKeys: StreamKey[] };
  assert.notEqual(laterContent.keyId, next.kid);
  assert.deepEqual(laterContent.streamKeys.map((entry) => entry.kid).slice(0, 2), [
    oldest.kid,
    next.kid,
  ]);
  const retired = laterContent.streamKeys.find((entry) => entry.kid === oldest.kid)!;
  assert.equal(retired.notAfter, new Date(t1.getTime() + 3 * hour).toISOString());
  assert.ok(daemonAccepts(pinned, later), "a daemon pinned to the oldest key walks two rotations");
  assert.ok(!daemonAccepts(new Map(), later), "nothing trusted, nothing accepted");
  // Another maintenance pass never moves a retired key's notAfter.
  await keys.maintain("STREAM", new Date(t2.getTime() + 30 * hour));
  const again = await db.connectSigningKey.findUniqueOrThrow({ where: { kid: oldest.kid } });
  assert.equal(again.retiredAt!.toISOString(), retired.notAfter);

  // The signature covers streamKeys: change an entry and the snapshot no longer verifies.
  const tampered = JSON.parse(later.body) as { streamKeys: StreamKey[] };
  tampered.streamKeys[0]!.notAfter = null;
  assert.ok(
    !daemonAccepts(pinned, { ...later, body: canonicalJson(tampered) }),
    "a forged streamKeys list is rejected",
  );

  // Emergency rotation: no endorsement, the old keys are no longer published, daemons fail closed.
  const trustedNow = new Map(laterContent.streamKeys.map((entry) => [entry.kid, entry.x]));
  const emergencyKid = await keys.rotateNow("STREAM", { revokePrevious: true });
  const emergency = await freshSnapshot();
  const emergencyContent = JSON.parse(emergency.body) as { keyId: string; streamKeys: StreamKey[] };
  assert.equal(emergencyContent.keyId, emergencyKid);
  assert.deepEqual(
    emergencyContent.streamKeys.map((entry) => [entry.kid, entry.prevKid, entry.endorsement]),
    [[emergencyKid, null, null]],
  );
  assert.ok(
    !daemonAccepts(trustedNow, emergency),
    "re-pinning is needed after an emergency rotation",
  );
  const published = await streamKeys();
  assert.deepEqual(
    published.keys.map((key) => key.kid),
    [emergencyKid],
  );
}

// ── Connect absent ───────────────────────────────────────────────────────────

{
  assert.equal((await off.request("/api/v1/connect-bridge/stream", asBridge(bridge))).status, 503);
  assert.equal((await off.request("/api/v1/connect-bridge/stream-keys")).status, 503);
  assert.equal((await off.request("/.well-known/connect-token-keys.json")).status, 503);
  const fresh = await person("member2", ["member"]);
  const response = await off.request("/api/v1/me/connect-token", {
    ...asPerson(fresh),
    method: "POST",
    body: JSON.stringify({ resource: absent.CONNECT_AUDIENCE }),
  });
  assert.equal(response.status, 503);
  assert.equal(
    (await off.request("/api/v1/me", asPerson(fresh))).status,
    200,
    "the rest of Portal is unaffected",
  );
}

await db.$disconnect();
process.stdout.write("Connect bridge integration checks passed.\n");
