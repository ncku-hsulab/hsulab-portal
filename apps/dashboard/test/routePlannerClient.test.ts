import { afterEach, expect, test } from "bun:test";
import {
  createRouteDraft,
  getPlannerOptions,
  getRouteDrafts,
  previewRouteDraft,
  updateRouteDraft,
  type RouteDraftInput,
} from "../src/api/routePlanner";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const input: RouteDraftInput = {
  name: "Notebook",
  hostnameLabel: "notebook",
  suffix: "apps.hsulab.net",
  upstreamKey: "notebook",
};
const saved = {
  ...input,
  upstreamOrigin: "http://10.2.3.4:8080",
  id: "a8ec4533-3a12-480f-8184-e50fe637c1e2",
  revision: 1,
  hostname: "notebook.apps.hsulab.net",
  state: "DRAFT_NOT_PUBLISHED",
  createdAt: "2026-09-26T10:00:00.000Z",
  updatedAt: "2026-09-26T10:00:00.000Z",
};

test("planner reads exact versioned options and draft routes", async () => {
  const seen: string[] = [];
  globalThis.fetch = async (path) => {
    seen.push(String(path));
    return Response.json(
      String(path).endsWith("/options")
        ? {
            configured: true,
            suffixes: ["apps.hsulab.net"],
            upstreams: [{ key: "notebook", origin: "http://10.2.3.4:8080" }],
          }
        : [saved],
    );
  };
  expect((await getPlannerOptions()).configured).toBe(true);
  expect((await getRouteDrafts())[0]?.state).toBe("DRAFT_NOT_PUBLISHED");
  expect(seen).toEqual(["/api/v1/admin/route-drafts/options", "/api/v1/admin/route-drafts"]);
});

test("preview, create and update send generated contract bodies with explicit methods", async () => {
  const seen: { path: string; method: string | undefined; body: unknown }[] = [];
  globalThis.fetch = async (path, options) => {
    seen.push({
      path: String(path),
      method: options?.method,
      body: JSON.parse(String(options?.body)),
    });
    if (String(path).endsWith("/preview"))
      return Response.json({
        baseline: "EMPTY_DRAFT",
        baselineRevision: null,
        changes: [{ field: "hostname", from: null, to: saved.hostname }],
        targetHostname: saved.hostname,
        targetUpstreamOrigin: "http://10.2.3.4:8080",
        publishedState: "NOT_QUERIED",
        wouldPublish: false,
        notChecked: ["DNS", "TLS", "TRAEFIK", "UPSTREAM_REACHABILITY"],
      });
    return Response.json(saved, { status: options?.method === "POST" ? 201 : 200 });
  };
  expect((await previewRouteDraft(input)).wouldPublish).toBe(false);
  await createRouteDraft(input);
  await updateRouteDraft(saved.id, { ...input, expectedRevision: 1 });
  expect(seen).toEqual([
    { path: "/api/v1/admin/route-drafts/preview", method: "POST", body: input },
    { path: "/api/v1/admin/route-drafts", method: "POST", body: input },
    {
      path: `/api/v1/admin/route-drafts/${saved.id}`,
      method: "PATCH",
      body: { ...input, expectedRevision: 1 },
    },
  ]);
});

test("server rejects conflicts and missing permissions without any automatic retry", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({ error: "draft_revision_conflict" }, { status: 409 });
  };
  await expect(updateRouteDraft(saved.id, { ...input, expectedRevision: 1 })).rejects.toMatchObject(
    { status: 409, code: "draft_revision_conflict" },
  );
  expect(calls).toBe(1);
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({ error: "forbidden" }, { status: 403 });
  };
  await expect(createRouteDraft(input)).rejects.toMatchObject({
    status: 403,
    code: "forbidden",
  });
  expect(calls).toBe(2);
});
