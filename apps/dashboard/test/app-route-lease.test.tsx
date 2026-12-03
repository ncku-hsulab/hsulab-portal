import { afterAll, beforeAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AppRoute, AppRoutesOverview } from "../src/features/app-routes/client";
import { leaseLabel } from "../src/features/app-routes/lib/lease";
import { RoutesList } from "../src/features/catalog/routes-list";

// The list toolbar reads its state from the URL query; a server render has no window.
const hadWindow = "window" in globalThis;
beforeAll(() => {
  if (!hadWindow)
    Object.assign(globalThis, { window: { location: { search: "", pathname: "/" } } });
});
afterAll(() => {
  if (!hadWindow) Reflect.deleteProperty(globalThis, "window");
});

const now = Date.parse("2026-11-29T10:00:00Z");

test("temporary routes show the time left until they are removed", () => {
  const lease = { kind: "TEMPORARY" as const, lastSeenAt: null, device: "lab-mac" };
  expect(leaseLabel({ ...lease, expiresAt: "2026-11-29T10:01:50Z" }, now)).toBe("臨時 · 剩 2 分鐘");
  expect(leaseLabel({ ...lease, expiresAt: "2026-11-29T09:59:00Z" }, now)).toBe("臨時 · 即將移除");
});

test("services show when their computer last reported", () => {
  const lease = { kind: "SERVICE" as const, expiresAt: null, device: null };
  expect(leaseLabel({ ...lease, lastSeenAt: "2026-11-29T09:59:40Z" }, now)).toBe(
    "服務 · 最後回報 剛剛",
  );
  expect(leaseLabel({ ...lease, lastSeenAt: "2026-11-29T09:57:00Z" }, now)).toBe(
    "服務 · 最後回報 3 分鐘前",
  );
  expect(leaseLabel({ ...lease, lastSeenAt: "2026-11-27T09:00:00Z" }, now)).toBe(
    "服務 · 最後回報 2 天前",
  );
});

test("the routes list marks leased routes quietly and names their computer", () => {
  const route = (id: string, lease: AppRoute["lease"]): AppRoute => ({
    id,
    revision: 1,
    applicationId: `app-${id}`,
    name: id,
    hostnameLabel: id,
    hostname: `${id}.apps.hsulab.test`,
    ingress: "INTERNAL",
    upstream: { scheme: "http", host: "10.70.20.5", port: 8080, insecure: false },
    enabled: true,
    accessPolicy: {
      mode: "SIGN_IN",
      members: { enabled: true, rolesOnly: false },
      externals: { enabled: false },
    },
    access: "SSO",
    accessRoles: [],
    sourceAllowlist: [],
    listed: false,
    directoryRoles: [],
    category: "未分類",
    rules: [],
    tokenHeader: null,
    lease,
    updatedAt: new Date().toISOString(),
  });
  const data: AppRoutesOverview = {
    configured: true,
    wanConfigured: false,
    wanAddress: null,
    allowAnyUpstream: false,
    suffix: "apps.hsulab.test",
    internalSuffix: null,
    roles: [],
    networks: [],
    routes: [
      route("tmp", {
        kind: "TEMPORARY",
        expiresAt: new Date(Date.now() + 110_000).toISOString(),
        lastSeenAt: new Date().toISOString(),
        device: "lab-mac",
      }),
      route("svc", {
        kind: "SERVICE",
        expiresAt: null,
        lastSeenAt: new Date().toISOString(),
        device: "lab-linux",
      }),
      route("manual", null),
    ],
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
  const markup = renderToStaticMarkup(
    <RoutesList
      isAdmin
      data={data}
      hrefOf={(id) => `/admin/routes/a/${id}`}
      open={() => {}}
      create={() => {}}
      reload={() => {}}
      openNetworks={() => {}}
    />,
  );
  // Short in the narrow status column; the full wording is the hover title.
  expect(markup).toContain(">臨時 · 剩 2 分<");
  expect(markup).toContain(">服務 · 剛剛<");
  expect(markup).toContain('title="臨時 · 剩 2 分鐘"');
  expect(markup).toContain('title="服務 · 最後回報 剛剛"');
  expect(markup).toContain("10.70.20.5:8080 · lab-mac");
  expect(markup.match(/>(臨時|服務) ·[^<]*</g)?.length).toBe(2);
});
