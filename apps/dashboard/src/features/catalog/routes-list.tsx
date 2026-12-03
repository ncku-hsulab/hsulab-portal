import { CheckCircle2, Clock3, Network, Plus, RouteOff, TriangleAlert } from "lucide-react";
import { ListToolbar } from "@/components/list-toolbar";
import { RefreshButton } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import type { AppRoute, AppRoutesOverview, GatewaySync } from "@/features/app-routes/client";
import { accessMeta, upstreamText } from "@/features/app-routes/components/shared";
import { leaseLabel, leaseShortLabel, useNow } from "@/features/app-routes/lib/lease";
import { useGatewaySync } from "@/features/app-routes/lib/route-saves";
import { latestTarget, syncStatus } from "@/features/app-routes/lib/sync-status";
import { useListQuery } from "@/hooks/use-list-query";
import { CatalogRows, PlainEmpty, RowGroup, type CatalogRow } from "./catalog-rows";
import { kindMeta } from "./model";

/** Whether the gateways serve the newest configuration: one quiet line, words only when off. */
function GatewayLine({ data, sync }: { data: AppRoutesOverview; sync: GatewaySync }) {
  const now = useNow(1_000);
  const status = data.configured
    ? syncStatus(sync, latestTarget(sync, now), null, now)
    : syncStatus(sync, { configVersion: null, generation: null, since: now }, null, now);
  const online = sync.agents.filter((agent) => agent.online).length;
  return (
    <output
      data-tour="routes-apply"
      aria-live="polite"
      className="mb-5 flex items-start gap-2.5 px-1 text-sm"
    >
      {status.state === "applied" ? (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
      ) : status.state === "syncing" ? (
        <Clock3 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      ) : (
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      )}
      <span className={status.tone === "warn" ? "text-warning" : "text-muted-foreground"}>
        {status.state === "applied"
          ? `${online} 個閘道都已載入最新設定`
          : `${status.label} · ${status.hint}`}
      </span>
    </output>
  );
}

/** 應用路由 toolbar state in the URL (`?q=jupyter&sync=problem&network=WAN&sort=updated`). */
export type RouteQuery = {
  q: string;
  sync: string;
  mode: string;
  network: string;
  machine: string;
  sort: string;
};
export const routeQueryDefaults: RouteQuery = {
  q: "",
  sync: "all",
  mode: "all",
  network: "all",
  machine: "all",
  sort: "name",
};
const options = {
  sync: [
    { value: "all", label: "所有同步狀態" },
    { value: "applied", label: "已生效" },
    { value: "syncing", label: "同步中" },
    { value: "problem", label: "有問題" },
  ],
  mode: [
    { value: "all", label: "所有存取方式" },
    { value: "PUBLIC", label: accessMeta.PUBLIC.label },
    { value: "SSO", label: accessMeta.SSO.label },
    { value: "SSO_ROLES", label: accessMeta.SSO_ROLES.label },
  ],
  network: [
    { value: "all", label: "所有入口" },
    { value: "WAN", label: "外部" },
    { value: "INTERNAL", label: "內網" },
  ],
  machine: [
    { value: "all", label: "所有目的服務" },
    { value: "address", label: "IP 位址" },
    { value: "machine", label: "機器上的服務" },
  ],
  sort: [
    { value: "name", label: "名稱" },
    { value: "host", label: "網址" },
    { value: "updated", label: "最近更新" },
  ],
};

const filterNames = { sync: "同步狀態", mode: "誰可以開啟", network: "入口", machine: "目的服務" };

type RouteSync = "applied" | "syncing" | "problem";

/** Unknown values in a shared URL fall back to the defaults instead of hiding everything. */
function normalize(query: RouteQuery): RouteQuery {
  const known = (key: keyof typeof options) =>
    options[key].some((option) => option.value === query[key])
      ? query[key]
      : routeQueryDefaults[key];
  return {
    q: query.q,
    sync: known("sync"),
    mode: known("mode"),
    network: known("network"),
    machine: known("machine"),
    sort: known("sort"),
  };
}

