import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  loadAppRoutes,
  probeUpstream,
  type AppRoutesOverview,
} from "../src/features/app-routes/client";
import {
  HostFields,
  IngressFields,
  TargetFields,
  type Draft,
} from "../src/features/app-routes/components/route-fields";

// The list toolbar reads its state from the URL query; a server render has no window.
const hadWindow = "window" in globalThis;
beforeAll(() => {
  if (!hadWindow)
    Object.assign(globalThis, { window: { location: { search: "", pathname: "/" } } });
});
afterAll(() => {
  if (!hadWindow) Reflect.deleteProperty(globalThis, "window");
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const data: AppRoutesOverview = {
  configured: false,
  wanConfigured: false,
  wanAddress: null,
  allowAnyUpstream: true,
  suffix: "apps.hsulab.test",
  internalSuffix: null,
  customHosts: [],
  roles: [],
  networks: [],
  routes: [],
  gateways: [],
  sync: {
    cursor: "c",
    configVersion: null,
    configAt: null,
    generation: 0,
    agents: [],
    notServed: [],
  },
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

test("enabled policy removes network-registration errors", () => {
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
});

test("overview response exposes policy state but remains unconfigured without activation keys", async () => {
  globalThis.fetch = async () => Response.json(data);
  const result = await loadAppRoutes(new AbortController().signal);
  expect(result.allowAnyUpstream).toBe(true);
  expect(result.sync.generation).toBe(0);
  expect(result.configured).toBe(false);
});

test("restricted-mode UI accepts registered public IPv4/IPv6", () => {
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
  expect(markup).toContain("WAN 入口尚未啟用");
  expect(markup).toContain("路由會在啟用後生效");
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

test("a refused probe carries Portal's hint into the warning", async () => {
  const hint = "叢集內服務只允許入口連入時，測試會被拒絕；路由本身可能正常";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    init?.method === "POST"
      ? Response.json({ id: "00000000-0000-4000-8000-000000000001" }, { status: 202 })
      : Response.json({
          id: String(input),
          status: "done",
          hint,
          target: {
            scheme: "http",
            host: "portal-gateway-example.hsulab-production.svc.cluster.local",
            port: 8080,
            insecure: false,
            path: "/",
            websocket: false,
          },
          results: [
            {
              gatewayId: "gw-1",
              gatewayName: "gateway",
              tcp: "refused",
              http: null,
              tls: null,
              websocket: null,
              latencyMs: null,
            },
          ],
        })) as typeof fetch;
  const result = await probeUpstream({
    scheme: "http",
    host: "portal-gateway-example.hsulab-production.svc.cluster.local",
    port: 8080,
    insecure: false,
  } as Parameters<typeof probeUpstream>[0]);
  expect(result).toEqual({ status: "failed", reason: "連線被拒絕", hint });
});

test("only administrators get the custom-host choice; others see a custom host as it is", () => {
  const host = (customHost: string | null, customHosts: string[]) =>
    renderToStaticMarkup(
      <HostFields
        draft={{ ...draft, customHost }}
        set={() => {}}
        suffixes={{ wan: "apps.hsulab.test", internal: "apps.hsulab.test" }}
        customHosts={customHosts}
        roles={[]}
        networks={[]}
        allowAnyUpstream
      />,
    );
  const admin = host(null, ["docs.hsulab.test"]);
  expect(admin).toContain('value="docs.hsulab.test"');
  expect(admin).toContain("example.apps.hsulab.test");
  expect(admin).toContain('id="route-host"');
  // On the custom host the label is not the address, so it is not offered.
  expect(host("docs.hsulab.test", ["docs.hsulab.test"])).not.toContain('id="route-host"');
  const member = host("docs.hsulab.test", []);
  expect(member).toContain("docs.hsulab.test");
  expect(member).toContain("只有管理員可以變更");
  expect(member).not.toContain('id="route-host"');
  expect(host(null, [])).not.toContain("docs.hsulab.test");
});
