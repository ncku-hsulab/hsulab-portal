import { ChevronRight, Network, Plus, Rocket, RouteOff, TriangleAlert } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { PageHeader, RefreshButton } from "@/components/page-layout";
import { DrillList } from "@/components/drill-list";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AppRoutesOverview } from "../client";
import { viewPath, type View } from "../lib/sub-path";
import { accessMeta, Group } from "./shared";

/** One line about the gateway; opens the publish page with the details. */
function GatewayLine({ data, go }: { data: AppRoutesOverview; go: (view: View) => void }) {
  const pending = data.changes.length;
  const online = data.gateways.filter((gateway) => gateway.online);
  const latest = data.published?.version ?? null;
  const problem = !data.configured
    ? "伺服器尚未設定 gateway，無法發布"
    : data.gateways.length === 0
      ? "gateway 尚未回報"
      : online.length === 0
        ? "gateway 離線"
        : online.some((gateway) => gateway.lastError)
          ? "gateway 回報錯誤"
          : latest && online.some((gateway) => gateway.appliedVersion !== latest)
            ? "gateway 尚未套用最新版本"
            : null;
  return (
    <a
      href={viewPath({ name: "publish" })}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        go({ name: "publish" });
      }}
      className={cn(
        "group mb-6 flex min-h-16 items-center gap-3.5 rounded-2xl px-4 py-3 transition-colors",
        pending
          ? "bg-primary text-primary-foreground"
          : "border border-border bg-card hover:bg-accent/60",
      )}
    >
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-full",
          pending
            ? "bg-primary-foreground/15"
            : problem
              ? "bg-warning-soft text-warning"
              : "bg-success-soft text-success",
        )}
      >
        {pending ? (
          <Rocket className="size-[18px]" aria-hidden />
        ) : problem ? (
          <TriangleAlert className="size-[18px]" aria-hidden />
        ) : (
          <Network className="size-[18px]" aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">
          {pending
            ? `${pending} 項變更待發布`
            : latest
              ? `gateway 已套用 v${latest}`
              : "尚未發布任何設定"}
        </span>
        <span
          className={cn(
            "block truncate text-[13px]",
            pending ? "opacity-80" : "text-muted-foreground",
          )}
        >
          {problem ?? (pending ? "點此檢查並發布" : `${online.length} 個 gateway 線上`)}
        </span>
      </span>
      <ChevronRight
        className="size-4 shrink-0 opacity-70 transition-transform group-hover:translate-x-0.5"
        aria-hidden
      />
    </a>
  );
}

export function OverviewView({
  data,
  go,
  reload,
}: {
  data: AppRoutesOverview;
  go: (view: View) => void;
  reload: () => void;
}) {
  const reduced = useReducedMotion();
  const suffix = data.suffix ?? "apps.hsulab.net";
  const pendingIds = new Set(data.changes.map((change) => change.routeId));
  const canCreate = Boolean(data.suffix) && data.networks.length > 0;
  const open = (href: string) => {
    const id = href.split("/").at(-1)!;
    go(href.endsWith("/networks") ? { name: "networks" } : { name: "route", id });
  };

  return (
    <>
      <PageHeader
        title={
          <>
            應用路由
            <InfoTip label="應用路由" className="ml-1.5 -translate-y-0.5">
              把 *.{suffix} 轉送到實驗室內部服務。改完要發布，gateway 才會套用。
            </InfoTip>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button
              className="rounded-full"
              disabled={!canCreate}
              onClick={() => go({ name: "new" })}
            >
              <Plus />
              新增路由
            </Button>
          </>
        }
      />
      <GatewayLine data={data} go={go} />

      <Group title={`路由 · ${data.routes.length}`}>
        {data.routes.length === 0 ? (
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-10 text-center"
          >
            <span className="mb-3 grid size-12 place-items-center rounded-full bg-muted">
              <RouteOff className="size-6" aria-hidden />
            </span>
            <p className="font-medium">還沒有路由</p>
            <p className="mt-1 mb-5 max-w-xs text-sm text-muted-foreground">
              {canCreate ? `例如 notebook.${suffix}` : "先核准目的網段"}
            </p>
            {canCreate ? (
              <Button className="rounded-full" onClick={() => go({ name: "new" })}>
                <Plus />
                新增第一條路由
              </Button>
            ) : (
              <Button
                variant="outline"
                className="rounded-full"
                onClick={() => go({ name: "networks" })}
              >
                <Network />
                核准網段
              </Button>
            )}
          </motion.div>
        ) : (
          <DrillList
            label="路由"
            onOpen={open}
            items={data.routes.map((route) => ({
              href: viewPath({ name: "route", id: route.id }),
              icon: route.enabled ? accessMeta[route.access].icon : RouteOff,
              title: route.name,
              // State first, so phones still show it when the line is cut short.
              summary: [
                route.enabled ? accessMeta[route.access].label : "停用",
                ...(pendingIds.has(route.id) ? ["待發布"] : []),
                route.hostname,
              ].join(" · "),
              tone: route.enabled ? "default" : "muted",
            }))}
          />
        )}
      </Group>

      <Group
        title="設定"
        info="路由只能轉送到核准網段內的 IP；本機、叢集內部與 metadata 位址永遠不允許。"
      >
        <DrillList
          label="設定"
          onOpen={open}
          items={[
            {
              href: viewPath({ name: "networks" }),
              icon: Network,
              title: "核准的目的網段",
              summary: data.networks.length
                ? data.networks.map((network) => network.cidr).join("、")
                : "尚未核准",
            },
          ]}
        />
      </Group>
    </>
  );
}
