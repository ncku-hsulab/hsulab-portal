import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { loadAppRoutes, type AppRoutesOverview } from "../src/features/app-routes/client";
import { TargetFields, type Draft } from "../src/features/app-routes/components/route-fields";
import { OverviewView } from "../src/features/app-routes/components/overview-view";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const data: AppRoutesOverview = {
  configured: false,
  allowAnyUpstream: true,
  upstreamPolicyChanged: true,
  suffix: "apps.hsulab.test",
  roles: [],
  networks: [],
  routes: [],
  published: null,
  changes: [],
  gateways: [],
};
const draft: Draft = {
  name: "Example",
  hostnameLabel: "example",
  upstream: { scheme: "http", host: "8.8.8.8", port: 80, insecure: false },
  enabled: false,
  access: "PUBLIC",
  accessRoles: [],
  directoryRoles: [],
  listed: false,
  allowlistText: "",
};

test("enabled policy removes network-registration errors and creation prerequisite", () => {
  const target = (allowAnyUpstream: boolean) =>
    renderToStaticMarkup(
      <TargetFields
        draft={draft}
        set={() => {}}
        suffix={data.suffix!}
        roles={[]}
        networks={[]}
        allowAnyUpstream={allowAnyUpstream}
      />,
    );
  expect(target(true)).toContain('aria-invalid="false"');
  expect(target(true)).not.toContain("不在可轉送的內部網段");
  expect(target(false)).toContain("不在可轉送的內部網段");
  const overview = (allowAnyUpstream: boolean) =>
    renderToStaticMarkup(
      <OverviewView
        data={{ ...data, allowAnyUpstream }}
        go={() => {}}
        reload={() => {}}
        openNetworks={() => {}}
        openPublish={() => {}}
      />,
    );
  expect(overview(true)).toContain("新增第一條路由");
  expect(overview(true)).not.toContain("先設定可轉送的內部網段");
  expect(overview(false)).toContain("先設定可轉送的內部網段");
  expect(overview(true)).toContain("1 項變更還沒生效");
});

test("overview response exposes policy state but remains unconfigured without activation keys", async () => {
  globalThis.fetch = async () => Response.json(data);
  const result = await loadAppRoutes(new AbortController().signal);
  expect(result.allowAnyUpstream).toBe(true);
  expect(result.upstreamPolicyChanged).toBe(true);
  expect(result.configured).toBe(false);
});
