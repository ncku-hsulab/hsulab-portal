import assert from "node:assert/strict";
import test from "node:test";
import {
  collectCloudflare,
  collectGithub,
  InventoryError,
} from "../src/features/inventory/providers.ts";

const signal = new AbortController().signal;
test("GitHub roster reads all pages and stable member/team IDs without writes", async () => {
  const calls: string[] = [];
  const send = (async (input, init) => {
    const url = new URL(String(input));
    calls.push(`${init?.method} ${url.pathname}?${url.searchParams}`);
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(init?.method, "GET");
    if (url.pathname.endsWith("/teams")) return Response.json([{ slug: "research" }]);
    if (url.pathname.includes("/teams/")) return Response.json([{ id: 101, login: "renamed" }]);
    return Response.json(
      url.searchParams.get("page") === "1"
        ? Array.from({ length: 100 }, (_, index) => ({
            id: index + 1,
            login: `member-${index + 1}`,
          }))
        : [{ id: 101, login: "renamed" }],
    );
  }) as typeof fetch;
  const snapshot = await collectGithub("ncku-hsulab", "fixture-only", signal, send);
  assert.equal(snapshot.members.length, 101);
  assert.deepEqual(
    snapshot.members.find((member) => member.id === "101"),
    { id: "101", login: "renamed", profileUrl: "https://github.com/renamed", teams: ["research"] },
  );
  assert.equal(calls.length, 4);
});

test("Cloudflare filters zones to the configured account, paginates and projects only metadata", async () => {
  const account = "a".repeat(32);
  const calls: string[] = [];
  const send = (async (input, init) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    assert.equal(init?.method, "GET");
    const zone = url.pathname.endsWith("/zones");
    const worker = url.pathname.endsWith("/scripts");
    if (zone) assert.equal(url.searchParams.get("account.id"), account);
    return Response.json({
      success: true,
      result: [
        {
          id: worker ? "hsulab-mail" : `id-${url.searchParams.get("page")}`,
          name: "fixture",
          status: worker ? undefined : "active",
          ...(zone ? { account: { id: account } } : {}),
          secret: "must-not-be-stored",
        },
      ],
      ...(!worker ? { result_info: zone ? { total_pages: 2 } : { total_count: 1 } } : {}),
    });
  }) as typeof fetch;
  const snapshot = await collectCloudflare(account, "fixture-only", signal, send);
  assert.equal(snapshot.resources.length, 4);
  assert.equal(calls.filter((path) => path.endsWith("/scripts")).length, 1);
  assert.equal(JSON.stringify(snapshot).includes("secret"), false);
  assert.equal(snapshot.resources.find((resource) => resource.kind === "worker")?.status, "listed");
});

test("provider rate limits and invalid responses cannot publish a partial snapshot", async () => {
  await assert.rejects(
    collectGithub(
      "ncku-hsulab",
      "fixture-only",
      signal,
      (async () =>
        new Response("do-not-log", {
          status: 429,
          headers: { "retry-after": "600" },
        })) as typeof fetch,
    ),
    (error: unknown) =>
      error instanceof InventoryError && error.code === "rate_limited" && error.retryAfter === 600,
  );
  await assert.rejects(
    collectCloudflare("a".repeat(32), "fixture-only", signal, (async () =>
      Response.json({
        success: true,
        result: [{ id: "wrong-account", name: "fixture", account: { id: "b".repeat(32) } }],
        result_info: { total_pages: 1 },
      })) as typeof fetch),
    (error: unknown) => error instanceof InventoryError && error.code === "account_mismatch",
  );
});
