import { Clock3, Network, Plus, RouteOff, TriangleAlert } from "lucide-react";
import { NavigationRow, Section, ValueRow } from "@/components/list";
import { ListToolbar } from "@/components/list-toolbar";
import { EmptyState } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import type { AppRoute, AppRoutesOverview, GatewaySync } from "@/features/app-routes/client";
import { accessMeta, upstreamText } from "@/features/app-routes/components/shared";
import { leaseLabel, leaseShortLabel, useNow } from "@/features/app-routes/lib/lease";
import { useGatewaySync } from "@/features/app-routes/lib/route-saves";
import { latestTarget, syncStatus } from "@/features/app-routes/lib/sync-status";
import { useListQuery } from "@/hooks/use-list-query";

/**
 * Whether the gateways serve the newest configuration. All well: one quiet line under the list
 * (`footer`). Anything else: a warning row above the list, where it is seen.
 */
function useGatewayState(data: AppRoutesOverview, sync: GatewaySync) {
  const now = useNow(1_000);
  const status = data.configured
    ? syncStatus(sync, latestTarget(sync, now), null, now)
    : syncStatus(sync, { configVersion: null, generation: null, since: now }, null, now);
  const online = sync.agents.filter((agent) => agent.online).length;
  return { applied: status.state === "applied", online, status };
}

function GatewayWarning({ state }: { state: ReturnType<typeof useGatewayState> }) {
  if (state.applied) return null;
  const { status } = state;
  return (
    <Section label="閘道狀態">
      <ValueRow
        icon={status.state === "syncing" ? Clock3 : TriangleAlert}
        label={<span data-tour="routes-apply">{status.label}</span>}
        detail={<output aria-live="polite">{status.hint}</output>}
        tone={status.tone === "warn" ? "warn" : "default"}
      />
    </Section>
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
  openNetworks,
}: {
  data: AppRoutesOverview;
  /** Members manage only their own routes; networks stay with admins. */
  isAdmin: boolean;
  /** The entry page of a route's app. */
  hrefOf: (applicationId: string) => string;
  open: (applicationId: string) => void;
  create: () => void;
  openNetworks: () => void;
}) {
  const suffix = data.suffix ?? "apps.hsulab.net";
  const sync = useGatewaySync(data.sync);
  const gateway = useGatewayState(data, sync);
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
      <GatewayWarning state={gateway} />

      {data.routes.length === 0 ? (
        <EmptyState
          icon={<Network />}
          // When nothing can be added yet, the line says why.
          title={
            !data.suffix
              ? "伺服器尚未設定應用路由網域"
              : canCreate
                ? "還沒有路由"
                : isAdmin
                  ? "先設定可轉送網段"
                  : "管理員設定可轉送網段後即可新增"
          }
          info={canCreate ? `例如讓 notebook.${suffix} 連到實驗室的 Jupyter` : undefined}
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
              placeholder: "搜尋路由",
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
          />
          <p className="sr-only" aria-live="polite">
            顯示 {shown.length} 條路由
          </p>
          {shown.length === 0 ? (
            <EmptyState
              title={query.q.trim() ? `找不到「${query.q.trim()}」` : "沒有符合的路由"}
              info="換個關鍵字或篩選條件看看。"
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
            <Section
              caption={
                <>
                  路由 <span className="font-normal tabular-nums">{shown.length}</span>
                </>
              }
              label="路由"
              footer={
                gateway.applied ? (
                  <output aria-live="polite" data-tour="routes-apply">
                    {gateway.online} 個閘道都已載入最新設定。
                  </output>
                ) : undefined
              }
            >
              {shown.map((route) => {
                const status: { label: string; tone?: "warn"; title?: string }[] = [];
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
                const access = !route.accessPolicy.externals.enabled
                  ? accessMeta[route.access].label
                  : route.accessPolicy.members.enabled || route.access === "PUBLIC"
                    ? `${accessMeta[route.access].label}＋外部`
                    : "只限外部人員";
                return (
                  <NavigationRow
                    key={route.id}
                    href={hrefOf(route.applicationId)}
                    onNavigate={() => open(route.applicationId)}
                    icon={route.enabled ? accessMeta[route.access].icon : RouteOff}
                    muted={!route.enabled}
                    title={route.name}
                    badges={status.map((state) => (
                      <span key={state.label} title={state.title} className="inline-flex">
                        <StatusBadge label={state.label} tone={state.tone ?? "neutral"} />
                      </span>
                    ))}
                    subtitle={
                      <>
                        <span className="font-mono">{route.hostname}</span>{" "}
                        <span className="max-sm:hidden">
                          {`→ ${upstreamText(route).replace(/^https?:\/\//, "")}${route.lease?.device ? ` · ${route.lease.device}` : ""}`}
                        </span>
                      </>
                    }
                    // Where it is reached and who may open it: a quiet column on wide screens,
                    // read out on phones.
                    value={
                      <span className="max-md:sr-only">
                        {route.ingress === "WAN" ? "外部" : "內網"} ·{" "}
                        <span
                          className={route.access === "PUBLIC" ? "text-destructive" : undefined}
                        >
                          {access}
                        </span>
                        {route.sourceAllowlist.length ? " · 限 IP" : ""}
                      </span>
                    }
                  />
                );
              })}
            </Section>
          )}
        </>
      )}
    </>
  );
}
