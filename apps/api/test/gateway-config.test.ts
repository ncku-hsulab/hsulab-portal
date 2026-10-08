import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  canonicalJson,
  configProblems,
  networkProblem,
  parseCidr,
  renderTraefik,
  signConfig,
  targetProblem,
  verifyConfig,
  type GatewayConfig,
} from "../src/features/app-routes/gateway-config.ts";

const approved = [parseCidr("10.70.0.0/16")!, parseCidr("fd12:3456::/32")!];

test("CIDRs must be network addresses; IPv4 and IPv6 both parse", () => {
  assert.equal(parseCidr("10.70.0.0/16")?.text, "10.70.0.0/16");
  assert.equal(parseCidr("10.70.1.0/16"), null, "host bits set");
  assert.equal(parseCidr("10.70.0.0/33"), null);
  assert.equal(parseCidr("example.com/24"), null);
  assert.equal(parseCidr("fd12:3456::/32")?.prefix, 32);
});

test("targets: only IPs inside approved networks, never blocked ranges", () => {
  assert.equal(targetProblem("10.70.50.20", approved), null);
  assert.equal(targetProblem("fd12:3456::5", approved), null);
  assert.equal(targetProblem("10.71.0.1", approved), "network_not_approved");
  assert.equal(targetProblem("8.8.8.8", approved), "network_not_approved");
  assert.equal(targetProblem("nas.local", approved), "not_ip");
  for (const address of ["127.0.0.1", "169.254.169.254", "10.42.0.9", "10.43.0.1", "::1"])
    assert.equal(
      targetProblem(address, [...approved, parseCidr("10.0.0.0/8")!, parseCidr("0.0.0.0/0")!]),
      "blocked_target",
      address,
    );
  assert.equal(
    targetProblem("10.70.50.1", approved, [parseCidr("10.70.50.1/32")!]),
    "blocked_target",
    "operator-blocked addresses such as the node itself",
  );
});

test("approved networks must be private address space (no open proxy)", () => {
  assert.equal(networkProblem(parseCidr("10.70.0.0/16")!), null);
  assert.equal(networkProblem(parseCidr("192.168.1.0/24")!), null);
  assert.equal(networkProblem(parseCidr("0.0.0.0/0")!), "not_private");
  assert.equal(networkProblem(parseCidr("140.116.0.0/16")!), "not_private");
  assert.equal(networkProblem(parseCidr("8.0.0.0/7")!), "not_private");
});

const config: GatewayConfig = {
  format: 1,
  version: 3,
  issuedAt: "2026-10-06T00:00:00.000Z",
  suffix: "apps.hsulab.net",
  networks: ["10.70.0.0/16"],
  routes: [
    {
      id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01",
      host: "notebook.apps.hsulab.net",
      enabled: true,
      upstream: { scheme: "http", host: "10.70.50.20", port: 8888, insecure: false },
      access: "SSO_ROLES",
      sourceAllowlist: ["140.116.0.0/16"],
      rules: [
        {
          id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1b01",
          prefix: "/api",
          methods: [],
          mode: "SSO_OR_TOKEN",
        },
      ],
      tokenHeader: null,
    },
    {
      id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a02",
      host: "status.apps.hsulab.net",
      enabled: false,
      upstream: { scheme: "https", host: "10.70.50.21", port: 443, insecure: true },
      access: "PUBLIC",
      sourceAllowlist: [],
      rules: [],
      tokenHeader: null,
    },
  ],
};

test("configuration invariants are checked on both sides", () => {
  assert.deepEqual(configProblems(config), []);
  const bad: GatewayConfig = {
    ...config,
    routes: [
      { ...config.routes[0]!, host: "a.b.apps.hsulab.net" },
      { ...config.routes[1]!, host: "login.apps.hsulab.net" },
      {
        ...config.routes[0]!,
        id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a03",
        upstream: { ...config.routes[0]!.upstream, host: "10.43.0.10" },
      },
    ],
  };
  const problems = configProblems(bad);
  assert.ok(problems.some((item) => item.includes("one label")));
  assert.ok(problems.some((item) => item.endsWith("blocked_target")));
  assert.equal(problems.filter((item) => item.includes("one label")).length, 2);
});

test("signatures cover the canonical body; any change or other key fails", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const body = canonicalJson(config);
  assert.equal(body, canonicalJson(JSON.parse(JSON.stringify(config))));
  const signature = signConfig(body, priv);
  assert.equal(verifyConfig(body, signature, pub), true);
  assert.equal(verifyConfig(body.replace("8888", "8889"), signature, pub), false);
  const other = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" });
  assert.equal(verifyConfig(body, signature, other.toString("base64")), false);
  assert.equal(verifyConfig(body, "not-a-signature", pub), false);
});

test("Traefik rendering: local access check per rule, disabled routes hit maintenance, one wildcard cert", () => {
  const rendered = renderTraefik(config, {
    authUrl: "http://127.0.0.1:8082",
    maintenanceUrl: "http://127.0.0.1:8081",
    certResolver: "letsencrypt",
  });
  const routers = rendered.http.routers as Record<string, Record<string, unknown>>;
  const middlewares = rendered.http.middlewares as Record<string, Record<string, unknown>>;
  const id = "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01";
  const sso = routers[`app-${id}`]!;
  assert.deepEqual(sso.middlewares, [`app-${id}-allow`, `app-${id}-check-default`]);
  const check = middlewares[`app-${id}-check-default`]!.forwardAuth as Record<string, unknown>;
  assert.equal(check.address, `http://127.0.0.1:8082/check?route=${id}&rule=default`);
  const rule = routers[`app-${id}-rule-4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1b01`]!;
  assert.equal(
    rule.rule,
    "Host(`notebook.apps.hsulab.net`) && (Path(`/api`) || PathPrefix(`/api/`))",
  );
  assert.ok((rule.priority as number) > (sso.priority as number));
  assert.deepEqual(sso.tls, {
    certResolver: "letsencrypt",
    domains: [{ main: "*.apps.hsulab.net" }],
  });
  assert.equal(routers[`app-${id}-callback`]!.service, "gateway-auth");
  assert.equal(routers["app-4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a02"]!.service, "maintenance");
  const services = rendered.http.services as Record<string, unknown>;
  assert.equal(
    services["app-4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a02"],
    undefined,
    "no upstream for disabled",
  );
});
