import {
  CheckCircle2,
  CircleAlert,
  Clock3,
  Globe,
  KeyRound,
  LogOut,
  Network,
  Power,
  ScanSearch,
  Server,
  Shield,
  ShieldCheck,
  Timer,
  Trash2,
} from "lucide-react";
import { ValueText } from "@ncku-hsulab/ui/value-text";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import {
  ActionRow,
  NavigationRow,
  Section,
  ToggleRow,
  ValueRow,
  type RowTone,
} from "@ncku-hsulab/ui/list";
import { DocLink } from "@/features/docs/doc-link";
import { relativeTime } from "@/features/operations/sync/model";
import {
  deleteAppRoute,
  updateAppRoute,
  type AppRoute,
  type AppRoutesOverview,
  type GatewaySync,
} from "../client";
import { leaseLabel, useNow } from "../lib/lease";
import { recordEdit, useGatewaySync, useRouteSave } from "../lib/route-saves";
import type { RouteSection } from "../lib/sub-path";
import {
  latestTarget,
  receiptTarget,
  syncStatus,
  waitingStatus,
  withUrlState,
  type SyncStatus,
} from "../lib/sync-status";
import { useRouteUrl } from "../lib/url-state";
import { canAllowUrl } from "@/features/connect/machines/url-access";
import { useAllowUrl } from "@/features/connect/machines/use-url-access";
import { SaveFeedback } from "./save-feedback";
import { AccessRows } from "./access-pages";
import { revokeRouteSessions } from "../access-client";
import type { MachineScope } from "./route-fields";
import { SectionSheet } from "./section-view";
import { ingressLabel, routeErrorMessage, machinePath, upstreamText } from "./shared";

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
  const url = useRouteUrl(route, sync);
  const base =
    route.status === "waiting_machine"
      ? waitingStatus(route.statusReason)
      : data.configured
        ? syncStatus(
            sync,
            save ? receiptTarget(save.receipt, save.at) : latestTarget(sync, now),
            route.id,
            now,
          )
        : syncStatus(sync, { configVersion: null, generation: null, since: now }, route.id, now);
  return withUrlState(base, url.state);
}

/**
 * What is left before the URL opens, with the action that finishes it (or who can). A URL that also
 * has a direct way may already work, so it only offers the relay, quietly.
 */
function UrlPermission({
  route,
  sync,
  pickService,
}: {
  route: AppRoute;
  sync: GatewaySync;
  /** Opens 目的服務. */
  pickService: () => void;
}) {
  const { state, machine } = useRouteUrl(route, sync);
  const allowing = useAllowUrl();
  if (route.machine && state === "no-service")
    return (
      <Section caption="還差一步">
        <ActionRow
          icon={Server}
          label="選擇服務"
          detail={`機器上沒有 ${route.machine.service} 這個服務`}
          onClick={pickService}
        />
      </Section>
    );
  if (!route.machine || !machine || (state !== "unfinished" && state !== "direct-only"))
    return allowing.sheet || null;
  const { service } = route.machine;
  const start = () => void allowing.start({ machineId: machine.id, service });
  const canSign = canAllowUrl(machine);
  const who = machine.kind === "LAB" ? "管理員" : (machine.ownerName ?? "機器的擁有者");
  return (
    <>
      {state === "unfinished" ? (
        <Section
          caption="還差一步"
          info={`網址要經過閘道連到 ${machine.name}，機器必須先允許這個連接埠。`}
        >
          {canSign ? (
            <ActionRow
              icon={ShieldCheck}
              label={`允許連到 ${service}`}
              detail="允許後網址才能開啟"
              busy={allowing.busy}
              onClick={start}
            />
          ) : (
            <ValueRow icon={ShieldCheck} label={`要由${who}允許`} detail="允許後網址才能開啟" />
          )}
        </Section>
      ) : (
        canSign && (
          <Section
            caption="備援"
            info="閘道會先直接連到機器；連不到時才經由 HsuLab 轉送，機器必須先允許。"
          >
            <ActionRow
              icon={ShieldCheck}
              label="允許經中繼連線"
              detail="目前只靠直連"
              busy={allowing.busy}
              onClick={start}
            />
          </Section>
        )
      )}
      {allowing.sheet}
    </>
  );
}

