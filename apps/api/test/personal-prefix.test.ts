import assert from "node:assert/strict";
import test from "node:test";
import {
  memberWildcardNames,
  defaultPrefix,
  dnsMarker,
  prefixFormatProblem,
  prefixFromUsername,
  prefixWildcards,
  withCollisionSuffix,
} from "../src/features/app-routes/personal-prefix.ts";
import {
  cloudflareDnsProvider,
  DnsProviderError,
  type DnsRecord,
} from "../src/features/app-routes/dns-provider.ts";
import {
  dnsBackoffMs,
  planEnsure,
  prefixHealthy,
  prefixTargets,
  type PrefixTarget,
} from "../src/features/app-routes/personal-prefix-dns.ts";
import { renderTraefik, routingProjection } from "../src/features/app-routes/gateway-routing.ts";
import {
  configIssues,
  parseGatewayConfig,
  type GatewayConfig,
} from "../src/features/app-routes/gateway-config.ts";
import { readConfig } from "../src/lib/config.ts";

test("usernames become prefixes: lowercase, separators to dashes, the rest dropped", () => {
  assert.equal(prefixFromUsername("Alice.Smith_2"), "alice-smith-2");
  assert.equal(prefixFromUsername("--a--"), "a");
  assert.equal(prefixFromUsername("中文"), "member");
  assert.equal(prefixFromUsername(""), "member");
  assert.equal(prefixFromUsername("x".repeat(70)).length, 63);
  // Truncation can leave a dash at the end: it goes too.
  const cut = prefixFromUsername(`${"a".repeat(62)}-b`);
  assert.equal(cut, "a".repeat(62));
});

test("collisions get -2, -3, … within 63 characters", () => {
  assert.equal(withCollisionSuffix("lab", 2), "lab-2");
  const long = withCollisionSuffix("b".repeat(63), 12);
  assert.equal(long.length, 63);
  assert.ok(long.endsWith("-12"));
});

test("defaultPrefix takes the first free candidate", async () => {
  const taken = new Set(["bob", "bob-2"]);
  const chosen = await defaultPrefix("Bob", async (candidate) => !taken.has(candidate));
  assert.equal(chosen, "bob-3");
  assert.equal(await defaultPrefix("Carol", async () => true), "carol");
});

test("a prefix must be a DNS label and not a reserved name", () => {
  assert.equal(prefixFormatProblem("kim-lab"), null);
  assert.equal(prefixFormatProblem("a"), null);
  for (const reserved of ["www", "infra", "int", "apps", "admin", "sso"])
    assert.equal(prefixFormatProblem(reserved), "prefix_reserved", reserved);
  for (const invalid of ["-a", "a-", "A", "a_b", "a.b", "x".repeat(64), ""])
    assert.equal(prefixFormatProblem(invalid), "prefix_invalid", invalid);
});

test("wildcards and names: one per distinct suffix, sorted", () => {
  assert.deepEqual(prefixWildcards("kim", ["apps.h.net", "apps.h.net"]), ["*.kim.apps.h.net"]);
  assert.deepEqual(prefixTargets("kim", ["int.h.net", "apps.h.net"]), [
    { suffix: "int.h.net", name: "*.kim.int.h.net" },
    { suffix: "apps.h.net", name: "*.kim.apps.h.net" },
  ]);
  assert.deepEqual(
    memberWildcardNames(["kim", "ab"], { wan: "apps.h.net", internal: "int.h.net" }),
    ["ab.apps.h.net", "ab.int.h.net", "kim.apps.h.net", "kim.int.h.net"],
  );
  assert.equal(dnsMarker("kim"), "hsulab-portal:prefix:kim");
});

const PARENT = { type: "CNAME", content: "gw.example.net" };
const record = (id: string, name: string, overrides: Partial<DnsRecord> = {}): DnsRecord => ({
  id,
  type: "CNAME",
  name,
  content: "gw.example.net",
  comment: dnsMarker("kim"),
  ...overrides,
});
const want = { ...PARENT, name: "*.kim.apps.h.net", comment: dnsMarker("kim") };

