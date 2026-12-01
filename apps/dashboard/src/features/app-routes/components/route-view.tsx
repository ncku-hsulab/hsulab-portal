import {
  ArrowDown,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Globe,
  Network,
  Server,
  Shield,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DeletionReview } from "@/components/deletion-review";
import { DrillList } from "@/components/drill-list";
import { Breakable, Chip } from "@/components/resource-list";
import { Rows, rowsClass } from "@/components/rows";
import { SwitchRow } from "@/components/settings-page";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { formatDate } from "@/lib/format-date";
import { deleteAppRoute, updateAppRoute, type AppRoute, type AppRoutesOverview } from "../client";
import { leaseLabel, useNow } from "../lib/lease";
import { recordEdit, useGatewaySync, useRouteSave } from "../lib/route-saves";
import type { RouteSection } from "../lib/sub-path";
import { latestTarget, receiptTarget, syncStatus, type SyncStatus } from "../lib/sync-status";
import { SaveFeedback } from "./save-feedback";
import type { MachineScope } from "./route-fields";
import { SectionSheet } from "./section-view";
import {
  ingressLabel,
  accessMeta,
  accessText,
  Group,
  routeErrorMessage,
  machinePath,
  upstreamText,
} from "./shared";

type RouteProps = {
  data: AppRoutesOverview;
  route: AppRoute;
  reload: () => void;
  /** Whose machines the target may move to (see MachinePicker). */
  machineScope: MachineScope;
};

/** The route's sync state right now: after a save, that save's; otherwise the newest config. */
export function useRouteStatus(data: AppRoutesOverview, route: AppRoute): SyncStatus {
  const sync = useGatewaySync(data.sync);
  const save = useRouteSave(route.id);
  const now = useNow(1_000);
  return data.configured
    ? syncStatus(
        sync,
        save ? receiptTarget(save.receipt, save.at) : latestTarget(sync, now),
        route.id,
        now,
      )
    : syncStatus(sync, { configVersion: null, generation: null, since: now }, route.id, now);
}

export const syncTone = (status: SyncStatus) =>
  status.tone === "good" ? "good" : status.tone === "warn" ? "warn" : "quiet";

/**
 * One route setting at a time, edited in a sheet over the tab. Each `open` starts a fresh edit;
 * the shown section is kept while the sheet closes so its content does not vanish.
 */
function useSectionSheets({ data, route, reload, machineScope }: RouteProps) {
  const [editing, setEditing] = useState<RouteSection | null>(null);
  const [shown, setShown] = useState<RouteSection>("general");
  const [session, setSession] = useState(0);
  return {
    open: (section: RouteSection) => {
      setSession((current) => current + 1);
      setShown(section);
      setEditing(section);
    },
    sheet: (
      <SectionSheet
        key={`${route.id}:${shown}:${session}`}
        data={data}
        route={route}
        section={shown}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        reload={reload}
        machineScope={machineScope}
      />
    ),
  };
}

/**
 * 概覽 of a route: what it does (this address → that internal service) with whether the
 * gateways serve its latest version, the switch, and where it points, each one tap away in a
 * sheet. Every save applies at once, with 「已生效 · 復原」 right here.
 */
