import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { loadAppRoutes, type AppRoutesOverview } from "../src/features/app-routes/client";
import {
  IngressFields,
  TargetFields,
  type Draft,
} from "../src/features/app-routes/components/route-fields";
import { RoutesList } from "../src/features/catalog/routes-list";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const data: AppRoutesOverview = {
  configured: false,
  wanConfigured: false,
  wanAddress: null,
  allowAnyUpstream: true,
  upstreamPolicyChanged: true,
  othersPending: false,
  suffix: "apps.hsulab.test",
  internalSuffix: null,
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
  ingress: "INTERNAL",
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
  expect(target(true)).not.toContain("不在可轉送網段");
  expect(target(false)).toContain("不在可轉送網段");
  const overview = (allowAnyUpstream: boolean) =>
    renderToStaticMarkup(
      <RoutesList
        isAdmin
        data={{ ...data, allowAnyUpstream }}
        hrefOf={(id) => `/admin/routes/a/${id}`}
        open={() => {}}
        create={() => {}}
        reload={() => {}}
        openNetworks={() => {}}
        openPublish={() => {}}
      />,
    );
  expect(overview(true)).toContain("新增第一條路由");
  expect(overview(true)).not.toContain("先設定可轉送網段");
  expect(overview(false)).toContain("先設定可轉送網段");
  expect(overview(true)).toContain("1 項變更還沒生效");
  // Members: no network settings, and others' pending changes are explained, not offered.
  const memberView = renderToStaticMarkup(
    <RoutesList
      isAdmin={false}
      data={{ ...data, allowAnyUpstream: false, upstreamPolicyChanged: false, othersPending: true }}
      hrefOf={(id) => `/admin/routes/a/${id}`}
      open={() => {}}
      create={() => {}}
      reload={() => {}}
      openNetworks={() => {}}
      openPublish={() => {}}
    />,
  );
  expect(memberView).not.toContain('aria-label="可轉送網段"');
  expect(memberView).not.toContain("設定網段");
  expect(memberView).toContain("管理員設定可轉送網段後即可新增");
  expect(memberView).toContain("其他人的變更待管理員套用");
});

test("overview response exposes policy state but remains unconfigured without activation keys", async () => {
  globalThis.fetch = async () => Response.json(data);
  const result = await loadAppRoutes(new AbortController().signal);
  expect(result.allowAnyUpstream).toBe(true);
  expect(result.upstreamPolicyChanged).toBe(true);
  expect(result.configured).toBe(false);
});

test("restricted-mode UI accepts registered public IPv4/IPv6 and labels the network list without an internal-only claim", () => {
  for (const [cidr, host] of [
    ["140.116.0.0/16", "140.116.1.2"],
    ["2001:4860::/32", "2001:4860::8888"],
  ]) {
    const networks = [{ id: "test-network", cidr: cidr!, label: "Public network", routes: 0 }];
    const target = renderToStaticMarkup(
      <TargetFields
        draft={{ ...draft, upstream: { ...draft.upstream, host: host! } }}
        set={() => {}}
        suffix={data.suffix!}
        roles={[]}
        networks={networks}
        allowAnyUpstream={false}
      />,
    );
    expect(target).toContain('aria-invalid="false"');
    expect(target).not.toContain("不在可轉送網段");
    const overview = renderToStaticMarkup(
      <RoutesList
        isAdmin
        data={{ ...data, allowAnyUpstream: false, networks }}
        hrefOf={(id) => `/admin/routes/a/${id}`}
        open={() => {}}
        create={() => {}}
        reload={() => {}}
        openNetworks={() => {}}
        openPublish={() => {}}
      />,
    );
    expect(overview).toContain('aria-label="可轉送網段"');
    expect(overview).not.toContain("內部網段");
    expect(overview).toContain("新增第一條路由");
  }
});

test("ingress choices use existing controls and distinguish a WAN draft from a working endpoint", () => {
  const markup = renderToStaticMarkup(
    <IngressFields
      draft={{ ...draft, ingress: "WAN" }}
      set={() => {}}
      wanConfigured={false}
      wanAddress="140.116.167.101"
    />,
  );
  expect(markup).toContain('value="INTERNAL"');
  expect(markup).toContain('value="WAN"');
  expect(markup).not.toContain('value="CLOUDFLARE_TUNNEL"');
  expect(markup).toContain("WAN 入口尚未配置");
  expect(markup).toContain("預計使用 140.116.167.101");
  const configured = renderToStaticMarkup(
    <IngressFields
      draft={{ ...draft, ingress: "WAN" }}
      set={() => {}}
      wanConfigured
      wanAddress="140.116.167.101"
    />,
  );
  expect(configured).toContain("不會自動修改 DNS 或防火牆");
});
