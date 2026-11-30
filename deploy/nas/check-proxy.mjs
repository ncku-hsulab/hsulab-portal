import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

// Use the real NAS routes and current IP-handling code, with synthetic HTTP backends.
const portal = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const website = resolve(portal, "../website");
const root = mkdtempSync(join(tmpdir(), "hsulab-proxy-check-"));
const prefix = `hsulab-proxy-check-${randomUUID().slice(0, 8)}`;
const settings = parseEnv(readFileSync(join(portal, "deploy/nas/settings.env.example"), "utf8"));
const infra = Bun.YAML.parse(readFileSync(join(portal, "deploy/nas/compose.yaml"), "utf8"));
const routes = Bun.YAML.parse(readFileSync(join(portal, "deploy/nas/routes.yaml"), "utf8"));
const containers = [];
const networks = [];
const report = {
  startedAt: new Date().toISOString(),
  images: {},
  sourceHashes: {},
  checks: [],
  passed: false,
};
function docker(...args) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout.trim();
}
const inspect = (name) => JSON.parse(docker("inspect", name))[0];
function container(name, network, image, args = [], command = []) {
  docker(
    "create",
    "--name",
    name,
    "--label",
    `hsulab.proxy-check=${prefix}`,
    "--network",
    network,
    ...args,
    image,
    ...command,
  );
  containers.push(name);
}
const address = (name, network) => inspect(name).NetworkSettings.Networks[network].IPAddress;
const mount = (source, target) => [
  "--mount",
  `type=bind,source=${source},target=${target},readonly`,
];
function source(file, destination) {
  const bytes = readFileSync(file);
  report.sourceHashes[
    file.startsWith(portal)
      ? file.slice(portal.length + 1)
      : `website/${file.slice(website.length + 1)}`
  ] = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(join(root, destination), bytes);
  return join(root, destination);
}
async function ready(check) {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      return check();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  return check();
}
const edge = `${prefix}-edge`;
const apps = `${prefix}-apps`;
const tunnel = `${prefix}-tunnel-peer`;
const edgeAttacker = `${prefix}-edge-attacker`;
const appAttacker = `${prefix}-app-attacker`;
const proxy = `${prefix}-traefik`;
const api = `${prefix}-api`;
const web = `${prefix}-web`;
let failure;
try {
  const endpoint =
    process.env.DOCKER_HOST ??
    docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
  assert.ok(endpoint.startsWith("unix://"), "Proxy rehearsal requires a local Unix Docker socket");
  for (const [key, image] of Object.entries({
    traefik: settings.TRAEFIK_IMAGE,
    portal: "hsulab-portal:ci-check",
    website: "hsulab-web:ci-check",
  })) {
    const result = spawnSync("docker", ["image", "inspect", image], { encoding: "utf8" });
    assert.equal(result.status, 0, `Required image not cached: ${image}; see DEPLOYMENT.md`);
    report.images[key] = JSON.parse(result.stdout)[0].Id;
  }
  for (const name of [edge, apps]) {
    docker("network", "create", "--internal", "--label", `hsulab.proxy-check=${prefix}`, name);
    networks.push(name);
  }
  for (const [name, network] of [
    [tunnel, edge],
    [edgeAttacker, edge],
    [appAttacker, apps],
  ]) {
    container(
      name,
      network,
      report.images.portal,
      ["--entrypoint", "node"],
      ["-e", "setInterval(() => {}, 1000)"],
    );
    docker("start", name);
  }
  const tunnelIp = address(tunnel, edge);
  routes.http.middlewares["tunnel-only"].ipAllowList.sourceRange = [`${tunnelIp}/32`];
  writeFileSync(join(root, "routes.yaml"), JSON.stringify(routes));
  // Reuse every production Traefik flag, including header trust and access-log exclusions.
  const command = infra.services.traefik.command.map((flag) =>
    flag.replace("${TUNNEL_IP:?}", tunnelIp),
  );
  container(
    proxy,
    apps,
    report.images.traefik,
    [
      ...mount(join(root, "routes.yaml"), "/etc/traefik/routes.yaml"),
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges:true",
    ],
    command,
  );
  docker("network", "connect", edge, proxy);
  docker("start", proxy);
  const proxyIp = address(proxy, apps);
  writeFileSync(
    join(root, "portal-probe.mjs"),
    `
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { clientInfo } from "./apps/api/src/lib/device.ts";
for (const port of [80, 3001, 3002, 3003]) {
  const app = new Hono();
  app.all("*", c => c.json({ port, peer: getConnInfo(c).remote.address?.replace(/^::ffff:/, ""), ip: clientInfo(c, true, [process.env.TRUSTED_PROXY_IPS]).ipAddress, url: c.req.url, headers: Object.fromEntries(c.req.raw.headers) }));
  serve({ fetch: app.fetch, hostname: "0.0.0.0", port });
}
`,
  );
  const device = source(join(portal, "apps/api/src/lib/device.ts"), "device.ts");
  container(
    api,
    apps,
    report.images.portal,
    [
      "--network-alias",
      "hsulab-portal-api",
      "--network-alias",
      "hsulab-portal-dashboard",
      "--env",
      `TRUSTED_PROXY_IPS=${proxyIp}`,
      "--entrypoint",
      "node",
      "--no-healthcheck",
      ...mount(device, "/app/apps/api/src/lib/device.ts"),
      ...mount(join(root, "portal-probe.mjs"), "/app/portal-probe.mjs"),
    ],
    ["/app/portal-probe.mjs"],
  );
  const server = source(join(website, "deploy/server.mjs"), "server.mjs");
  writeFileSync(
    join(root, "website-probe.mjs"),
    `export default { fetch(request) { return Response.json({ ip: request.ip, url: request.url, headers: Object.fromEntries(request.headers) }); } };\n`,
  );
  container(
    web,
    apps,
    report.images.website,
    [
      "--network-alias",
      "hsulab-web",
      "--env",
      `TRUSTED_PROXY_IPS=${proxyIp}`,
      "--env",
      "WEBSITE_PUBLIC_ORIGIN=https://hsulab.net",
      "--entrypoint",
      "bun",
      "--no-healthcheck",
      ...mount(server, "/app/deploy/server.mjs"),
      ...mount(join(root, "website-probe.mjs"), "/app/dist/server/server.js"),
    ],
    ["/app/deploy/server.mjs"],
  );
  for (const name of [api, web, proxy]) docker("start", name);
  function request(client, url, headers = {}) {
    return JSON.parse(
      docker(
        "exec",
        client,
        "node",
        "--input-type=module",
        "-e",
        `
import { request } from "node:http";
const req = request(${JSON.stringify(url)}, { headers: ${JSON.stringify(headers)}, timeout: 3000 }, response => {
  const chunks = [];
  response.on("data", chunk => chunks.push(chunk));
  response.on("end", () => console.log(JSON.stringify({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() })));
});
req.on("timeout", () => req.destroy(new Error("Request timed out")));
req.on("error", error => { console.error(error.message); process.exitCode = 1; });
req.end();
`,
      ),
    );
  }
  function body(response) {
    assert.equal(response.status, 200, response.body);
    return JSON.parse(response.body);
  }
  const proxyUrl = `http://${address(proxy, edge)}:8080`;
  const cases = [
    ["hsulab.net", "/proxy-check", "web", null],
    ["portal.hsulab.net", "/proxy-check", "dashboard", 80],
    ["portal.hsulab.net", "/api/proxy-check", "api", 3001],
    ["portal.hsulab.net", "/.well-known/proxy-check", "oidc", 3002],
    ["portal.hsulab.net", "/.well-known/hsulab-gateway-keys.json", "api", 3001],
    ["portal.hsulab.net", "/.well-known/connect-token-keys.json", "api", 3001],
    ["portal.hsulab.net", "/auth?client_id=proxy-check", "oidc", 3002],
    ["portal.hsulab.net", "/auth/proxy-check-resume", "oidc", 3002],
    ["portal.hsulab.net", "/authentication", "dashboard", 80],
    ["portal.hsulab.net", "/sso/proxy-check", "saml", 3003],
  ];
  await ready(() =>
    body(
      request(tunnel, `${proxyUrl}/proxy-check`, {
        host: "hsulab.net",
        "cf-connecting-ip": "198.51.100.42",
      }),
    ),
  );
  for (const [host, path, service, port] of cases) {
    for (const visitor of ["198.51.100.42", "2001:db8::42"]) {
      const response = request(tunnel, proxyUrl + path, {
        host,
        "cf-connecting-ip": visitor,
        "x-forwarded-for": "192.0.2.99",
        "x-forwarded-proto": "http",
        "x-forwarded-host": "attacker.invalid",
        authorization: "Bearer proxy-check-secret-sentinel",
        cookie: "proxy-check-cookie-sentinel",
      });
      const data = body(response);
      assert.equal(data.ip, visitor);
      assert.equal(data.headers["x-forwarded-proto"], "https");
      assert.equal(response.headers["x-content-type-options"], "nosniff");
      if (port) {
        assert.equal(data.port, port);
        assert.equal(data.peer, proxyIp);
      } else assert.equal(data.url, `https://hsulab.net${path}`);
    }
    assert.equal(
      request(edgeAttacker, proxyUrl + path, {
        host,
        "cf-connecting-ip": "198.51.100.42",
        "x-forwarded-for": tunnelIp,
      }).status,
      403,
    );
    report.checks.push({ service, ipv4: true, ipv6: true, forgedPeerDenied: true, https: true });
  }
  for (const [host, path] of [cases[0], cases[2]]) {
    const data = body(
      request(tunnel, proxyUrl + path, {
        host,
        "cf-connecting-ip": "not-an-ip",
        "x-forwarded-for": "198.51.100.99",
      }),
    );
    assert.equal(data.ip, proxyIp);
    const withoutCf = body(
      request(tunnel, proxyUrl + path, { host, "x-forwarded-for": "198.51.100.99" }),
    );
    assert.equal(withoutCf.ip, host === "hsulab.net" ? proxyIp : tunnelIp);
  }
  const attackerIp = address(appAttacker, apps);
  for (const url of [
    `http://${address(api, apps)}:3001/proxy-check`,
    `http://${address(web, apps)}:3000/proxy-check`,
  ]) {
    const data = body(
      request(appAttacker, url, {
        "cf-connecting-ip": "198.51.100.99",
        "x-forwarded-for": "198.51.100.99",
      }),
    );
    assert.equal(data.ip, attackerIp);
  }
  const unknown = request(tunnel, proxyUrl + "/proxy-check", { host: "unregistered.hsulab.net" });
  assert.equal(unknown.status, 404);
  // No published origin ports, and an edge-only peer cannot reach either app network.
  for (const name of [api, web, proxy])
    assert.deepEqual(inspect(name).HostConfig.PortBindings ?? {}, {});
  for (const url of [
    `http://${address(api, apps)}:3001/proxy-check`,
    `http://${address(web, apps)}:3000/proxy-check`,
  ]) {
    const result = JSON.parse(
      docker(
        "exec",
        tunnel,
        "node",
        "--input-type=module",
        "-e",
        `
try { await fetch(${JSON.stringify(url)}, { signal: AbortSignal.timeout(1000) }); console.log(false); }
catch { console.log(true); }
`,
      ),
    );
    assert.equal(result, true);
  }
  docker("stop", web);
  assert.equal(request(tunnel, proxyUrl + "/proxy-check", { host: "hsulab.net" }).status, 502);
  docker("start", web);
  await ready(() =>
    body(
      request(tunnel, proxyUrl + "/proxy-check", {
        host: "hsulab.net",
        "cf-connecting-ip": "198.51.100.42",
      }),
    ),
  );
  const logs = docker("logs", proxy);
  assert.ok(
    !logs.includes("proxy-check-secret-sentinel") && !logs.includes("proxy-check-cookie-sentinel"),
  );
  report.checks.push({
    invalidIpIgnored: true,
    missingCfDoesNotTrustForgedXff: true,
    directHeaderForgeryIgnored: true,
    edgeCannotReachOrigins: true,
    unknownHostDenied: true,
    backendFailure502: true,
    backendRestartRecovered: true,
    privateHeadersNotLogged: true,
  });
  report.passed = true;
  console.log(
    "Traefik proxy check passed: real peer allowlist, visitor IPv4/IPv6, routes, spoof rejection, origin isolation and restart recovery",
  );
} catch (error) {
  failure = error;
} finally {
  const cleanupErrors = [];
  if (failure) {
    for (const name of [proxy, api, web]) {
      const logs = spawnSync("docker", ["logs", name], { encoding: "utf8", timeout: 10_000 });
      writeFileSync(join(root, `${name}.log`), `${logs.stdout ?? ""}${logs.stderr ?? ""}`, {
        mode: 0o600,
      });
    }
  }
  for (const name of containers.reverse()) {
    if (spawnSync("docker", ["rm", "--force", name], { timeout: 30_000 }).status !== 0)
      cleanupErrors.push(name);
  }
  for (const name of networks.reverse()) {
    if (spawnSync("docker", ["network", "rm", name], { timeout: 30_000 }).status !== 0)
      cleanupErrors.push(name);
  }
  report.cleanupErrors = cleanupErrors;
  report.finishedAt = new Date().toISOString();
  report.passed &&= !failure && cleanupErrors.length === 0;
  if (failure) report.error = failure.message;
  writeFileSync(join(root, "report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  console.log(`Proxy report: ${join(root, "report.json")}`);
  if (failure || cleanupErrors.length) {
    console.error(failure?.message ?? `Cleanup failed: ${cleanupErrors.join(", ")}`);
    process.exitCode = 1;
  }
}
