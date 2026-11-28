import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  acceptAccess,
  acceptConfig,
  runtimeBlockedCidrs,
  discoverIngressCidrs,
  isOutage,
  outageTracker,
} from "../src/features/app-routes/gateway-agent.ts";
import { AccessIndex } from "../src/features/app-routes/gateway-access.ts";
import { canonicalJson, signConfig } from "../src/features/app-routes/gateway-config.ts";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64");

function signed(version: number, upstreamHost = "10.70.50.20", key = priv) {
  const body = canonicalJson({
    format: 1,
    version,
    issuedAt: "2026-10-06T00:00:00.000Z",
    suffix: "apps.hsulab.net",
    networks: ["10.70.0.0/16"],
    routes: [
      {
        id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01",
        host: "notebook.apps.hsulab.net",
        enabled: true,
        upstream: { scheme: "http", host: upstreamHost, port: 8888, insecure: false },
        access: "SSO",
        sourceAllowlist: [],
      },
    ],
  });
  return { version, body, signature: signConfig(body, key) };
}

test("the agent applies only signed, valid, newer configurations", () => {
  assert.ok("config" in acceptConfig(signed(2), null, pub, undefined));
  assert.ok("config" in acceptConfig(signed(2), 2, pub, undefined), "same version is idempotent");
  assert.deepEqual(acceptConfig(signed(1), 2, pub, undefined), { refused: "older_version" });
  const otherKey = generateKeyPairSync("ed25519")
    .privateKey.export({ format: "der", type: "pkcs8" })
    .toString("base64");
  assert.deepEqual(acceptConfig(signed(3, "10.70.50.20", otherKey), 2, pub, undefined), {
    refused: "bad_signature",
  });
  const tampered = { ...signed(3), version: 4 };
  assert.deepEqual(acceptConfig(tampered, 2, pub, undefined), { refused: "version_mismatch" });
});

test("independent ingress discovery blocks both pod families and service aliases without blocking other apps", async () => {
  const addresses: Record<string, string[]> = {
    "ingress-pods.test": ["10.42.0.50", "fd12:3456::50"],
    "traefik-service.test": ["10.43.2.10"],
    "agent-service.test": ["10.43.2.11"],
  };
  const blocked = await discoverIngressCidrs(Object.keys(addresses), async (host, family) =>
    addresses[host]!.filter((ip) => ip.includes(":") === (family === 6)),
  );
  for (const host of Object.values(addresses).flat()) {
    const data = JSON.parse(signed(8).body);
    data.allowAnyUpstream = true;
    data.routes[0].upstream.host = host;
    const body = canonicalJson(data);
    const decision = acceptConfig(
      { version: 8, body, signature: signConfig(body, priv) },
      null,
      pub,
      blocked,
    );
    assert.ok("refused" in decision && decision.refused.includes("blocked_target"));
  }
  assert.ok("config" in acceptConfig(signed(8, "10.70.50.20"), null, pub, blocked));
  assert.ok("config" in acceptConfig(signed(8, "10.70.50.21"), null, pub, blocked));
});

test("ingress DNS refuses missing, invalid or partially failed proof; absent IPv6 records are supported", async () => {
  const noData = Object.assign(new Error("no records"), { code: "ENODATA" });
  assert.equal(
    await discoverIngressCidrs(["ingress.test"], async (_host, family) => {
      if (family === 6) throw noData;
      return ["10.42.0.50"];
    }),
    "10.42.0.50/32",
  );
  await assert.rejects(discoverIngressCidrs(["ingress.test"], async () => []));
  await assert.rejects(discoverIngressCidrs(["ingress.test"], async () => ["not-an-ip"]));
  await assert.rejects(
    discoverIngressCidrs(["ingress.test"], async (_host, family) => {
      if (family === 6) throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
      return ["10.42.0.50"];
    }),
  );
});

test("even a correctly signed configuration cannot target blocked addresses", () => {
  const decision = acceptConfig(signed(3, "10.70.50.1"), 2, pub, "10.70.50.1/32");
  assert.ok("refused" in decision && decision.refused.includes("blocked_target"));
  const outside = acceptConfig(signed(3, "192.168.1.5"), 2, pub, undefined);
  assert.ok("refused" in outside && outside.refused.includes("network_not_approved"));
});

test("agent accepts canonical signed public approval CIDRs in restricted mode and still rejects controls/self", () => {
  const candidate = (network: string, host: string) => {
    const data = JSON.parse(signed(8).body);
    data.networks = [network];
    data.routes[0].upstream.host = host;
    const body = canonicalJson(data);
    return { version: 8, body, signature: signConfig(body, priv) };
  };
  for (const [cidr, host] of [
    ["140.116.0.0/16", "140.116.1.2"],
    ["2001:4860::/32", "2001:4860::8888"],
  ] as const) {
    assert.ok("config" in acceptConfig(candidate(cidr, host), null, pub, undefined));
    assert.ok(
      "refused" in
        acceptConfig(candidate(cidr, host), null, pub, `${host}/${host.includes(":") ? 128 : 32}`),
    );
  }
  for (const [cidr, host] of [
    ["0.0.0.0/0", "10.43.0.1"],
    ["0.0.0.0/0", "10.70.50.1"],
    ["0.0.0.0/0", "10.70.50.100"],
    ["::/0", "fd20:ce::254"],
    ["140.116.1.0/16", "140.116.1.2"],
    ["2001:4860::1/32", "2001:4860::8888"],
  ] as const)
    assert.ok("refused" in acceptConfig(candidate(cidr, host), null, pub, undefined), host);
});