test("planEnsure creates, leaves alone, corrects and refuses foreign records", () => {
  assert.deepEqual(planEnsure([], want), { kind: "create" });
  assert.deepEqual(planEnsure([record("1", want.name)], want), { kind: "noop", extra: [] });
  assert.deepEqual(planEnsure([record("1", want.name, { content: "old.example.net" })], want), {
    kind: "update",
    id: "1",
    extra: [],
  });
  // Extra copies carrying our marker are removed; the first one is corrected.
  assert.deepEqual(planEnsure([record("1", want.name), record("2", want.name)], want), {
    kind: "noop",
    extra: ["2"],
  });
  // A record without our marker is somebody else's: never touched.
  assert.deepEqual(planEnsure([record("9", want.name, { comment: null })], want), {
    kind: "foreign",
  });
});

test("prefixHealthy needs both names, marked, copying the parent", () => {
  const targets: PrefixTarget[] = prefixTargets("kim", ["apps.h.net", "int.h.net"]);
  const parents = new Map([
    [
      "apps.h.net",
      { ...record("p1", "*.apps.h.net", { comment: null }), type: "A", content: "192.0.2.1" },
    ],
    [
      "int.h.net",
      { ...record("p2", "*.int.h.net", { comment: null }), type: "A", content: "10.0.0.1" },
    ],
  ]);
  const good = [
    record("a", "*.kim.apps.h.net", { type: "A", content: "192.0.2.1" }),
    record("b", "*.kim.int.h.net", { type: "A", content: "10.0.0.1" }),
  ];
  assert.equal(prefixHealthy(good, targets, parents, dnsMarker("kim")), true);
  assert.equal(prefixHealthy(good.slice(1), targets, parents, dnsMarker("kim")), false);
  const stale = [good[0]!, { ...good[1]!, content: "10.9.9.9" }];
  assert.equal(prefixHealthy(stale, targets, parents, dnsMarker("kim")), false);
  assert.equal(prefixHealthy(good, targets, new Map(), dnsMarker("kim")), false);
});

test("DNS retries back off and stop growing at an hour", () => {
  assert.equal(dnsBackoffMs(1), 30_000);
  assert.equal(dnsBackoffMs(2), 120_000);
  assert.equal(dnsBackoffMs(99), 3_600_000);
});

test("the Cloudflare client maps failures to codes and never shows the token", async () => {
  const token = "cf-token-that-must-not-leak-0123456789";
  const fetched: string[] = [];
  const provider = cloudflareDnsProvider(token, async (url) => {
    fetched.push(url);
    return new Response(JSON.stringify({ success: false, errors: [{ message: token }] }), {
      status: 403,
    });
  });
  await assert.rejects(provider.findZoneId("hsulab.net"), (error: unknown) => {
    assert.ok(error instanceof DnsProviderError);
    assert.equal(error.code, "provider_unauthorized");
    assert.ok(!String(error.message).includes(token));
    return true;
  });
  assert.ok(fetched[0]!.startsWith("https://api.cloudflare.com/client/v4/zones?name=hsulab.net"));
});

test("record listings follow pages and carry the names as lowercase", async () => {
  const pages = [
    {
      success: true,
      result: [{ id: "1", type: "A", name: "*.KIM.apps.h.net", content: "1.2.3.4" }],
      result_info: { total_pages: 2 },
    },
    {
      success: true,
      result: [{ id: "2", type: "A", name: "x.h.net", content: "1.2.3.5", comment: "c" }],
      result_info: { total_pages: 2 },
    },
  ];
  let calls = 0;
  const provider = cloudflareDnsProvider("t".repeat(24), async () => {
    const body = pages[calls]!;
    calls += 1;
    return new Response(JSON.stringify(body), { status: 200 });
  });
  const records = await provider.listRecords("zone");
  assert.equal(calls, 2);
  assert.deepEqual(
    records.map((item) => [item.id, item.name, item.comment]),
    [
      ["1", "*.kim.apps.h.net", null],
      ["2", "x.h.net", "c"],
    ],
  );
});

