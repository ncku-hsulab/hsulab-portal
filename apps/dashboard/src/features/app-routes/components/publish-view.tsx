import { ArrowRight, CheckCircle2, Server } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EditSheet } from "@/components/edit-sheet";
import { InfoTip } from "@/components/info-tip";
import { StatusBadge } from "@/components/status-badge";
import { formatDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { publishGateway, type AppRoutesOverview } from "../client";
import type { View } from "../lib/sub-path";
import { changeLabel, fieldLabel, fieldValue, Group, routeErrorMessage } from "./shared";

/** What applying would change and the routing service's health, reviewed in a sheet. */
export function PublishSheet({
  data,
  open,
  onOpenChange,
  go,
  reload,
}: {
  data: AppRoutesOverview;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  go: (view: View) => void;
  reload: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const latest = data.published?.version ?? null;
  const pending = data.changes.length + Number(data.upstreamPolicyChanged);
  const wanRoutes = data.routes.filter((route) => route.ingress === "WAN");
  const wanBlocked = wanRoutes.length > 0 && !data.wanConfigured;

  async function publish() {
    if (busy || wanBlocked) return;
    setBusy(true);
    try {
      await publishGateway(latest);
      toast.success("已發布，等待路由服務驗證並載入。");
      reload();
      onOpenChange(false);
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法套用。"));
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title="套用變更"
      description={
        latest ? `目前 v${latest} · ${formatDate(data.published!.publishedAt)}` : "尚未套用過"
      }
      info="路由服務只接受簽章過的設定；任何檢查失敗都會保留目前設定繼續運作。"
      submitLabel={pending ? `套用 ${pending} 項變更` : "沒有需要套用的變更"}
      busy={busy}
      disabled={!data.configured || pending === 0 || wanBlocked}
      onSubmit={() => void publish()}
    >
      {wanRoutes.length > 0 && (
        <Group title="WAN 入口">
          <output className="mb-3 block text-sm text-muted-foreground">
            {wanBlocked
              ? "WAN 入口尚未配置，暫時無法套用。可將路由改回內網／VPN，或先完成 WAN 入口配置。"
              : "以下網址需設定 DNS-only A 記錄，並確認 WAN 的 HTTPS 轉送已開放；此操作只套用路由設定。"}
          </output>
          {data.wanAddress && (
            <ul className="space-y-1 text-sm">
              {wanRoutes.map((route) => (
                <li key={route.id} className="break-words font-mono">
                  {route.hostname} → {data.wanAddress}
                </li>
              ))}
            </ul>
          )}
        </Group>
      )}
      {data.upstreamPolicyChanged && (
        <p className="mb-4 text-sm">
          目的地政策將改為：{data.allowAnyUpstream ? "直接指定 IP，不需登錄網段" : "僅限已核准網段"}
          。 本機、metadata、Kubernetes API、控制節點、入口 VIP、本代理與封鎖位址仍禁止；發布後由
          agent 驗證載入。
        </p>
      )}
      <Group title={pending ? `還沒生效的變更 · ${pending}` : "還沒生效的變更"}>
        {pending === 0 ? (
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-4 text-sm">
            <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden />
            已是最新
          </div>
        ) : (
          <ul className="grid gap-3">
            {data.changes.map((change) => {
              const route = data.routes.find((item) => item.id === change.routeId);
              return (
                <li
                  key={`${change.kind}:${change.routeId}`}
                  className="overflow-hidden rounded-2xl border border-border bg-card"
                >
                  <button
                    type="button"
                    disabled={!route}
                    onClick={() => {
                      if (!route) return;
                      onOpenChange(false);
                      go({ name: "route", id: route.id });
                    }}
                    className="flex w-full items-center gap-2 px-4 pt-3 text-left enabled:hover:underline"
                  >
                    <StatusBadge
                      label={changeLabel[change.kind]}
                      tone={
                        change.kind === "removed"
                          ? "bad"
                          : change.kind === "added"
                            ? "good"
                            : "neutral"
                      }
                    />
                    <span className="min-w-0 truncate font-mono text-sm">{change.hostname}</span>
                  </button>
                  <dl className="grid gap-1.5 px-4 pt-2 pb-3.5 text-[13px]">
                    {change.details.map((detail) => (
                      <div
                        key={detail.field}
                        className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2"
                      >
                        <dt className="text-muted-foreground">
                          {fieldLabel[detail.field] ?? detail.field}
                        </dt>
                        <dd className="flex min-w-0 flex-wrap items-center gap-1.5 break-all">
                          {change.kind === "changed" && (
                            <>
                              <span className="text-muted-foreground line-through decoration-muted-foreground/50">
                                {fieldValue(detail.field, detail.from)}
                              </span>
                              <ArrowRight
                                className="size-3.5 shrink-0 text-muted-foreground"
                                aria-label="改為"
                              />
                            </>
                          )}
                          <span
                            className={cn(
                              change.kind === "removed" && "text-muted-foreground line-through",
                            )}
                          >
                            {fieldValue(
                              detail.field,
                              change.kind === "removed" ? detail.from : detail.to,
                            )}
                          </span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </Group>

      <Group
        title="路由服務"
        info="負責實際轉送的服務（apps gateway）。這裡顯示它目前用的設定版本與萬用憑證期限。"
      >
        {data.gateways.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
            尚未連上
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {data.gateways.map((gateway) => (
              <li key={gateway.agentId} className="flex items-start gap-3.5 px-4 py-3.5">
                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                  <Server className="size-[18px]" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-sm">{gateway.agentId}</span>
                  <span className="mt-1.5 flex flex-wrap gap-1.5">
                    <StatusBadge
                      label={gateway.online ? "線上" : "離線"}
                      tone={gateway.online ? "good" : "warn"}
                    />
                    <StatusBadge
                      label={`套用 v${gateway.appliedVersion ?? "—"}`}
                      tone={gateway.appliedVersion === latest ? "good" : "warn"}
                    />
                    <StatusBadge
                      label={
                        gateway.certificateNotAfter
                          ? `憑證到 ${formatDate(gateway.certificateNotAfter)}`
                          : "萬用憑證尚未簽發"
                      }
                      tone={gateway.certificateNotAfter ? "good" : "warn"}
                    />
                  </span>
                  {gateway.lastError && (
                    <span className="mt-1.5 block text-xs break-words text-warning">
                      {gateway.lastError}
                    </span>
                  )}
                  <span className="mt-1 block text-xs text-muted-foreground">
                    最後回報 {formatDate(gateway.lastSeenAt)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Group>

      {!data.configured && (
        <p className="mb-4 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">
          伺服器尚未完成路由服務設定，無法套用
          <InfoTip label="路由服務設定" className="ml-1 text-warning">
            需要 APP_ROUTE_SUFFIX、簽章金鑰與 agent token。
          </InfoTip>
        </p>
      )}
    </EditSheet>
  );
}
