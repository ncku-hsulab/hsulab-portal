import { ArrowUpRight, Eye, Globe2, Rocket, Server, Shield, Tag, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DrillList } from "@/components/drill-list";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { deleteAppRoute, updateAppRoute, type AppRoute, type AppRoutesOverview } from "../client";
import { viewPath, type RouteSection, type View } from "../lib/sub-path";
import {
  accessMeta,
  accessText,
  fieldLabel,
  Group,
  roleNames,
  routeErrorMessage,
  SubHeader,
  upstreamText,
} from "./shared";

function SwitchRow({
  id,
  title,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  title: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex min-h-16 cursor-pointer items-center gap-3 px-4 py-3">
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{title}</span>
        {hint && <span className="block text-[13px] text-muted-foreground">{hint}</span>}
      </span>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

/** One route: switches at hand, every setting one tap away on its own page. */
export function RouteView({
  data,
  route,
  go,
  replace,
  reload,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  go: (view: View) => void;
  replace: (view: View) => void;
  reload: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pending = data.changes.find((change) => change.routeId === route.id);

  async function toggle(change: { enabled: boolean } | { listed: boolean }) {
    if (busy) return;
    setBusy(true);
    try {
      await updateAppRoute(route.id, route.revision, change);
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
      toast.success(`已刪除 ${route.hostname}，發布後生效。`);
      replace({ name: "overview" });
      reload();
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法刪除。"));
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  const section = (name: RouteSection) =>
    viewPath({ name: "section", id: route.id, section: name });
  return (
    <>
      <SubHeader
        back="應用路由"
        onBack={() => go({ name: "overview" })}
        title={route.name}
        description={
          <a
            href={`https://${route.hostname}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono break-all text-foreground underline-offset-4 hover:underline"
          >
            {route.hostname}
            <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
          </a>
        }
      />
      <div className="-mt-2 mb-5 flex flex-wrap gap-1.5">
        <StatusBadge
          label={route.enabled ? "啟用" : "停用"}
          tone={route.enabled ? "good" : "neutral"}
        />
        <StatusBadge
          label={accessMeta[route.access].label}
          tone={route.access === "PUBLIC" ? "warn" : "neutral"}
        />
        {route.listed && <StatusBadge label="顯示在入口" />}
      </div>

      {pending && (
        <button
          type="button"
          onClick={() => go({ name: "publish" })}
          className="mb-5 flex w-full items-center gap-3 rounded-2xl bg-warning-soft px-4 py-3 text-left text-sm text-warning"
        >
          <Rocket className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            尚未發布：
            {pending.kind === "added"
              ? "新路由"
              : pending.fields.map((field) => fieldLabel[field] ?? field).join("、")}
          </span>
          <span className="shrink-0 font-medium">去發布</span>
        </button>
      )}

      <Group title="狀態" info="停用後 gateway 顯示「服務暫停中」，發布後生效。入口顯示立即生效。">
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          <SwitchRow
            id="route-enabled"
            title="啟用"
            checked={route.enabled}
            disabled={busy}
            onChange={(enabled) => void toggle({ enabled })}
          />
          <SwitchRow
            id="route-listed"
            title="顯示在入口"
            hint={route.listed ? roleNames(route.directoryRoles, data.roles) : undefined}
            checked={route.listed}
            disabled={busy}
            onChange={(listed) => void toggle({ listed })}
          />
        </div>
      </Group>

      <Group title="設定">
        <DrillList
          label="路由設定"
          onOpen={(href) =>
            go({ name: "section", id: route.id, section: href.split("/").at(-1) as RouteSection })
          }
          items={[
            {
              href: section("general"),
              icon: Tag,
              title: "名稱與網址",
              summary: `${route.name} · ${route.hostname}`,
            },
            {
              href: section("target"),
              icon: Server,
              title: "轉送到",
              summary: upstreamText(route),
            },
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
            {
              href: section("listing"),
              icon: route.listed ? Eye : Globe2,
              title: "入口顯示對象",
              summary: route.listed ? roleNames(route.directoryRoles, data.roles) : "不顯示",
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

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        destructive
        busy={busy}
        title={`刪除 ${route.hostname}？`}
        description="入口項目一併移除，發布後停止轉送。"
        confirmLabel="刪除"
        onConfirm={() => void remove()}
      />
    </>
  );
}
