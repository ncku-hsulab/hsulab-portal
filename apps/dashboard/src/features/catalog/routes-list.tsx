import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  Network,
  Plus,
  RouteOff,
  TriangleAlert,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { InfoTip } from "@/components/info-tip";
import { PageHeader, RefreshButton } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import type { AppRoutesOverview } from "@/features/app-routes/client";
import { accessMeta, upstreamText } from "@/features/app-routes/components/shared";
import { gatewayStatus } from "@/features/app-routes/lib/gateway-status";
import { leaseLabel, useNow } from "@/features/app-routes/lib/lease";
import { GatewayDocsButton } from "@/features/integration-docs/link";
import { CatalogRows, PlainEmpty, RowGroup, type CatalogRow } from "./catalog-rows";
import { kindMeta } from "./model";

/** Whether saved changes are live yet: the one thing to act on, in plain words. */
function ApplyStrip({ data, open }: { data: AppRoutesOverview; open: () => void }) {
  const reduced = useReducedMotion();
  const pending = data.changes.length + Number(data.upstreamPolicyChanged);
  const status = gatewayStatus(data);
  if (pending || data.othersPending)
    return (
      <motion.button
        type="button"
        onClick={open}
        data-tour="routes-apply"
        initial={reduced ? false : { opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        className="group mb-6 flex w-full items-center gap-4 rounded-2xl bg-primary px-5 py-4 text-left text-primary-foreground"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-semibold">
            {pending ? `${pending} 項變更還沒生效` : "其他人的變更待管理員套用"}
          </span>
          <span className="mt-0.5 block truncate text-[13px] opacity-80">
            {pending
              ? [
                  ...data.changes.map((change) => change.hostname.split(".")[0]),
                  ...(data.upstreamPolicyChanged ? ["目的地政策"] : []),
                ].join("、")
              : "套用後才能發布你之後的變更"}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary-foreground px-4 py-2 text-sm font-semibold text-primary">
          套用
          <ArrowRight
            className="size-4 transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </span>
      </motion.button>
    );
  return (
    <button
      type="button"
      onClick={open}
      data-tour="routes-apply"
      className="mb-6 flex w-full items-center gap-2.5 rounded-2xl px-1 py-1 text-left text-sm"
    >
      {status.tone === "warn" ? (
        <>
          <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
          <span className="text-warning">{status.label}</span>
        </>
      ) : (
        <>
          {status.state === "applied" ? (
            <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
          ) : (
            <Clock3 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="text-muted-foreground">{status.label}</span>
        </>
      )}
      <ArrowRight className="ml-auto size-4 text-muted-foreground" aria-hidden />
    </button>
  );
}

/**
 * 應用路由: the same entries as 應用目錄, only the routes, with what only routes have: the
 * gateway's state and 套用, and the networks routes may point into. A row opens the entry page.
 */
export function RoutesList({
  data,
  isAdmin,
  hrefOf,
  open,
  create,
  reload,
  openNetworks,
  openPublish,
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
  openPublish: () => void;
}) {
  const suffix = data.suffix ?? "apps.hsulab.net";
  const pendingIds = new Set(data.changes.map((change) => change.routeId));
  const canCreate = Boolean(data.suffix) && (data.allowAnyUpstream || data.networks.length > 0);
  const now = useNow();

  return (
    <>
      <PageHeader
        title={
          <>
            應用路由
            <InfoTip label="應用路由" className="ml-1.5 -translate-y-0.5">
              讓 *.{suffix}{" "}
              的網址連到目的服務，並決定誰能開啟。改完先存起來，按「套用」明確發布後才會生效。
              {isAdmin ? "" : "這裡只列出你建立的路由。"}
            </InfoTip>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={reload} />
            <GatewayDocsButton />
            {isAdmin && (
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
      <ApplyStrip data={data} open={openPublish} />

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
              if (pendingIds.has(route.id)) status.push({ label: "待套用", tone: "warn" });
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
