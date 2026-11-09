import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  canonicalJson,
  configProblems,
  gatewayConfigSchema,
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

test("approved networks accept public/private IPv4/IPv6 while wholly forbidden ranges remain blocked", () => {
  for (const cidr of [
    "10.70.0.0/16",
    "192.168.1.0/24",
    "140.116.0.0/16",
    "8.0.0.0/7",
    "2001:4860::/32",
    "fd12:3456::/32",
    "0.0.0.0/0",
    "::/0",
  ])
    assert.equal(networkProblem(parseCidr(cidr)!), null, cidr);
  for (const cidr of [
    "127.0.0.0/8",
    "169.254.169.254/32",
    "224.0.0.0/4",
    "::1/128",
    "fd20:ce::254/128",
    "fd00:ec2::254/128",
    "10.43.0.1/32",
    "10.70.50.1/32",
    "10.70.50.100/32",
  ])
    assert.equal(networkProblem(parseCidr(cidr)!), "blocked", cidr);
  for (const cidr of [
    "140.116.1.0/16",
    "2001:4860::1/32",
    "8.8.8.8/33",
    "2001:4860::/129",
    "example.test/24",
  ])
    assert.equal(parseCidr(cidr), null, cidr);
});

const config: GatewayConfig = {
  format: 1,
  allowAnyUpstream: false,
  version: 3,
  issuedAt: "2026-10-06T00:00:00.000Z",
  suffix: "apps.hsulab.net",
  networks: ["10.70.0.0/16"],
  routes: [
    {
      id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01",
      host: "notebook.apps.hsulab.net",
      ingress: "INTERNAL",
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
      ingress: "INTERNAL",
      enabled: false,
      upstream: { scheme: "https", host: "10.70.50.21", port: 443, insecure: true },
      access: "PUBLIC",
      sourceAllowlist: [],
      rules: [],
      tokenHeader: null,
    },
  ],
};

test("registered public networks work with any-mode disabled without bypassing hard or operator blocks", () => {
  for (const [cidr, host] of [
    ["140.116.0.0/16", "140.116.1.2"],
    ["2001:4860::/32", "2001:4860::8888"],
  ]) {
    const candidate = {
      ...config,
      networks: [cidr!],
      routes: [{ ...config.routes[0]!, upstream: { ...config.routes[0]!.upstream, host: host! } }],
    };
    assert.deepEqual(configProblems(candidate), []);
    assert.ok(
      configProblems(candidate, [parseCidr(`${host}/${host!.includes(":") ? 128 : 32}`)!]).some(
        (problem) => problem.includes("blocked_target"),
      ),
    );
    assert.ok(
      configProblems({ ...candidate, networks: [] }).some((problem) =>
        problem.includes("network_not_approved"),
      ),
    );
  }
  const wide = [parseCidr("0.0.0.0/0")!, parseCidr("::/0")!];
  for (const host of [
    "127.0.0.1",
    "169.254.169.254",
    "fd20:ce::254",
    "10.43.0.1",
    "10.70.50.1",
    "10.70.50.100",
  ])
    assert.equal(targetProblem(host, wide), "blocked_target", host);
  assert.ok(
    configProblems({ ...config, networks: ["140.116.1.0/16"] }).some((problem) =>
      problem.startsWith("networks:"),
    ),
  );
});

test("Traefik rendering accepts independent private-Service auth and maintenance endpoints", () => {
  const authUrl = "http://portal-gateway-agent.kube-system.svc.cluster.local:8082";
  const maintenanceUrl = "http://portal-gateway-agent.kube-system.svc.cluster.local:8081";
  const rendered = renderTraefik(config, { authUrl, maintenanceUrl, certResolver: "letsencrypt" });
  assert.equal(
    rendered.http.services["gateway-auth"] &&
      JSON.stringify(rendered.http.services["gateway-auth"]).includes(authUrl),
    true,
  );
  assert.equal(JSON.stringify(rendered.http.services.maintenance).includes(maintenanceUrl), true);
  assert.ok(JSON.stringify(rendered.http.middlewares).includes(`${authUrl}/check?route=`));
});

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

test("signed any-upstream policy permits direct global/private IPv4/IPv6, while legacy configs default to approved networks", () => {
  const { allowAnyUpstream: _mode, ...legacy } = config;
  assert.equal(gatewayConfigSchema.parse(legacy).allowAnyUpstream, false);
  for (const host of ["8.8.8.8", "10.71.0.5", "2001:4860:4860::8888", "fd12:3456::5"]) {
    assert.equal(targetProblem(host, []), "network_not_approved");
    assert.equal(targetProblem(host, [], [], true), null);
    for (const access of ["PUBLIC", "SSO", "SSO_ROLES"] as const) {
      const candidate = {
        ...config,
        networks: [],
        allowAnyUpstream: true,
        routes: [
          { ...config.routes[0]!, access, upstream: { ...config.routes[0]!.upstream, host } },
        ],
      };
      assert.deepEqual(configProblems(candidate), []);
      assert.ok(
        configProblems({ ...candidate, allowAnyUpstream: false }).some((problem) =>
          problem.includes("network_not_approved"),
        ),
      );
    }
  }
  for (const any of [false, true]) {
    for (const host of [
      "127.0.0.1",
      "169.254.169.254",
      "100.100.100.200",
      "224.0.0.1",
      "255.255.255.255",
      "10.43.0.1",
      "10.70.50.1",
      "10.70.50.100",
      "::1",
      "fe80::1",
      "ff02::1",
      "::ffff:7f00:1",
      "64:ff9b::7f00:1",
      "fd00:ec2::254",
      "fd20:ce::254",
    ]) {
      assert.equal(targetProblem(host, approved, [], any), "blocked_target", `${any}: ${host}`);
    }
    assert.equal(
      targetProblem("10.70.50.2", approved, [parseCidr("10.70.50.2/32")!], any),
      "blocked_target",
    );
    for (const host of [
      "nas.local",
      "http://10.70.0.46",
      "10.70.0.46:5000",
      "fe80::1%eth0",
      "010.0.0.1",
    ])
      assert.equal(targetProblem(host, approved, [], any), "not_ip");
  }
});

test("only any-mode permits ordinary cluster application IPs; API, controls and VIP remain denied", () => {
  for (const host of ["10.42.1.2", "10.43.4.5"]) {
    assert.equal(targetProblem(host, approved), "blocked_target");
    assert.equal(targetProblem(host, [], [], true), null);
  }
  for (const any of [false, true]) {
    for (const host of ["10.43.0.1", "10.70.50.1", "10.70.50.100"])
      assert.equal(targetProblem(host, approved, [], any), "blocked_target");
  }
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
