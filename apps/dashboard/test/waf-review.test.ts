import { expect, test } from "bun:test";
import { requests, explainRule } from "../src/features/operations/status/waf-review";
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