/** The routes a toolbar state shows, in its order. Search matches name, address and target. */
export function filterRoutes(
  routes: readonly AppRoute[],
  query: RouteQuery,
  syncOf: (route: AppRoute) => RouteSync,
): AppRoute[] {
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = routes.filter((route) => {
    if (query.sync !== "all" && syncOf(route) !== query.sync) return false;
    if (query.mode !== "all" && route.access !== query.mode) return false;
    if (query.network !== "all" && route.ingress !== query.network) return false;
    if (query.machine === "machine" && !route.machine) return false;
    if (query.machine === "address" && route.machine) return false;
    const text = `${route.name} ${route.hostname} ${upstreamText(route)}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const byName = (a: AppRoute, b: AppRoute) => a.name.localeCompare(b.name, "zh-Hant");
  return shown.sort((a, b) =>
    query.sort === "updated"
      ? b.updatedAt.localeCompare(a.updatedAt) || byName(a, b)
      : query.sort === "host"
        ? a.hostname.localeCompare(b.hostname)
        : byName(a, b),
  );
}

/**
 * 應用路由: the same entries as 應用目錄, only the routes, with what only routes have: whether
 * the gateways serve them. Search, filters and sort live in the URL; a row opens the entry
 * page. The section header (and 網段, for admins) is the page's.
 */
export function RoutesList({
  data,
  isAdmin,
  hrefOf,
  open,
  create,
  reload,
  openNetworks,
  refreshing,
}: {
  data: AppRoutesOverview;
  /** Members manage only their own routes; networks stay with admins. */
  isAdmin: boolean;
  /** The entry page of a route's app. */
  hrefOf: (applicationId: string) => string;
  open: (applicationId: string) => void;
  create: () => void;
  reload: () => void;
  openNetworks: () => void;
  refreshing?: boolean;
}) {
  const suffix = data.suffix ?? "apps.hsulab.net";
  const sync = useGatewaySync(data.sync);
  const [raw, setQuery] = useListQuery(routeQueryDefaults);
  const query = normalize(raw);
  const unserved = new Set([
    ...sync.notServed.map((item) => item.routeId),
    ...sync.agents
      .filter((agent) => agent.online)
      .flatMap((agent) => agent.routeErrors.map((error) => error.routeId)),
  ]);
  // A removed network says so in the list too, not only on the route's page.
  const outside = new Set(
    sync.notServed
      .filter((item) => item.code === "network_not_approved")
      .map((item) => item.routeId),
  );
  const canCreate = Boolean(data.suffix) && (data.allowAnyUpstream || data.networks.length > 0);
  const now = useNow();
  const syncOf = (route: AppRoute): RouteSync => {
    if (unserved.has(route.id)) return "problem";
    const state = data.configured
      ? syncStatus(sync, latestTarget(sync, now), route.id, now).state
      : "unconfigured";
    return state === "applied" ? "applied" : state === "syncing" ? "syncing" : "problem";
  };
  const shown = filterRoutes(data.routes, query, syncOf);
  const narrowed =
    query.q.trim() !== "" ||
    (["sync", "mode", "network", "machine"] as const).some((key) => query[key] !== "all");

  return (
    <>
      <GatewayLine data={data} sync={sync} />

      {data.routes.length === 0 ? (
        <PlainEmpty
          title="還沒有路由"
          hint={
            !data.suffix
              ? "伺服器尚未設定應用路由網域"
              : canCreate
                ? `例如讓 notebook.${suffix} 連到實驗室的 Jupyter`
                : isAdmin
                  ? "先設定可轉送網段"
                  : "管理員設定可轉送網段後即可新增"
          }
          action={
            (canCreate || (isAdmin && data.suffix)) && (
              <Button
                className="rounded-full"
                variant={canCreate ? "default" : "ghost"}
                onClick={() => (canCreate ? create() : openNetworks())}
              >
                {canCreate ? <Plus /> : <Network />}
                {canCreate ? "新增第一條路由" : "設定網段"}
              </Button>
            )
          }
        />
      ) : (
        <>
          <ListToolbar
            search={{
              value: query.q,
              onChange: (q) => setQuery({ q }),
              placeholder: "搜尋名稱、網址或目的服務",
            }}
            filters={(["sync", "mode", "network", "machine"] as const).map((key) => ({
              label: filterNames[key],
              value: query[key],
              options: options[key],
              onChange: (value: string) => setQuery({ [key]: value }),
            }))}
            sort={{
              value: query.sort,
              options: options.sort,
              onChange: (sort) => setQuery({ sort }),
            }}
            trailing={<RefreshButton onClick={reload} refreshing={refreshing} />}
          />
          <p className="sr-only" aria-live="polite">
            顯示 {shown.length} 條路由
          </p>
          {shown.length === 0 ? (
            <PlainEmpty
              title={query.q.trim() ? `找不到「${query.q.trim()}」` : "沒有符合的路由"}
              hint="換個關鍵字或篩選條件看看。"
              action={
                narrowed && (
                  <Button
                    variant="ghost"
                    className="rounded-full"
                    onClick={() => setQuery({ ...routeQueryDefaults, sort: query.sort })}
                  >
                    清除篩選
                  </Button>
                )
              }
            />
          ) : (
            <RowGroup title="路由" count={shown.length}>
              <CatalogRows
                label="路由"
                columnWidths={["md:w-14", "md:w-32"]}
                onOpen={(id) => open(data.routes.find((route) => route.id === id)!.applicationId)}
                rows={shown.map((route): CatalogRow => {
                  const status: CatalogRow["status"] = [];
                  if (unserved.has(route.id))
                    status.push({
                      label: outside.has(route.id) ? "不在核准網段" : "閘道未提供",
                      tone: "warn",
                    });
                  else if (syncOf(route) === "syncing") status.push({ label: "同步中" });
                  if (!route.enabled) status.push({ label: "已停用" });
                  if (route.lease)
                    status.push({
                      label: leaseShortLabel(route.lease, now),
                      title: leaseLabel(route.lease, now),
                    });
                  return {
                    id: route.id,
                    href: hrefOf(route.applicationId),
                    icon: route.enabled ? accessMeta[route.access].icon : RouteOff,
                    iconClass: kindMeta.route.text,
                    title: route.name,
                    address: route.hostname,
                    detail: `→ ${upstreamText(route).replace(/^https?:\/\//, "")}${route.lease?.device ? ` · ${route.lease.device}` : ""}`,
                    columns: [
                      { label: route.ingress === "WAN" ? "外部" : "內網" },
                      {
                        label: !route.accessPolicy.externals.enabled
                          ? accessMeta[route.access].label
                          : route.accessPolicy.members.enabled || route.access === "PUBLIC"
                            ? `${accessMeta[route.access].label}＋外部`
                            : "只限外部人員",
                        sub: route.sourceAllowlist.length ? "· 限 IP" : undefined,
                        tone: route.access === "PUBLIC" ? "bad" : undefined,
                      },
                    ],
                    status,
                    muted: !route.enabled,
                  };
                })}
              />
            </RowGroup>
          )}
        </>
      )}
    </>
  );
}