test("access freshness uses the signed timestamp across reloads, rejecting malformed, future and older states", () => {
  const now = Date.now();
  const envelope = (generation: number, issuedAt: number) => {
    const body = canonicalJson({
      format: 1,
      generation,
      issuedAt: new Date(issuedAt).toISOString(),
      sessions: [],
      users: [],
      tokens: [],
      routes: [],
    });
    return { generation, body, signature: signConfig(body, priv) };
  };
  const stored = envelope(5, now - 300_000);
  const restored = acceptAccess(JSON.parse(JSON.stringify(stored)), null, pub, now)!;
  assert.equal(new AccessIndex(restored).fresh(now), false, "reload must not reset the signed age");
  assert.equal(new AccessIndex(restored).fresh(now - 1), true);
  assert.equal(acceptAccess(envelope(4, now), 5, pub, now), null);
  assert.equal(acceptAccess(envelope(5, now + 1), 5, pub, now), null);
  assert.equal(acceptAccess({ ...stored, body: "{}" }, 5, pub, now), null, "tampered");
  assert.equal(
    acceptAccess({ generation: 5, body: "{", signature: signConfig("{", priv) }, 5, pub, now),
    null,
  );
  assert.equal(
    acceptAccess({ generation: 5, body: "{}", signature: signConfig("{}", priv) }, 5, pub, now),
    null,
  );
  const refreshed = acceptAccess(envelope(5, now), 5, pub, now)!;
  assert.equal(
    new AccessIndex(refreshed).fresh(now),
    true,
    "new signed timestamp can refresh the same generation",
  );
});

test("the agent requires the signed any-upstream flag and rechecks every blocked target independently", () => {
  const candidate = (host: string, allowAnyUpstream?: boolean) => {
    const data = JSON.parse(signed(8).body);
    data.networks = [];
    data.routes[0].upstream.host = host;
    if (allowAnyUpstream !== undefined) data.allowAnyUpstream = allowAnyUpstream;
    const body = canonicalJson(data);
    return { version: 8, body, signature: signConfig(body, priv) };
  };
  for (const host of [
    "8.8.8.8",
    "10.71.0.5",
    "2001:4860:4860::8888",
    "fd12:3456::5",
    "10.42.1.2",
    "10.43.4.5",
  ]) {
    assert.ok("refused" in acceptConfig(candidate(host), null, pub, undefined));
    assert.ok("config" in acceptConfig(candidate(host, true), null, pub, undefined));
    const unsigned = candidate(host);
    unsigned.body = candidate(host, true).body;
    assert.deepEqual(acceptConfig(unsigned, null, pub, undefined), { refused: "bad_signature" });
  }
  for (const mode of [false, true]) {
    for (const host of [
      "127.0.0.1",
      "169.254.169.254",
      "224.0.0.1",
      "10.43.0.1",
      "10.70.50.1",
      "10.70.50.100",
      "::1",
      "ff02::1",
      "::ffff:7f00:1",
      "fd00:ec2::254",
      "fd20:ce::254",
    ])
      assert.ok("refused" in acceptConfig(candidate(host, mode), null, pub, undefined), host);
    assert.ok("refused" in acceptConfig(candidate("10.70.50.2", mode), null, pub, "10.70.50.2/32"));
  }
  const interfaces = {
    eth0: [
      {
        address: "10.42.1.2",
        family: "IPv4" as const,
        netmask: "255.255.0.0",
        mac: "00:00:00:00:00:00",
        internal: false,
        cidr: "10.42.1.2/16",
      },
      {
        address: "fd12:3456::5",
        family: "IPv6" as const,
        netmask: "ffff:ffff:ffff:ffff::",
        mac: "00:00:00:00:00:00",
        internal: false,
        cidr: "fd12:3456::5/64",
        scopeid: 0,
      },
    ],
  };
  const blocked = runtimeBlockedCidrs("203.0.113.9/32", interfaces);
  assert.equal(blocked, "203.0.113.9/32,10.42.1.2/32,fd12:3456::5/128");
  for (const mode of [false, true]) {
    for (const host of ["10.42.1.2", "fd12:3456::5", "203.0.113.9"]) {
      const decision = acceptConfig(candidate(host, mode), null, pub, blocked);
      assert.ok("refused" in decision && decision.refused.includes("blocked_target"), host);
    }
  }
  for (const host of ["10.42.1.3", "fd12:3456::6", "10.43.4.5"])
    assert.ok("config" in acceptConfig(candidate(host, true), null, pub, blocked), host);
});

test("a brief Portal outage (rolling restart) never reaches the heartbeat", () => {
  const outage = outageTracker(90_000);
  outage.fail(0);
  outage.fail(30_000);
  assert.equal(outage.lasting(60_000), false);
  assert.equal(outage.lasting(90_000), true);
  outage.ok();
  assert.equal(outage.lasting(200_000), false);
  assert.equal(isOutage("portal: access state unavailable"), true);
  assert.equal(isOutage("portal: access state HTTP 502"), true);
  assert.equal(isOutage("portal: HTTP 503"), true);
  assert.equal(isOutage("portal: access state refused"), false);
  assert.equal(isOutage("portal: signature_invalid"), false);
});