export function RouteOverview({
  data,
  route,
  reload,
  machineScope,
  onDeleted,
  settingsHref,
}: RouteProps & {
  /** Undoing the route's creation deletes it. */
  onDeleted: () => void;
  /** The tab's own URL: each setting gets a real link (the sheet opens in place). */
  settingsHref: string;
}) {
  const [busy, setBusy] = useState(false);
  const sheets = useSectionSheets({ data, route, reload, machineScope });
  const sync = useGatewaySync(data.sync);
  const save = useRouteSave(route.id);
  const status = useRouteStatus(data, route);
  const now = useNow();
  const Access = accessMeta[route.access].icon;

  async function toggle(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const saved = await updateAppRoute(route.id, route.revision, { enabled });
      recordEdit(route.id, saved.receipt, route.revision);
      reload();
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法更新這條路由。"));
      reload();
    } finally {
      setBusy(false);
    }
  }

  const section = (name: RouteSection) => `${settingsHref}#${name}`;
  return (
    <>
      {/* What this route does, at a glance. */}
      <section aria-label="路由內容" className="mb-6">
        <div className="flex flex-wrap gap-1.5">
          <Chip label={ingressLabel[route.ingress]} />
          {!route.enabled && <Chip label="已停用" />}
          <Chip
            label={accessText(route, data.roles)}
            tone={route.access === "PUBLIC" ? "bad" : "info"}
          />
          {route.sourceAllowlist.length > 0 && <Chip label="限來源 IP" />}
          {route.lease && (
            <Chip
              label={[leaseLabel(route.lease, now), route.lease.device].filter(Boolean).join(" · ")}
            />
          )}
        </div>
        <div className="pt-4">
          <p className="text-[12px] text-muted-foreground">網址</p>
          <a
            href={`https://${route.hostname}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="group mt-1 inline-flex items-start gap-1.5 font-mono text-[18px] font-semibold [overflow-wrap:anywhere] underline-offset-4 hover:underline"
          >
            <span>
              <Breakable text={route.hostname} />
            </span>
            <ArrowUpRight className="mt-1 size-4 shrink-0 opacity-60" aria-hidden />
          </a>
          <div className="my-3 flex items-center gap-2 text-muted-foreground">
            <ArrowDown className="size-4" aria-hidden />
            <span className="flex items-center gap-1.5 text-[12px]">
              <Access className="size-3.5" aria-hidden />
              {route.access === "PUBLIC" ? "任何人都能開啟" : "經 HsuLab 登入後"}
            </span>
          </div>
          <p className="text-[12px] text-muted-foreground">目的服務</p>
          <p className="mt-1 font-mono text-[15px] [overflow-wrap:anywhere]">
            <Breakable text={upstreamText(route)} />
          </p>
          {route.machine && (
            <p className="mt-1 text-[12px] text-muted-foreground">
              目前路徑：訪客 → 閘道 → {machinePath(route.machine)}
            </p>
          )}
        </div>
        <SaveFeedback route={route} sync={sync} onDeleted={onDeleted} className="pt-3" />
        {!save && status.tone === "warn" && (
          <p className="pt-3 text-[13px] text-warning">{status.hint}</p>
        )}
      </section>

      <Group title="狀態" info="停用時，開啟網址會看到「服務暫停中」。">
        <div className={rowsClass}>
          <SwitchRow
            id="route-enabled"
            title="啟用"
            checked={route.enabled}
            disabled={busy}
            onChange={(enabled) => void toggle(enabled)}
          />
        </div>
      </Group>

      <Group title="連線" info="儲存後立即生效，10 秒內可以復原；較早的版本可在「活動」還原。">
        <DrillList
          label="連線"
          onOpen={(href) => sheets.open(href.split("#").at(-1) as RouteSection)}
          items={[
            { href: section("general"), icon: Globe, title: "網址", summary: route.hostname },
            {
              href: section("ingress"),
              icon: Network,
              title: "入口方式",
              summary: `${ingressLabel[route.ingress]}${route.ingress === "WAN" && !data.wanConfigured ? " · 尚未啟用" : ""}`,
            },
            {
              href: section("target"),
              icon: Server,
              title: "目的服務",
              summary: upstreamText(route),
            },
          ]}
        />
      </Group>
      {sheets.sheet}
    </>
  );
}

/** 存取 of a route: who may open it and from where (the sign-in app and visibility follow). */
export function RouteAccessSettings({
  data,
  route,
  reload,
  machineScope,
  settingsHref,
}: RouteProps & { settingsHref: string }) {
  const sheets = useSectionSheets({ data, route, reload, machineScope });
  const section = (name: RouteSection) => `${settingsHref}#${name}`;
  return (
    <Group
      title="誰可以開啟"
      info="登入經 HsuLab SSO；路徑規則可以讓個別路徑不同。儲存後立即生效。"
    >
      <DrillList
        label="誰可以開啟"
        onOpen={(href) => sheets.open(href.split("#").at(-1) as RouteSection)}
        items={[
          {
            href: section("access"),
            icon: accessMeta[route.access].icon,
            title: "誰可以開啟",
            summary: accessText(route, data.roles),
          },
          {
            href: section("allowlist"),
            icon: Shield,
            title: "來源 IP 限制",
            summary: route.sourceAllowlist.length ? route.sourceAllowlist.join("、") : "不限制",
          },
        ]}
      />
      {sheets.sheet}
    </Group>
  );
}

/**
 * 同步 of a route: whether every gateway serves its newest version, and each gateway's view of
 * it. The page re-reads by itself while a gateway is still taking a change.
 */
export function RouteSync({
  data,
  route,
  onDeleted,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  onDeleted: () => void;
}) {
  const sync = useGatewaySync(data.sync);
  const status = useRouteStatus(data, route);
  const Icon =
    status.state === "applied" ? CheckCircle2 : status.state === "syncing" ? Clock3 : CircleAlert;
  return (
    <>
      <section aria-label="同步狀態" className="mb-6 flex items-start gap-3">
        <Icon
          className={
            status.tone === "good"
              ? "mt-0.5 size-5 shrink-0 text-success"
              : status.tone === "warn"
                ? "mt-0.5 size-5 shrink-0 text-warning"
                : "mt-0.5 size-5 shrink-0 text-muted-foreground"
          }
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-medium">{status.label}</p>
          <p className="mt-0.5 text-sm text-pretty text-muted-foreground">{status.hint}</p>
          <SaveFeedback route={route} sync={sync} onDeleted={onDeleted} className="pt-3" />
        </div>
      </section>
      <Group title="閘道" info="每個閘道各自載入設定；離線的閘道上線後會自動同步。">
        {sync.agents.length === 0 ? (
          <p className="px-1 text-sm text-muted-foreground">還沒有閘道連線過。</p>
        ) : (
          <Rows label="閘道">
            {sync.agents.map((agent) => {
              const errors = agent.routeErrors.filter((error) => error.routeId === route.id);
              const behind =
                sync.configVersion !== null && (agent.appliedVersion ?? 0) < sync.configVersion;
              return (
                <li key={agent.agentId} className="flex min-h-16 items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-mono text-[14px]">{agent.agentId}</span>
                    <span className="block text-[13px] text-muted-foreground">
                      {agent.online
                        ? `設定第 ${agent.appliedVersion ?? "–"} 版`
                        : `最後連線 ${formatDate(agent.lastSeenAt)}`}
                      {errors.length > 0 && ` · ${errors.length} 個問題`}
                    </span>
                  </span>
                  <StatusText
                    label={
                      !agent.online
                        ? "離線"
                        : errors.some((error) => error.code !== "direct_unavailable")
                          ? "無法提供"
                          : behind
                            ? "同步中"
                            : "已載入"
                    }
                    tone={
                      !agent.online
                        ? "quiet"
                        : errors.some((error) => error.code !== "direct_unavailable")
                          ? "warn"
                          : behind
                            ? "pending"
                            : "good"
                    }
                  />
                </li>
              );
            })}
          </Rows>
        )}
      </Group>
    </>
  );
}

/**
 * Deleting a route removes its entry too, and the address stops working at once. A linked sign-in
 * app stays by default (it becomes its own entry again); deleting it as well is a cascade, so it
 * is reviewed and then held.
 */
export function DeleteRoute({
  route,
  linkedSso,
  onDeleted,
}: {
  route: AppRoute;
  /** The route's sign-in app; `name` is null when someone else manages it. */
  linkedSso: { name: string | null; manageable: boolean } | null;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [withSso, setWithSso] = useState(false);

  async function remove(deleteSso: boolean) {
    setBusy(true);
    try {
      const { removalPending } = await deleteAppRoute(route.id, deleteSso);
      toast.success(
        removalPending
          ? `已刪除 ${route.hostname}，閘道將在 30 秒內停止提供`
          : `已刪除 ${route.hostname}`,
      );
      onDeleted();
      return true;
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法刪除。"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const ssoName = `單一登入「${linkedSso?.name ?? route.name}」`;
  return (
    <Group title="刪除">
      <Button
        variant="ghost"
        className="w-full justify-start rounded-2xl px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={() => {
          setWithSso(false);
          setConfirm(true);
        }}
      >
        <Trash2 />
        刪除這條路由
      </Button>
      {linkedSso ? (
        <DeletionReview
          open={confirm}
          onOpenChange={setConfirm}
          title={`刪除 ${route.hostname}？`}
          removed={[
            `路由 ${route.hostname}，立即從閘道移除`,
            `入口項目「${route.name}」`,
            ...(withSso ? [`${ssoName}和它的憑證，服務無法再用 HsuLab 登入`] : []),
          ]}
          kept={withSso ? [] : [`${ssoName}：變回應用目錄裡的獨立項目，設定與憑證不變`]}
          hold={withSso}
          summary={`${route.hostname}、入口項目和${ssoName}會一起刪除。`}
          confirmLabel="刪除路由"
          onDelete={() => remove(withSso)}
        >
          {linkedSso.manageable && (
            <label
              htmlFor="delete-route-sso"
              className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl bg-muted/60 px-4 py-2.5"
            >
              <span className="min-w-0 flex-1 text-[15px]">也刪除{ssoName}</span>
              <Switch id="delete-route-sso" checked={withSso} onCheckedChange={setWithSso} />
            </label>
          )}
        </DeletionReview>
      ) : (
        <ConfirmDialog
          open={confirm}
          onOpenChange={setConfirm}
          destructive
          busy={busy}
          title={`刪除 ${route.hostname}？`}
          description="入口項目一併移除，這個網址立即停止運作。"
          confirmLabel="刪除路由"
          onConfirm={async () => {
            await remove(false);
            setConfirm(false);
          }}
        />
      )}
    </Group>
  );
}
