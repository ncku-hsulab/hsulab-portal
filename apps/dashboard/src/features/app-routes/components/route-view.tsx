import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Globe,
  Network,
  Route as RouteIcon,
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
import { SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { GATEWAY_DOCS_PATH, openGatewayDocs } from "@/features/integration-docs/link";
import { deleteAppRoute, updateAppRoute, type AppRoute, type AppRoutesOverview } from "../client";
import { gatewayStatus } from "../lib/gateway-status";
import { leaseLabel, useNow } from "../lib/lease";
import type { RouteSection } from "../lib/sub-path";
import { SectionSheet } from "./section-view";
import {
  ingressLabel,
  accessMeta,
  accessText,
  fieldLabel,
  Group,
  routeErrorMessage,
  upstreamText,
} from "./shared";

/**
 * The route part of an entry's page: what it does (this address → that internal service)
 * with its state and what still waits for 套用, the switch, and each route setting one tap
 * away in a sheet. `settingsHref` gives each setting a real link (the sheet opens in place).
 */
export function RouteSummary({
  data,
  route,
  settingsHref,
  rulesHref,
  openRules,
  reload,
  openPublish,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  settingsHref: string;
  rulesHref: string;
  openRules: () => void;
  reload: () => void;
  openPublish: () => void;
}) {
  const [busy, setBusy] = useState(false);
  // The setting being edited, kept while its sheet closes so the content does not vanish.
  const [editing, setEditing] = useState<RouteSection | null>(null);
  const [shown, setShown] = useState<RouteSection>("general");
  const [editSession, setEditSession] = useState(0);
  const pending = data.changes.find((change) => change.routeId === route.id);
  const status = gatewayStatus(data);
  const Access = accessMeta[route.access].icon;
  const now = useNow();

  async function toggle(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      await updateAppRoute(route.id, route.revision, { enabled });
      toast.success("已儲存，按「套用」後生效");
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
      <section aria-label="路由內容" className="mb-5 overflow-hidden rounded-3xl bg-card">
        <div className="flex flex-wrap gap-1.5 px-5 pt-5">
          <Chip label={ingressLabel[route.ingress]} />
          <Chip
            label={
              pending
                ? "待套用"
                : status.state !== "applied"
                  ? status.label
                  : route.enabled
                    ? "已啟用"
                    : "已停用"
            }
            tone={
              pending
                ? "warn"
                : status.state !== "applied"
                  ? status.tone
                  : route.enabled
                    ? "good"
                    : "neutral"
            }
          />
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
        <div className="px-5 pt-4 pb-5">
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
        </div>
        {pending && (
          <button
            type="button"
            onClick={openPublish}
            className="flex w-full items-center gap-3 bg-warning-soft px-5 py-3 text-left text-sm text-warning"
          >
            <span className="min-w-0 flex-1">
              待套用：
              {pending.kind === "added"
                ? "新路由"
                : pending.fields.map((field) => fieldLabel[field] ?? field).join("、")}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 font-semibold">
              套用
              <ArrowRight className="size-4" aria-hidden />
            </span>
          </button>
        )}
      </section>

      <Group title="狀態" info="停用時，開啟網址會看到「服務暫停中」。套用後生效。">
        <div className="overflow-hidden rounded-2xl bg-card">
          <SwitchRow
            id="route-enabled"
            title="啟用"
            checked={route.enabled}
            disabled={busy}
            onChange={(enabled) => void toggle(enabled)}
          />
        </div>
      </Group>

      <Group title="路由設定" info="改動先存起來，按「套用」後才生效。">
        <DrillList
          label="路由設定"
          onOpen={(href) => {
            if (href === rulesHref) return openRules();
            const name = href.split("#").at(-1) as RouteSection;
            setEditSession((current) => current + 1);
            setShown(name);
            setEditing(name);
          }}
          items={[
            {
              href: section("general"),
              icon: Globe,
              title: "網址",
              summary: route.hostname,
            },
            {
              href: section("ingress"),
              icon: Network,
              title: "入口方式",
              summary: `${ingressLabel[route.ingress]}${route.ingress === "WAN" && !data.wanConfigured ? " · 尚未配置" : ""}`,
            },
            {
              href: section("target"),
              icon: Server,
              title: "目的服務",
              summary: upstreamText(route),
            },
            {
              href: section("access"),
              icon: accessMeta[route.access].icon,
              title: "誰可以開啟",
              summary: accessText(route, data.roles),
            },
            {
              href: rulesHref,
              icon: RouteIcon,
              title: "路徑規則與權杖",
              summary: route.rules.length
                ? `${route.rules.length} 條規則${route.rules.some((rule) => rule.mode === "SSO_OR_TOKEN" || rule.mode === "TOKEN") ? " · 可用存取權杖" : ""}`
                : "全部路徑相同",
              tone: route.rules.length ? "default" : "muted",
            },
            {
              href: section("allowlist"),
              icon: Shield,
              title: "來源 IP 限制",
              summary: route.sourceAllowlist.length ? route.sourceAllowlist.join("、") : "不限制",
            },
          ]}
        />
      </Group>

      <Group title="整合">
        <DrillList
          label="整合"
          onOpen={() => openGatewayDocs()}
          items={[
            {
              href: GATEWAY_DOCS_PATH,
              icon: BookOpen,
              title: "應用整合",
              summary: "在服務中取得並驗證登入身分",
            },
          ]}
        />
      </Group>

      <SectionSheet
        key={`${route.id}:${shown}:${editSession}`}
        data={data}
        route={route}
        section={shown}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        reload={reload}
      />
    </>
  );
}

/**
 * Deleting a route removes its entry too; the address stops working after 套用. A linked sign-in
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
          ? `已刪除 ${route.hostname}，閘道將在 30 秒內移除`
          : `已刪除 ${route.hostname}，已從閘道移除`,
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
    <Group>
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