const suffixes = { suffix: "apps.h.net", internalSuffix: "int.h.net" };
const base: GatewayConfig = {
  format: 2,
  version: 1,
  issuedAt: "2026-12-09T00:00:00.000Z",
  suffix: suffixes.suffix,
  internalSuffix: suffixes.internalSuffix,
  networks: [],
  allowAnyUpstream: false,
  routes: [
    {
      id: "00000000-0000-4000-8000-00000000000a",
      host: "wiki.kim.apps.h.net",
      enabled: true,
      ingress: "WAN",
      upstream: { kind: "address", scheme: "http", host: "10.71.0.5", port: 80, insecure: false },
      access: { mode: "SIGN_IN", members: true, externals: false },
      rules: [],
      sourceAllowlist: [],
      tokenHeader: null,
    },
    {
      id: "00000000-0000-4000-8000-00000000000b",
      host: "wiki.kim.int.h.net",
      enabled: true,
      ingress: "INTERNAL",
      upstream: { kind: "address", scheme: "http", host: "10.71.0.5", port: 80, insecure: false },
      access: { mode: "SIGN_IN", members: true, externals: false },
      rules: [],
      sourceAllowlist: [],
      tokenHeader: null,
    },
  ],
} as unknown as GatewayConfig;

const options = {
  authUrl: "http://gateway-auth:8080",
  certResolver: "dns",
  httpCertResolver: "http",
};

const tlsOf = (
  config: GatewayConfig,
  id: string,
  mods: { httpCertResolver?: string | undefined } = {},
) => {
  const traefik = renderTraefik(routingProjection(config), { ...options, ...mods }) as {
    http: { routers: Record<string, { tls: unknown }> };
  };
  return traefik.http.routers[`app-${id}`]!.tls;
};

test("member names share the prefix wildcard once DNS has it, else fall back per host", () => {
  const ids = base.routes.map((route) => route.id);
  const ready = parseGatewayConfig({
    ...base,
    memberWildcards: ["kim.apps.h.net", "kim.int.h.net"],
  });
  assert.deepEqual(tlsOf(ready, ids[0]!), {
    certResolver: "dns",
    domains: [{ main: "*.kim.apps.h.net" }],
  });
  assert.deepEqual(tlsOf(ready, ids[1]!), {
    certResolver: "dns",
    domains: [{ main: "*.kim.int.h.net" }],
  });

  // Not ready: WAN proves each host over HTTP-01, INTERNAL over DNS-01.
  assert.deepEqual(tlsOf(base, ids[0]!), {
    certResolver: "http",
    domains: [{ main: "wiki.kim.apps.h.net" }],
  });
  assert.deepEqual(tlsOf(base, ids[1]!), {
    certResolver: "dns",
    domains: [{ main: "wiki.kim.int.h.net" }],
  });
  // Without an HTTP-01 resolver WAN falls back to the DNS one, per host.
  assert.deepEqual(tlsOf(base, ids[0]!, { httpCertResolver: undefined }), {
    certResolver: "dns",
    domains: [{ main: "wiki.kim.apps.h.net" }],
  });
});

test("member prefix names must be one label under a route suffix", () => {
  const bad = { ...base, memberWildcards: ["a.b.kim.apps.h.net", "kim.example.org"] };
  const issues = configIssues(bad as never);
  assert.ok(issues.global.some((message) => message.startsWith("memberWildcards")));
  const good = configIssues({ ...base, memberWildcards: ["kim.apps.h.net"] } as never);
  assert.deepEqual(good.global, []);
});

test("config reads the Cloudflare DNS settings and refuses a zone that misses the suffixes", () => {
  const env = {
    DATABASE_URL: "postgresql://localhost:5432/unused_test",
    PUBLIC_ORIGIN: "http://localhost:5173",
    OTP_SECRET: "test-only".padEnd(32, "x"),
    APP_ROUTE_SUFFIX: "apps.hsulab.test",
  };
  const parsed = readConfig({ ...env, CLOUDFLARE_DNS_TOKEN: "t".repeat(24) } as never);
  assert.equal(parsed.CLOUDFLARE_DNS_TOKEN, "t".repeat(24));
  assert.throws(
    () =>
      readConfig({
        ...env,
        CLOUDFLARE_DNS_TOKEN: "t".repeat(24),
        CLOUDFLARE_DNS_ZONE: "example.org",
      } as never),
    /CLOUDFLARE_DNS_ZONE/,
  );
  assert.throws(
    () =>
      readConfig({
        ...env,
        CLOUDFLARE_DNS_TOKEN: "t".repeat(24),
        APP_ROUTE_SUFFIX: undefined,
      } as never),
    /APP_ROUTE_SUFFIX/,
  );
});