// Applied is the normal state: quiet, never green (DESIGN.md §6, level 0).
export const syncTone = (status: SyncStatus) => (status.tone === "warn" ? "warn" : "quiet");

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
  // Without the machine's permission there is no relay to fall back to: the path line would lie.
  const url = useRouteUrl(route, sync).state;
  const now = useNow();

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
  const row = (name: RouteSection) => ({
    href: section(name),
    onNavigate: () => sheets.open(name),
  });
  // A LAB or INFRA route's address and entrance are the administrators' to change.
  const locked = route.zone !== "MEMBER" && !data.zonesAllowed;
  const ingressText = `${ingressLabel[route.ingress]}${route.ingress === "WAN" && !data.wanConfigured ? " · 尚未啟用" : ""}`;
  return (
    <>
      <SaveFeedback route={route} sync={sync} onDeleted={onDeleted} className="-mt-2 mb-3" />
      <UrlPermission route={route} sync={sync} pickService={() => sheets.open("target")} />
      <Section
        caption="連線"
        info="儲存後立即生效，10 秒內可以復原；較早的版本在「活動」還原。"
        footer={
          !save && status.tone === "warn" && status.state !== "unfinished"
            ? status.hint
            : locked
              ? "網址只有管理員能改。"
              : route.machine && (url === "ready" || url === "unknown")
                ? `目前${machinePath(route.machine)}`
                : undefined
        }
      >
        {locked ? (
          <ValueRow icon={Globe} label="網址" value={route.hostname || "尚未設定網域"} mono />
        ) : (
          <NavigationRow
            icon={Globe}
            title="網址"
            subtitle={
              <ValueText truncate="middle" mono reveal={false}>
                {route.hostname || "尚未設定網域"}
              </ValueText>
            }
            {...row("general")}
          />
        )}
        {locked ? (
          <ValueRow icon={Network} label="入口" value={ingressText} />
        ) : (
          <NavigationRow icon={Network} title="入口" value={ingressText} {...row("ingress")} />
        )}
        <NavigationRow
          icon={Server}
          title="目的服務"
          subtitle={
            <ValueText truncate="middle" mono={!route.machine} reveal={false}>
              {upstreamText(route)}
            </ValueText>
          }
          {...row("target")}
        />
      </Section>
      <Section caption="狀態" info="停用時，開啟網址會看到「服務暫停中」。">
        <ToggleRow
          icon={Power}
          label="啟用"
          checked={route.enabled}
          busy={busy}
          onChange={(enabled) => void toggle(enabled)}
        />
        {route.lease && (
          <ValueRow
            icon={Timer}
            label="租約"
            value={[leaseLabel(route.lease, now), route.lease.device].filter(Boolean).join(" · ")}
          />
        )}
      </Section>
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
  pageHref,
  goPage,
  externals,
}: RouteProps & {
  settingsHref: string;
  /** The pages below 存取 (存取方式, HsuLab 成員, 外部人員, 存取預覽, 服務權杖). */
  pageHref: (page: "mode" | "members" | "externals" | "preview" | "tokens") => string;
  goPage: (page: "mode" | "members" | "externals" | "preview" | "tokens") => void;
  /** 外部人員 is offered (gateway access v2 phase 3). */
  externals: boolean;
}) {
  const sheets = useSectionSheets({ data, route, reload, machineScope });
  const sync = useGatewaySync(data.sync);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const section = (name: RouteSection) => ({
    href: `${settingsHref}#${name}`,
    onNavigate: () => sheets.open(name),
  });
  const page = (name: "preview" | "tokens") => ({
    href: pageHref(name),
    onNavigate: () => goPage(name),
  });
  return (
    <>
      <SaveFeedback route={route} sync={sync} className="-mt-2 mb-3" />
      <Section caption="誰可以開啟" info="「規則」可以讓個別路徑不同。儲存後立即生效。">
        <AccessRows route={route} hrefOf={pageHref} go={goPage} externals={externals} />
        <NavigationRow
          icon={Shield}
          title="來源 IP"
          value={route.sourceAllowlist[0] ?? "不限制"}
          subtitle={
            route.sourceAllowlist.length > 1
              ? `另 ${route.sourceAllowlist.length - 1} 個`
              : undefined
          }
          {...section("allowlist")}
        />
      </Section>
      <Section caption="工具">
        <NavigationRow icon={ScanSearch} title="存取預覽" {...page("preview")} />
        <NavigationRow icon={KeyRound} title="服務權杖" {...page("tokens")} />
        <ActionRow
          icon={LogOut}
          label="登出所有人"
          destructive
          busy={signingOut}
          onClick={() => setConfirmSignOut(true)}
        />
      </Section>
      <ConfirmDialog
        open={confirmSignOut}
        onOpenChange={setConfirmSignOut}
        destructive
        busy={signingOut}
        title={`登出 ${route.hostname} 的所有人？`}
        description="每個人下次開啟時都要重新登入。"
        confirmLabel="登出所有人"
        onConfirm={async () => {
          setSigningOut(true);
          try {
            const { members, guests } = await revokeRouteSessions(route.id);
            toast.success(
              members + guests ? `已登出 ${members + guests} 個工作階段` : "目前沒有人登入",
            );
            setConfirmSignOut(false);
          } catch (failure) {
            toast.error(routeErrorMessage(failure, "暫時無法登出。"));
          } finally {
            setSigningOut(false);
          }
        }}
      />
      {sheets.sheet}
    </>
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
    status.state === "applied"
      ? CheckCircle2
      : status.state === "syncing" || status.state === "waiting"
        ? Clock3
        : CircleAlert;
  return (
    <>
      <SaveFeedback route={route} sync={sync} onDeleted={onDeleted} className="-mt-2 mb-3" />
      <Section
        caption="同步狀態"
        info={
          <>
            每台閘道從 Portal
            取得路由與存取設定，載入後回報版本；連線中的閘道都回報新版本，才算已生效。{" "}
            <DocLink topic="access-protection" section="sync" variant="info" />
          </>
        }
        footer={status.tone === "good" ? undefined : status.hint}
      >
        <ValueRow
          icon={Icon}
          label={
            <span className={status.tone === "warn" ? "text-warning" : undefined}>
              {status.label}
            </span>
          }
        />
      </Section>
      <Section caption="閘道" info="改設定後會自動套用，不需重新啟動閘道。">
        {sync.agents.length === 0 ? (
          <ValueRow icon={Server} label="還沒有閘道連線過" />
        ) : (
          sync.agents.map((agent) => (
            <GatewayRow key={agent.agentId} agent={agent} route={route} sync={sync} />
          ))
        )}
      </Section>
    </>
  );
}

/**
 * One gateway, in plain words: whether this route's settings are in effect there. The pod name and
 * the configuration number are diagnostics, behind the ⓘ.
 */
function GatewayRow({
  agent,
  route,
  sync,
}: {
  agent: GatewaySync["agents"][number];
  route: AppRoute;
  sync: GatewaySync;
}) {
  const now = useNow(30_000);
  const errors = agent.routeErrors.filter((error) => error.routeId === route.id);
  const failing = errors.some((error) => error.code !== "direct_unavailable");
  const behind = sync.configVersion !== null && (agent.appliedVersion ?? 0) < sync.configVersion;
  const seen = relativeTime(agent.lastSeenAt, now);
  const [value, tone, detail]: [string, RowTone, string] = !agent.online
    ? ["離線", "muted", `最後連線 ${seen}`]
    : agent.outdated
      ? ["版本過舊", "warn", "請更新閘道映像"]
      : failing
        ? ["無法套用", "warn", `${errors.length} 個問題`]
        : behind
          ? ["同步中", "muted", "正在套用設定"]
          : ["已同步", "default", `設定已同步 · ${seen}`];
  return (
    <ValueRow
      icon={Server}
      label="閘道"
      info={
        <>
          {agent.agentId}
          {agent.agentVersion ? ` · ${agent.agentVersion}` : ""} · 設定第{" "}
          {agent.appliedVersion ?? "–"} 版
        </>
      }
      detail={detail}
      value={value}
      tone={tone}
    />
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
    <Section label="刪除路由">
      <ActionRow
        icon={Trash2}
        label="刪除路由"
        destructive
        onClick={() => {
          setWithSso(false);
          setConfirm(true);
        }}
      />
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
            <Section label="也刪除單一登入" className="mb-0">
              <ToggleRow label={`也刪除${ssoName}`} checked={withSso} onChange={setWithSso} />
            </Section>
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
    </Section>
  );
}
