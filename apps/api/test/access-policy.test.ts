import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  compileRules,
  matchPath,
  PolicyTable,
  requirementFor,
} from "../src/features/app-routes/access-policy.ts";
import type { GatewayConfig, GatewayRule } from "../src/features/app-routes/gateway-config.ts";

const rule = (
  prefix: string,
  requirement: GatewayRule["requirement"],
  methods: GatewayRule["methods"] = [],
  audience: GatewayRule["audience"] = "ANY",
): GatewayRule => ({ id: randomUUID(), prefix, methods, requirement, audience });

test("the rule matcher: longest prefix, then method-specific, then configured order", () => {
  const rules = [
    rule("/api", "SIGN_IN_OR_TOKEN"),
    rule("/api/public", "PUBLIC"),
    rule("/api", "TOKEN", ["POST", "DELETE"]),
    rule("/api/public/admin", "SIGN_IN", [], "MEMBERS"),
    rule("/hooks", "TOKEN", ["POST"]),
    rule("/hooks", "PUBLIC", ["POST", "GET"]),
  ];
  const matcher = compileRules({
    access: { mode: "SIGN_IN", members: true, externals: false },
    rules,
  });
  const table: [path: string, method: string, requirement: string, ruleIndex: number | null][] = [
    ["/", "GET", "SIGN_IN", null],
    ["/apix", "GET", "SIGN_IN", null],
    ["/ap", "GET", "SIGN_IN", null],
    ["/api", "GET", "SIGN_IN_OR_TOKEN", 0],
    ["/api/", "GET", "SIGN_IN_OR_TOKEN", 0],
    ["/api/items", "GET", "SIGN_IN_OR_TOKEN", 0],
    ["/api/items", "POST", "TOKEN", 2],
    ["/api/items", "DELETE", "TOKEN", 2],
    ["/api/items", "PUT", "SIGN_IN_OR_TOKEN", 0],
    ["/api/public", "POST", "PUBLIC", 1],
    ["/api/public/x", "GET", "PUBLIC", 1],
    ["/api/publicity", "GET", "SIGN_IN_OR_TOKEN", 0],
    ["/api/public/admin", "GET", "SIGN_IN", 3],
    ["/api/public/admin/users", "POST", "SIGN_IN", 3],
    ["/API", "GET", "SIGN_IN", null],
    // Two method rules on one prefix: the first configured wins where both apply.
    ["/hooks", "POST", "TOKEN", 4],
    ["/hooks", "GET", "PUBLIC", 5],
    ["/hooks", "HEAD", "SIGN_IN", null],
  ];
  for (const [path, method, requirement, ruleIndex] of table) {
    const result = requirementFor(matcher, path, method);
    assert.equal(result.requirement, requirement, `${method} ${path}`);
    assert.equal(
      result.ruleId,
      ruleIndex === null ? null : rules[ruleIndex]!.id,
      `${method} ${path}`,
    );
  }
  assert.equal(requirementFor(matcher, "/api/public/admin", "GET").audience, "MEMBERS");
  assert.equal(requirementFor(matcher, "/", "GET").audience, "ANY");
  const open = compileRules({
    access: { mode: "PUBLIC", members: true, externals: false },
    rules: [],
  });
  assert.equal(requirementFor(open, "/anything", "POST").requirement, "PUBLIC");
});

test("paths are decoded for matching, and ambiguous ones are refused", () => {
  assert.equal(matchPath("/api/items?x=1"), "/api/items");
  assert.equal(matchPath("/%61pi"), "/api", "an escaped letter cannot dodge a rule");
  assert.equal(matchPath("/caf%C3%A9"), "/café");
  for (const uri of [
    "",
    "api",
    "/api%2fsecret",
    "/api%2Fsecret",
    "/api%5csecret",
    "/api%2e%2e/x",
    "/api%252fsecret",
    "/api//secret",
    "/api\\secret",
    "/api/../admin",
    "/./api",
    "/api/.",
    "/%E0%A4%A",
  ])
    assert.equal(matchPath(uri), null, uri);
});

test("the policy table serves enabled, unquarantined routes by host for the sign-in callback", () => {
  const route = (label: string, enabled = true): GatewayConfig["routes"][number] => ({
    id: randomUUID(),
    host: `${label}.apps.hsulab.test`,
    ingress: "INTERNAL",
    enabled,
    upstream: { kind: "address", scheme: "http", host: "10.70.0.5", port: 80, insecure: false },
    sourceAllowlist: [],
    tokenHeader: null,
    access: { mode: "SIGN_IN", members: true, externals: false },
    rules: [],
  });
  const routes = [route("a"), route("b", false), route("c")];
  const policy = new PolicyTable(
    {
      format: 2,
      version: 4,
      issuedAt: new Date().toISOString(),
      suffix: "apps.hsulab.test",
      networks: ["10.70.0.0/16"],
      allowAnyUpstream: false,
      routes,
    },
    new Map([[routes[2]!.id, "wan_disabled"]]),
  );
  assert.equal(policy.version, 4);
  assert.equal(policy.servedOn("a.apps.hsulab.test")?.route.id, routes[0]!.id);
  assert.equal(policy.servedOn("b.apps.hsulab.test"), undefined, "switched off");
  assert.equal(policy.servedOn("c.apps.hsulab.test"), undefined, "quarantined");
  assert.equal(policy.routes.size, 3, "the check still knows every route, to answer for it");
});
