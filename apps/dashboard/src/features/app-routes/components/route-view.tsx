import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Eye,
  Network,
  Route as RouteIcon,
  Server,
  Shield,
  Tag,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DrillList } from "@/components/drill-list";
import { Breakable, Chip } from "@/components/resource-list";
import { SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { deleteAppRoute, updateAppRoute, type AppRoute, type AppRoutesOverview } from "../client";
import { gatewayStatus } from "../lib/gateway-status";
import { viewPath, type RouteSection, type View } from "../lib/sub-path";
import { SectionSheet } from "./section-view";
import {
  ingressLabel,
  accessMeta,
  accessText,
  fieldLabel,
  Group,
  roleNames,
  routeErrorMessage,
  SubHeader,
  upstreamText,
} from "./shared";

/**
 * One route. A card shows what it does (this address → that internal service) with its state;
 * the switch to turn it on or off is at hand; every setting is one tap away.
 */
export function RouteView({
  data,
  route,
  go,
  replace,
  reload,
  openPublish,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  go: (view: View) => void;
  replace: (view: View) => void;
  reload: () => void;
  openPublish: () => void;
}) {
  const [busy, setBusy] = useState(false);
  // The setting being edited, kept while its sheet closes so the content does not vanish.
  const [editing, setEditing] = useState<RouteSection | null>(null);
  const [shown, setShown] = useState<RouteSection>("general");
  const [editSession, setEditSession] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pending = data.changes.find((change) => change.routeId === route.id);
  const status = gatewayStatus(data);
  const Access = accessMeta[route.access].icon;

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

  async function remove() {
    setBusy(true);
    try {
      await deleteAppRoute(route.id);
      toast.success(`已刪除 ${route.hostname}，套用後生效`);
      replace({ name: "overview" });
      reload();
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法刪除。"));
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  const section = (name: RouteSection) => `${viewPath({ name: "route", id: route.id })}/${name}`;
  return (
    <>
      <SubHeader back="應用路由" onBack={() => go({ name: "overview" })} title={route.name} />

      {/* What this route does, at a glance. */}
      <section
        aria-label="路由內容"
        className="mb-5 overflow-hidden rounded-3xl bg-card ring-1 ring-border/70"
      >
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
            className="flex w-full items-center gap-3 border-t border-warning/20 bg-warning-soft px-5 py-3 text-left text-sm text-warning"
          >
            <span className="min-w-0 flex-1">
              還沒生效：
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
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <SwitchRow
            id="route-enabled"
            title="啟用"
            checked={route.enabled}
            disabled={busy}
            onChange={(enabled) => void toggle(enabled)}
          />
        </div>
      </Group>

      <Group title="設定">
        <DrillList
          label="路由設定"
          onOpen={(href) => {
            const last = href.split("/").at(-1);
            if (last === "rules") return go({ name: "rules", id: route.id });
            setEditSession((current) => current + 1);
            setShown(last as RouteSection);
            setEditing(last as RouteSection);
          }}
          items={[
            {
              href: section("general"),
              icon: Tag,
              title: "名稱與網址",
              summary: `${route.name} · ${route.hostnameLabel}`,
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
              href: viewPath({ name: "rules", id: route.id }),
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
            {
              href: section("listing"),
              icon: Eye,
              title: "顯示在入口",
              summary: route.listed
                ? `${route.category} · 給 ${roleNames(route.directoryRoles, data.roles)}`
                : "不顯示",
            },
          ]}
        />
      </Group>

      <Group>
        <Button
          variant="ghost"
          className="w-full justify-start rounded-2xl px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setConfirmDelete(true)}
        >
          <Trash2 />
          刪除這條路由
        </Button>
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
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        destructive
        busy={busy}
        title={`刪除 ${route.hostname}？`}
        description="入口項目一併移除，套用後這個網址停止運作。"
        confirmLabel="刪除路由"
        onConfirm={() => void remove()}
      />
    </>
  );
}
