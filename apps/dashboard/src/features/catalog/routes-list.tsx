import { CheckCircle2, Clock3, Network, Plus, RouteOff, TriangleAlert } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { PageHeader, RefreshButton } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import type { AppRoutesOverview, GatewaySync } from "@/features/app-routes/client";
import { accessMeta, upstreamText } from "@/features/app-routes/components/shared";
import { leaseLabel, useNow } from "@/features/app-routes/lib/lease";
import { useGatewaySync } from "@/features/app-routes/lib/route-saves";
import { latestTarget, syncStatus } from "@/features/app-routes/lib/sync-status";
import { GatewayDocsButton } from "@/features/integration-docs/link";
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
      className="mb-6 flex items-start gap-2.5 px-1 text-sm"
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

/**
 * 應用路由: the same entries as 應用目錄, only the routes, with what only routes have: whether
 * the gateways serve them, and the networks routes may point into. A row opens the entry page.
 */
export function RoutesList({
  data,
  isAdmin,
  hrefOf,
  open,
  create,
  reload,
  openNetworks,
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
}) {
  const suffix = data.suffix ?? "apps.hsulab.net";
  const sync = useGatewaySync(data.sync);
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

  return (
    <>
      <PageHeader
        title={
          <>
            應用路由
            <InfoTip label="應用路由" className="ml-1.5 -translate-y-0.5">
              讓 *.{suffix} 的網址連到目的服務，並決定誰能開啟。儲存後立即生效，10 秒內可以復原。
              {isAdmin ? "" : "這裡只列出你建立的路由。"}
            </InfoTip>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={reload} />
            <GatewayDocsButton />
            {/* With any upstream allowed the list restricts nothing; it shows only while
                entries are left to remove. */}
            {isAdmin && (!data.allowAnyUpstream || data.networks.length > 0) && (
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={openNetworks}
                aria-label="可轉送網段"
              >
                <Network />
                <span className="hidden sm:inline">可轉送網段</span>
              </Button>
            )}
            <Button
              className="rounded-full"
              data-tour="routes-new"
              disabled={!canCreate}
              onClick={create}
            >
              <Plus />
              新增路由
            </Button>
          </>
        }
      />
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
        <RowGroup title="路由" count={data.routes.length}>
          <CatalogRows
            label="路由"
            columnWidths={["md:w-14", "md:w-32"]}
            onOpen={(id) => open(data.routes.find((route) => route.id === id)!.applicationId)}
            rows={data.routes.map((route): CatalogRow => {
              const status: CatalogRow["status"] = [];
              if (unserved.has(route.id))
                status.push({
                  label: outside.has(route.id) ? "不在核准網段" : "閘道未提供",
                  tone: "warn",
                });
              if (!route.enabled) status.push({ label: "已停用" });
              if (route.lease) status.push({ label: leaseLabel(route.lease, now) });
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
                    label: accessMeta[route.access].label,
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
  );
}
