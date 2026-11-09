import { ArrowRight, CheckCircle2, Network, Plus, RouteOff, TriangleAlert } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { InfoTip } from "@/components/info-tip";
import { PageHeader, RefreshButton } from "@/components/page-layout";
import { ResourceList, type ResourceChip } from "@/components/resource-list";
import { Button } from "@/components/ui/button";
import type { AppRoutesOverview } from "../client";
import { viewPath, type View } from "../lib/sub-path";
import { ingressLabel, accessMeta, Group, upstreamText } from "./shared";

/** What is wrong with the routing service, in plain words, or null when all is well. */
export function serviceProblem(data: AppRoutesOverview): string | null {
  const online = data.gateways.filter((gateway) => gateway.online);
  const latest = data.published?.version ?? null;
  if (!data.configured) return "伺服器尚未完成路由服務設定，暫時無法套用";
  if (data.gateways.length === 0) return "路由服務尚未連上";
  if (online.length === 0) return "路由服務離線";
  if (online.some((gateway) => gateway.lastError)) return "路由服務回報錯誤";
  if (latest && online.some((gateway) => gateway.appliedVersion !== latest))
    return "路由服務還在套用上一次的變更";
  return null;
}

/** Whether saved changes are live yet: the one thing to act on, in plain words. */
function ApplyStrip({ data, open }: { data: AppRoutesOverview; open: () => void }) {
  const reduced = useReducedMotion();
  const pending = data.changes.length + Number(data.upstreamPolicyChanged);
  const problem = serviceProblem(data);
  if (pending)
    return (
      <motion.button
        type="button"
        onClick={open}
        initial={reduced ? false : { opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        className="group mb-6 flex w-full items-center gap-4 rounded-2xl bg-primary px-5 py-4 text-left text-primary-foreground"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-semibold">{pending} 項變更還沒生效</span>
          <span className="mt-0.5 block truncate text-[13px] opacity-80">
            {[
              ...data.changes.map((change) => change.hostname.split(".")[0]),
              ...(data.upstreamPolicyChanged ? ["目的地政策"] : []),
            ].join("、")}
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
      className="mb-6 flex w-full items-center gap-2.5 rounded-2xl px-1 py-1 text-left text-sm"
    >
      {problem ? (
        <>
          <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
          <span className="text-warning">{problem}</span>
        </>
      ) : (
        <>
          <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
          <span className="text-muted-foreground">
            {data.published ? "所有變更都已生效" : "還沒有套用過任何路由"}
          </span>
        </>
      )}
      <ArrowRight className="ml-auto size-4 text-muted-foreground" aria-hidden />
    </button>
  );
}

export function OverviewView({
  data,
  go,
  reload,
  openNetworks,
  openPublish,
}: {
  data: AppRoutesOverview;
  go: (view: View) => void;
  reload: () => void;
  openNetworks: () => void;
  openPublish: () => void;
}) {
  const suffix = data.suffix ?? "apps.hsulab.net";
  const pendingIds = new Set(data.changes.map((change) => change.routeId));
  const canCreate = Boolean(data.suffix) && (data.allowAnyUpstream || data.networks.length > 0);

  return (
    <>
      <PageHeader
        title={
          <>
            應用路由
            <InfoTip label="應用路由" className="ml-1.5 -translate-y-0.5">
              讓 *.{suffix}{" "}
              的網址連到目的服務，並決定誰能開啟。改完先存起來，按「套用」明確發布後才會生效。
            </InfoTip>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button
              variant="ghost"
              className="rounded-full"
              onClick={openNetworks}
              aria-label="可轉送網段"
            >
              <Network />
              <span className="hidden sm:inline">可轉送網段</span>
            </Button>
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
      <ApplyStrip data={data} open={openPublish} />

      {data.routes.length === 0 ? (
        <div className="mb-6 flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-10 text-center">
          <span className="mb-3 grid size-12 place-items-center rounded-full bg-muted">
            <RouteOff className="size-6" aria-hidden />
          </span>
          <p className="font-medium">還沒有路由</p>
          <p className="mt-1 mb-5 text-sm text-muted-foreground">
            {!data.suffix
              ? "伺服器尚未設定應用路由網域"
              : canCreate
                ? `例如讓 notebook.${suffix} 連到實驗室的 Jupyter`
                : "先設定可轉送網段"}
          </p>
          <Button
            className="rounded-full"
            variant={canCreate ? "default" : "outline"}
            disabled={!data.suffix}
            onClick={() => (canCreate ? go({ name: "new" }) : openNetworks())}
          >
            {canCreate ? <Plus /> : <Network />}
            {canCreate ? "新增第一條路由" : data.suffix ? "設定網段" : "等待伺服器設定"}
          </Button>
        </div>
      ) : (
        <Group title={`路由 · ${data.routes.length}`}>
          <ResourceList
            label="路由"
            onOpen={(href) => go({ name: "route", id: href.split("/").at(-1)! })}
            items={data.routes.map((route) => {
              const chips: ResourceChip[] = [{ label: ingressLabel[route.ingress] }];
              if (pendingIds.has(route.id)) chips.push({ label: "未套用", tone: "warn" });
              if (!route.enabled) chips.push({ label: "已停用" });
              chips.push({
                label: accessMeta[route.access].label,
                tone: route.access === "PUBLIC" ? "bad" : "info",
              });
              if (route.sourceAllowlist.length) chips.push({ label: "限來源 IP" });
              return {
                href: viewPath({ name: "route", id: route.id }),
                icon: route.enabled ? accessMeta[route.access].icon : RouteOff,
                title: route.name,
                address: route.hostname,
                detail: `→ ${upstreamText(route)}`,
                chips,
                muted: !route.enabled,
              };
            })}
          />
        </Group>
      )}
    </>
  );
}
