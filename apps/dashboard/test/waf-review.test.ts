import { expect, test } from "bun:test";
import { bursts, requests, explainRule } from "../src/features/operations/status/waf-review";
import { parseView, viewPath, wafPage } from "../src/features/operations/status/view-path";

test("the Grafana filters survive a trip to a request and back", () => {
  const filter = "site=hsulab.net&rule=crowdsecurity%2Fvpatch-git-config";
  const query = filter + "&event=710204ab-a431-41e5-9627-be0a00001234";
  expect(viewPath(parseView("/status/waf", "?" + query))).toBe("/status/waf?" + query);
  expect(wafPage(query).parent).toBe(filter);
  expect(wafPage(query).depth).toBeGreaterThan(wafPage(filter).depth);
  expect(wafPage(filter).depth).toBeGreaterThan(wafPage("group=site").depth);
  expect(wafPage("group=site").parent).toBe("");
  expect(wafPage("ref=abc").parent).toBe("panel=find");
});
test("one row per request, blocking decision first, distinct requests sharing a timestamp stay separate", () => {
  const hit = {
    id: "a",
    cursor: 11,
    time: 123,
    site: "example.org",
    country: "unknown",
    ip: "192.0.2.1",
    blocked: false,
    headers: {},
    method: "GET",
    path: "/…",
    protocol: "HTTP/1.1",
    rules: [{ name: "930130", zones: ["REQUEST_FILENAME"] }],
  };
  const blocked = {
    ...hit,
    blocked: true,
    cursor: 10,
    rules: [{ name: "crowdsecurity/vpatch-git-config", zones: ["REQUEST_FILENAME"] }],
  };
  for (const pair of [
    [hit, blocked],
    [blocked, hit],
  ]) {
    const result = requests([...pair, { ...hit, id: "b", cursor: 9 }]);
    expect(result.map((r) => r.id)).toEqual(["a", "b"]);
    expect(result[0]?.blocked).toBe(true);
    expect(result[0]?.rules.map((r) => r.name)).toEqual([
      "crowdsecurity/vpatch-git-config",
      "930130",
    ]);
  }
  const next = { ...hit, id: "c", time: 121 };
  const rows = bursts([hit, blocked, { ...hit, id: "b" }, next], new Set());
  expect(rows[1]?.blocked).toBe(true);
  expect(bursts([hit, next], new Set())[0]?.repeats).toHaveLength(2);
  expect(bursts([hit, next], new Set(), "c").map((r) => r.id)).toEqual(["group-a", "a", "c"]);
  for (const change of [
    { ip: "192.0.2.3" },
    { blocked: true },
    { time: 723 },
    { method: "POST" },
    { path: "/private" },
  ])
    expect(bursts([hit, { ...next, ...change }], new Set())).toHaveLength(2);
  expect(explainRule("920420", "example.org")[0]).toContain("Content-Type");
  expect(hit.rules).toHaveLength(1);
  expect(explainRule("942100", "grafana.infra.hsulab.net")[1]).toContain("Grafana");
});

test("use the last raw hit as cursor even if multiple hits share one request", async () => {
  const { olderCursor } = await import("../src/features/operations/status/waf-review");
  const hits = Array.from({ length: 50 }, (_, i) => ({ cursor: 201 - i }));
  expect(olderCursor(hits)).toBe("152");
  expect(olderCursor(hits.slice(0, 49))).toBeNull();
  expect(olderCursor([])).toBeNull();
});

test("policy pages return to protection settings before the WAF overview", () => {
  for (const child of ["panel=groups", "panel=exceptions"]) {
    expect(wafPage(child).parent).toBe("panel=policy");
    expect(wafPage(child).depth).toBeGreaterThan(wafPage("panel=policy").depth);
  }
  expect(wafPage("panel=policy").parent).toBe("");
});

test("preview counts requests once, observes exact exceptions and warns about lost blocks", async () => {
  const { impact } = await import("../src/features/operations/status/waf-review");
  const h = {
    id: "i",
    cursor: 1,
    time: 10,
    site: "test.net",
    country: "unknown",
    ip: "192.0.2.1",
    path: "/query",
    method: "POST",
    protocol: "HTTP/2",
    headers: {},
    blocked: false,
    rules: [{ name: "942100", zones: [] }],
  };
  const x = {
    site: h.site,
    path: h.path,
    method: h.method,
    rule: "942100",
    action: "observe" as const,
    until: 30,
  };
  expect(
    impact([{ ...h, site: "grafana.infra.hsulab.net", path: "/api/ds/query" }], ["sql"], [], 20)
      .review,
  ).toBe(1);
  expect(impact([h], ["sql"], [x], 20).count).toBe(0);
  expect(impact([h], ["sql"], [x], 31).count).toBe(1);
  expect(impact([{ ...h, path: "/elsewhere" }], ["sql"], [x], 20).count).toBe(1);
  expect(
    impact([{ ...h, rules: [...h.rules, { name: "932100", zones: [] }] }], ["sql", "code"], [x], 20)
      .count,
  ).toBe(1);
  expect(impact([{ ...h, blocked: true }], ["patch"], [], 20).released).toBe(1);
});
