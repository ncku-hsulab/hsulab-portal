import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { createServer } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

/**
 * End to end with the pinned Traefik image: the real API (local test database), the real
 * agent process and an echoing upstream container. Proves the rendered configuration works
 * in Traefik: public, SSO (forward-auth + callback), maintenance, client allowlist, toggles,
 * Portal outage, agent restart from the last good copy and refusal of a tampered version.
 *
 * Run: DATABASE_URL=… OTP_SECRET=… PUBLIC_ORIGIN=http://localhost:5174 \
 *   node apps/api/test/apps-gateway.e2e.ts
 */
const TRAEFIK_IMAGE = process.env.GATEWAY_E2E_TRAEFIK_IMAGE ?? "traefik:v3.7.13";
assert.ok(
  ["traefik:v3.6.10", "traefik:v3.7.13"].includes(TRAEFIK_IMAGE),
  "GATEWAY_E2E_TRAEFIK_IMAGE must be traefik:v3.6.10 or traefik:v3.7.13",
);
const UPSTREAM_IMAGE = "nginx:1.28-alpine";
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.host !== "127.0.0.1:55432")
  throw new Error("This check runs only against the local container database");
databaseUrl.pathname = "/portal_gateway_test";

const prefix = `hsulab-apps-gw-${randomUUID().slice(0, 8)}`;
const root = mkdtempSync(join(tmpdir(), "hsulab-apps-gw-"));
const docker = (...args: string[]) => {
  const result = spawnSync("docker", args, { encoding: "utf8", timeout: 120_000 });
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr}`);
  return result.stdout.trim();
};
const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until<T>(what: string, probe: () => Promise<T | undefined>, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await probe().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(500);
  }
}

const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
const agentToken = randomBytes(24).toString("hex");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: agentToken,
});
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "needs an empty isolated user database");
const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const origin = new URL(config.PUBLIC_ORIGIN).origin;

const containers: string[] = [];
let network: string | null = null;
let agent: ChildProcess | null = null;
let api: ReturnType<typeof serve> | null = null;
const userIds: string[] = [];

try {
  // ── Containers: an upstream that echoes what it receives, and Traefik. ──
  network =
    docker("network", "create", "--label", `hsulab.apps-gw-check=${prefix}`, prefix) && prefix;
  writeFileSync(
    join(root, "upstream.conf"),
    `server { listen 8080; location / { default_type application/json; return 200 '{"host":"$host","user":"$http_x_auth_request_user","name":"$http_x_auth_request_name","groups":"$http_x_auth_request_groups","identity":"$http_x_hsulab_identity","cookie":"$http_cookie","authorization":"$http_authorization","uri":"$request_uri"}'; } }\n`,
  );
  const upstream = `${prefix}-upstream`;
  docker(
    "run",
    "-d",
    "--name",
    upstream,
    "--network",
    prefix,
    "-v",
    `${join(root, "upstream.conf")}:/etc/nginx/conf.d/default.conf:ro`,
    UPSTREAM_IMAGE,
  );
  containers.push(upstream);
  const upstreamIp = docker(
    "inspect",
    "-f",
    `{{(index .NetworkSettings.Networks "${prefix}").IPAddress}}`,
    upstream,
  );
  const upstreamNet = `${upstreamIp.split(".").slice(0, 3).join(".")}.0/24`;

  mkdirSync(join(root, "dynamic"), { recursive: true });
  const proxyPort = await freePort();
  const proxy = `${prefix}-traefik`;
  docker(
    "run",
    "-d",
    "--name",
    proxy,
    "--network",
    prefix,
    "--add-host",
    "host.docker.internal:host-gateway",
    "-p",
    `127.0.0.1:${proxyPort}:8443`,
    "-v",
    `${join(root, "dynamic")}:/etc/traefik/dynamic:ro`,
    TRAEFIK_IMAGE,
    "--entrypoints.websecure.address=:8443",
    "--providers.file.directory=/etc/traefik/dynamic",
    "--providers.file.watch=true",
    // A resolver that cannot reach any CA: routers stay up on Traefik's default certificate.
    "--certificatesresolvers.letsencrypt.acme.email=check@hsulab.test",
    "--certificatesresolvers.letsencrypt.acme.storage=/tmp/acme.json",
    "--certificatesresolvers.letsencrypt.acme.caserver=https://127.0.0.1:9/directory",
    "--certificatesresolvers.letsencrypt.acme.tlschallenge=true",
    "--log.level=ERROR",
  );
  containers.push(proxy);

  // ── Portal API and seed data. ──
  const apiPort = await freePort();
  api = serve({ fetch: app.fetch, port: apiPort, hostname: "0.0.0.0" });
  await db.role.upsert({
    where: { key: "admin" },
    create: { key: "admin", label: "admin" },
    update: {},
  });
  const user = await db.user.create({
    data: {
      username: `gw-admin-${prefix.slice(-8)}`,
      email: `gw-admin-${prefix.slice(-8)}@hsulab.test`,
      displayName: "Gateway admin",
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: [{ role: { connect: { key: "admin" } } }] },
    },
  });
  userIds.push(user.id);
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  const call = async (path: string, body?: unknown, method?: string) => {
    const response = await app.request(`/api/v1${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await response.json()) as Record<string, unknown>;
    if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(json)}`);
    return json;
  };
  await call("/admin/app-routes/networks", { cidr: upstreamNet, label: "docker check" });
  const route = (label: string, extra: Record<string, unknown>) =>
    call("/admin/app-routes", {
      name: label,
      hostnameLabel: label,
      upstream: { scheme: "http", host: upstreamIp, port: 8080, insecure: false },
      enabled: true,
      access: "PUBLIC",
      accessRoles: [],
      sourceAllowlist: [],
      listed: false,
      directoryRoles: [],
      ...extra,
    }) as Promise<{
      id: string;
      revision: number;
      applicationId: string;
      ingress: "INTERNAL" | "WAN";
    }>;
  const pub = await route("pub", {});
  assert.equal(pub.ingress, "INTERNAL", "omitted ingress stays on the existing private listener");
  const sso = await route("lab", {
    access: "SSO_ROLES",
    accessRoles: ["admin"],
    rules: [{ prefix: "/api", methods: [], mode: "SSO_OR_TOKEN" }],
  });
  await route("off", { enabled: false });
  await route("fenced", { sourceAllowlist: ["203.0.113.7/32"] });
  assert.equal((await call("/admin/app-routes/publish", { expectedVersion: null })).version, 1);

  // ── The agent, as its own process. ──
  const maintenancePort = await freePort();
  const authPort = await freePort();
  const startAgent = (portalPort: number) => {
    const child = spawn(process.execPath, ["apps/api/src/features/app-routes/gateway-agent.ts"], {
      env: {
        PATH: process.env.PATH,
        PORTAL_INTERNAL_URL: `http://127.0.0.1:${portalPort}`,
        PORTAL_PUBLIC_ORIGIN: origin,
        GATEWAY_AGENT_TOKEN: agentToken,
        GATEWAY_CONFIG_PUBLIC_KEY: publicKey,
        GATEWAY_DYNAMIC_FILE: join(root, "dynamic", "apps.yaml"),
        GATEWAY_STATE_DIR: join(root, "state"),
        GATEWAY_AGENT_ID: "e2e-agent",
        GATEWAY_POLL_SECONDS: "5",
        GATEWAY_MAINTENANCE_PORT: String(maintenancePort),
        GATEWAY_MAINTENANCE_BIND: "0.0.0.0",
        GATEWAY_MAINTENANCE_URL: `http://host.docker.internal:${maintenancePort}`,
        GATEWAY_AUTH_PORT: String(authPort),
        GATEWAY_AUTH_URL: `http://host.docker.internal:${authPort}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr?.on("data", (chunk: Buffer) => process.stderr.write(`[agent] ${chunk}`));
    return child;
  };
  const stopAgent = async () => {
    if (!agent || agent.exitCode !== null) return;
    const exited = once(agent, "exit");
    agent.kill("SIGTERM");
    await exited;
  };
  agent = startAgent(apiPort);

  const fetchVia = (
    host: string,
    path = "/",
    headers: Record<string, string> = {},
    method = "GET",
  ) =>
    new Promise<{
      status: number;
      headers: Record<string, string | string[] | undefined>;
      body: string;
    }>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: proxyPort,
          path,
          method,
          servername: host,
          rejectUnauthorized: false,
          headers: { host, ...headers },
          timeout: 5000,
        },
        (response) => {
          const parts: Buffer[] = [];
          response.on("data", (part: Buffer) => parts.push(part));
          response.on("end", () =>
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              body: Buffer.concat(parts).toString(),
            }),
          );
        },
      );
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", reject);
      req.end();
    });
  const appliedVersion = async () =>
    (await db.gatewayAgentReport.findUnique({ where: { agentId: "e2e-agent" } }))?.appliedVersion ??
    null;

  await until("agent to apply v1", async () => ((await appliedVersion()) === 1 ? true : undefined));

  // Reachability probe: the real agent picks it up on its long poll and reports fixed codes.
  const probeStarted = Date.now();
  const { id: probeId } = (await call("/admin/app-routes/probe", {
    host: upstreamIp,
    port: 8080,
    scheme: "http",
    path: "/",
  })) as { id: string };
  const probed = await until("agent to answer the probe", async () => {
    const view = (await call(`/admin/app-routes/probe/${probeId}`)) as {
      status: string;
      results: { gatewayId: string; tcp: string; http: { status: number } | null }[];
    };
    const mine = view.results.find((row) => row.gatewayId === "e2e-agent");
    return mine ? mine : undefined;
  });
  process.stdout.write(`Probe answered in ${Date.now() - probeStarted} ms.\n`);
  // The docker bridge is reachable from the host only on Linux (as in CI).
  if (process.platform === "linux") {
    assert.equal(probed.tcp, "ok");
    assert.deepEqual(probed.http, { status: 200 });
  }
  const host = (label: string) => `${label}.apps.hsulab.test`;
  const first = await until("Traefik to load the routes", async () => {
    const response = await fetchVia(host("pub"));
    return response.status === 200 ? response : undefined;
  });

  // Public: reaches the upstream with the original host; a forged user header is cleared.
  const echoed = JSON.parse(first.body) as { host: string; user: string; secret: string };
  assert.equal(echoed.host, host("pub"));
  const forged = JSON.parse(
    (await fetchVia(host("pub"), "/", { "x-auth-request-user": "intruder" })).body,
  ) as { user: string; secret: string };
  assert.equal(forged.user, "", "visitors cannot inject a user identity");
  const forgedIdentity = JSON.parse(
    (
      await fetchVia(host("pub"), "/", {
        "x-hsulab-identity": "eyJhbGciOiJub25lIn0.e30.",
        "x-auth-request-name": "intruder",
        "x-auth-request-groups": "admin",
      })
    ).body,
  ) as { identity: string; name: string; groups: string };
  assert.deepEqual(
    [forgedIdentity.identity, forgedIdentity.name, forgedIdentity.groups],
    ["", "", ""],
    "public routes carry no identity, and a visitor's copy is removed",
  );

  // SSO: browsers go to Portal; other requests get 401; the callback reaches the API.
  const browser = await fetchVia(host("lab"), "/lab?x=1", { accept: "text/html" });
  assert.equal(browser.status, 302);
  assert.ok(String(browser.headers.location).startsWith(`${origin}/api/v1/gateway/authorize?`));
  assert.equal(
    (await fetchVia(host("lab"), "/data", { accept: "application/json" }, "POST")).status,
    401,
  );
  const badCode = await fetchVia(host("lab"), `/_hsulab/auth/callback?code=${"x".repeat(43)}`);
  assert.equal(badCode.status, 400, "the callback is answered by the agent, not the app");

  // Complete the SSO round trip with a one-time code, then reach the app as that account.
  const state = String(browser.headers["set-cookie"]?.[0] ?? "").split(";")[0]!;
  const stateValue = state.split("=")[1]!;
  const code = randomBytes(32).toString("base64url");
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  await db.gatewayCode.create({
    data: {
      codeHash: digest(code),
      stateHash: digest(stateValue),
      appId: sso.applicationId,
      userId: user.id,
      sessionId: session.id,
      returnUrl: `https://${host("lab")}/lab?x=1`,
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  const callback = await fetchVia(host("lab"), `/_hsulab/auth/callback?code=${code}`, {
    cookie: state,
  });
  assert.equal(callback.status, 303);
  const gatewayCookie = (callback.headers["set-cookie"] as string[])
    .find((value) => value.startsWith("__Host-hsulab_gw="))!
    .split(";")[0]!;
  const signedIn = JSON.parse(
    (
      await fetchVia(host("lab"), "/lab", {
        cookie: gatewayCookie,
        "x-auth-request-user": "forged",
      })
    ).body,
  ) as { user: string; secret: string; uri: string };
  assert.equal(signedIn.user, user.id, "the app sees the verified account");
  // The signed identity verifies with Portal's published key set and is bound to this host.
  const keySet = (await (
    await app.request("/.well-known/hsulab-gateway-keys.json")
  ).json()) as JSONWebKeySet;
  const identityJws = (signedIn as unknown as { identity: string }).identity;
  const verified = await jwtVerify(identityJws, createLocalJWKSet(keySet), {
    issuer: origin,
    audience: host("lab"),
    algorithms: ["ES256"],
  });
  assert.equal(verified.payload.sub, user.id);
  assert.equal(verified.payload.preferred_username, user.username);
  await assert.rejects(
    jwtVerify(identityJws, createLocalJWKSet(keySet), { issuer: origin, audience: host("pub") }),
    "an assertion for one app is useless at another",
  );
  assert.equal(
    (signedIn as unknown as { cookie: string }).cookie,
    "",
    "gateway cookies never reach the app",
  );

  // Public paths also scrub gateway secrets while keeping the application's credentials.
  const publicSecrets = JSON.parse(
    (
      await fetchVia(host("pub"), "/", {
        cookie: gatewayCookie + "; app=keep",
        authorization: "Bearer hsl_fixture",
        "x-auth-request-user": "forged",
      })
    ).body,
  );
  assert.equal(publicSecrets.cookie, "app=keep");
  assert.equal(publicSecrets.authorization, "");
  assert.equal(publicSecrets.user, "");
  const appAuth = JSON.parse(
    (await fetchVia(host("pub"), "/", { authorization: "Bearer application-token" })).body,
  );
  assert.equal(appAuth.authorization, "Bearer application-token");
  for (const path of ["/api%2fsecret", "/api//secret", "/api%252fsecret"]) {
    assert.notEqual(
      (await fetchVia(host("lab"), path, { accept: "application/json" })).status,
      200,
      path,
    );
  }
  assert.equal(
    (await fetchVia(host("lab"), "/API", { accept: "application/json" })).status,
    401,
    "case changes cannot relax authentication",
  );
  const personal = await call("/me/access-tokens", {
    name: "fixture personal",
    routeIds: [sso.id],
    expiresAt: null,
  });
  const service = await call("/admin/access-tokens", {
    name: "fixture service",
    routeIds: [sso.id],
    expiresAt: null,
    rateLimit: 1,
  });
  const authHeaders = { cookie: gatewayCookie, accept: "application/json" };
  await until("personal token state", async () =>
    (await fetchVia(host("lab"), "/api", { authorization: "Bearer " + personal.token })).status ===
    200
      ? true
      : undefined,
  );
  const viaPersonal = JSON.parse(
    (await fetchVia(host("lab"), "/api", { authorization: "Bearer " + personal.token })).body,
  ) as { identity: string };
  const personalClaims = await jwtVerify(viaPersonal.identity, createLocalJWKSet(keySet), {
    issuer: origin,
    audience: host("lab"),
  });
  assert.equal(personalClaims.payload.token_kind, "personal");
  assert.equal(personalClaims.payload.sub, user.id);
  await until("service token state", async () =>
    (await fetchVia(host("lab"), "/api", { authorization: "Bearer " + service.token })).status ===
    200
      ? true
      : undefined,
  );
  assert.equal(
    (await fetchVia(host("lab"), "/api", { authorization: "Bearer " + service.token })).status,
    429,
  );
  const serviceItem = service.item as { id: string };
  await call("/admin/access-tokens/" + serviceItem.id + "/revoke", {});
  await until(
    "token revocation",
    async () =>
      (await fetchVia(host("lab"), "/api", { authorization: "Bearer " + service.token })).status ===
      401
        ? true
        : undefined,
    5000,
  );
  const role = await db.userRole.findFirstOrThrow({ where: { userId: user.id } });
  await db.userRole.delete({ where: { userId_roleId: { userId: user.id, roleId: role.roleId } } });
  await until(
    "role removal",
    async () =>
      (await fetchVia(host("lab"), "/lab", authHeaders)).status === 403 ? true : undefined,
    5000,
  );
  assert.equal(
    (await fetchVia(host("lab"), "/api", { authorization: "Bearer " + personal.token })).status,
    401,
    "personal tokens follow the owner's roles",
  );
  await db.userRole.create({ data: { userId: user.id, roleId: role.roleId } });
  await until(
    "new role without another sign-in",
    async () =>
      (await fetchVia(host("lab"), "/lab", authHeaders)).status === 200 ? true : undefined,
    5000,
  );
  await db.user.update({ where: { id: user.id }, data: { status: "DISABLED" } });
  await until(
    "disabled account",
    async () =>
      (await fetchVia(host("lab"), "/lab", authHeaders)).status === 401 ? true : undefined,
    5000,
  );
  await db.user.update({ where: { id: user.id }, data: { status: "ACTIVE" } });
  await until(
    "restored account",
    async () =>
      (await fetchVia(host("lab"), "/lab", authHeaders)).status === 200 ? true : undefined,
    5000,
  );
  await db.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  await until(
    "session revocation",
    async () =>
      (await fetchVia(host("lab"), "/lab", authHeaders)).status === 401 ? true : undefined,
    5000,
  );
  await db.session.update({ where: { id: session.id }, data: { revokedAt: null } });
  await until(
    "restored test session",
    async () =>
      (await fetchVia(host("lab"), "/lab", authHeaders)).status === 200 ? true : undefined,
    5000,
  );
  const personalItem = personal.item as { id: string };
  await db.accessToken.update({ where: { id: personalItem.id }, data: { expiresAt: new Date(0) } });
  await until(
    "expired token",
    async () =>
      (await fetchVia(host("lab"), "/api", { authorization: "Bearer " + personal.token }))
        .status === 401
        ? true
        : undefined,
    5000,
  );

  // Disabled → maintenance page; allowlist refuses other clients; unknown hosts are not served.
  const off = await fetchVia(host("off"));
  assert.equal(off.status, 503);
  assert.match(off.body, /暫停中/);
  assert.equal((await fetchVia(host("fenced"))).status, 403);
  assert.equal((await fetchVia(host("nobody"))).status, 404);

  // Switch a route off and publish: the gateway follows.
  await call(
    `/admin/app-routes/${pub.id}`,
    { expectedRevision: pub.revision, enabled: false },
    "PATCH",
  );
  assert.equal((await call("/admin/app-routes/publish", { expectedVersion: 1 })).version, 2);
  await until("v2 at the gateway", async () =>
    (await fetchVia(host("pub"))).status === 503 ? true : undefined,
  );
  assert.equal(await appliedVersion(), 2);

  // Portal unreachable: keep serving; an agent restart starts from the last verified copy.
  api.close();
  api = null;
  assert.equal(
    (await fetchVia(host("lab"), "/lab", authHeaders)).status,
    200,
    "known sessions work through a Portal outage",
  );
  await stopAgent();
  agent = startAgent(1); // nothing listens on port 1
  rmSync(join(root, "dynamic", "apps.yaml"));
  await until("the restarted agent to restore v2 from disk", async () =>
    (await fetchVia(host("pub"))).status === 503 ? true : undefined,
  );
  assert.equal((await fetchVia(host("pub"))).status, 503, "v2 (pub disabled) restored, not v1");

  assert.equal(
    (await fetchVia(host("lab"), "/lab", authHeaders)).status,
    200,
    "signed access survives restart",
  );
  // A new agent without a signed access state fails closed during an outage.
  await stopAgent();
  const accessPath = join(root, "state", "access.json");
  const accessSaved = readFileSync(accessPath, "utf8");
  rmSync(accessPath);
  agent = startAgent(1);
  await until("fresh agent denial", async () =>
    (await fetchVia(host("lab"), "/lab", authHeaders)).status === 503 ? true : undefined,
  );
  await stopAgent();
  writeFileSync(accessPath, accessSaved, { mode: 0o600 });

  // A version Portal never signed is refused; the gateway keeps v2.
  await stopAgent();
  const restartedApi = await freePort();
  api = serve({ fetch: app.fetch, port: restartedApi, hostname: "0.0.0.0" });
  const latest = await db.gatewayConfigVersion.findFirstOrThrow({ where: { version: 2 } });
  await db.gatewayConfigVersion.create({
    data: {
      version: 3,
      body: latest.body
        .replace('"version":2', '"version":3')
        .replace('"enabled":false', '"enabled":true'),
      signature: latest.signature,
    },
  });
  agent = startAgent(restartedApi);
  await until("the agent to report the refusal", async () => {
    const report = await db.gatewayAgentReport.findUnique({ where: { agentId: "e2e-agent" } });
    return report?.lastError?.includes("bad_signature") ? true : undefined;
  });
  assert.equal(await appliedVersion(), 2);
  assert.equal(
    (await fetchVia(host("pub"))).status,
    503,
    "tampered v3 did not re-enable the route",
  );

  process.stdout.write(
    `Apps gateway end to end (${TRAEFIK_IMAGE}): public, SSO round trip, credential stripping, role/session/account revocation, personal/service tokens, expiry and limits, fresh-agent denial, maintenance, allowlist, publish, Portal outage, restart from last-good, tampered version refused.\n`,
  );
} finally {
  agent?.kill("SIGTERM");
  api?.close();
  for (const name of containers) spawnSync("docker", ["rm", "--force", name], { timeout: 30_000 });
  if (network) spawnSync("docker", ["network", "rm", network], { timeout: 30_000 });
  rmSync(root, { recursive: true, force: true });
  const routes = await db.appRoute.findMany({ select: { id: true, applicationId: true } });
  await db.appRoute.deleteMany({});
  await db.application.deleteMany({
    where: { id: { in: routes.map((route) => route.applicationId) } },
  });
  await db.gatewayConfigVersion.deleteMany({});
  await db.gatewayAgentReport.deleteMany({});
  await db.upstreamNetwork.deleteMany({});
  await db.auditEvent.deleteMany({ where: { actorId: { in: userIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.$disconnect();
}
