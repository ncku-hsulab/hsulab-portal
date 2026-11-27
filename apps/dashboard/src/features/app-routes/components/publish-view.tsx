import { ArrowRight, ChevronLeft, ChevronRight, Server } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DrillList } from "@/components/drill-list";
import { EditSheet } from "@/components/edit-sheet";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { publishGateway, routeErrors, type AppRoutesOverview } from "../client";
import { gatewayOnline, gatewayStatus } from "../lib/gateway-status";
import { changeLabel, fieldLabel, fieldValue, Group, routeErrorMessage } from "./shared";

/** Review the next action first; service diagnostics and field diffs live one level down. */
export function PublishSheet({
  data,
  open,
  onOpenChange,
  openRoute,
  reload,
}: {
  data: AppRoutesOverview;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens the page of the route with this id. */
  openRoute: (routeId: string) => void;
  reload: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setDetail(null);
  }
  const [publishError, setPublishError] = useState<string | null>(null);
  const latest = data.published?.version ?? null;
  const pending = data.changes.length + Number(data.upstreamPolicyChanged);
  const status = gatewayStatus(data);
  const selectedChange = data.changes.find(
    (change) => `${change.kind}:${change.routeId}` === detail,
  );
  const selectedRoute = data.routes.find((route) => route.id === selectedChange?.routeId);
  const wanRoutes = data.routes.filter((route) => route.ingress === "WAN");
  const wanBlocked = wanRoutes.length > 0 && !data.wanConfigured;

  async function publish() {
    if (detail !== null || busy || wanBlocked || data.othersPending) return;
    setBusy(true);
    setPublishError(null);
    try {
      await publishGateway(latest);
      toast.success("已送出，等待路由服務套用。");
      reload();
      onOpenChange(false);
    } catch (failure) {
      const message = routeErrorMessage(failure, "暫時無法套用。");
      setPublishError(message);
      toast.error(message);
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title={
        detail === "service"
          ? "服務詳情"
          : detail === "policy"
            ? "目的服務設定"
            : detail !== null
              ? "變更詳情"
              : pending
                ? "套用變更"
                : "路由狀態"
      }
      description={
        detail !== null
          ? selectedChange?.hostname
          : pending
            ? "變更已儲存，確認後按「套用」才會生效。"
            : status.hint
      }
      submitLabel={detail === null && pending ? `套用 ${pending} 項變更` : undefined}
      busy={busy}
      disabled={
        detail !== null || !data.configured || pending === 0 || wanBlocked || data.othersPending
      }
      onSubmit={() => void publish()}
    >
      {detail === null ? (
        <>
          <Group title="目前狀態">
            <output className="block" aria-live="polite">
              <StatusBadge
                label={pending && status.state === "applied" ? "服務已連線" : status.label}
                tone={status.tone}
              />
            </output>
          </Group>
          {data.othersPending && (
            <p className="mb-4 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">
              {routeErrors.others_pending}
            </p>
          )}
          {wanBlocked && (
            <p className="mb-4 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">
              外部入口尚未準備好，暫時無法套用。請先完成入口設定，或將路由改回內網／VPN。
            </p>
          )}
          {publishError && (
            <p role="alert" className="mb-4 text-sm text-warning">
              {publishError}
            </p>
          )}
          <Group title={pending ? `待套用 · ${pending}` : "待套用"}>
            {pending === 0 ? (
              <p className="text-sm text-muted-foreground">
                {status.state === "applying"
                  ? "已送出變更，等待服務完成套用。"
                  : "目前沒有新的變更需要套用。"}
              </p>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                {data.changes.map((change) => {
                  const route = data.routes.find((item) => item.id === change.routeId);
                  return (
                    <li key={`${change.kind}:${change.routeId}`}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setDetail(`${change.kind}:${change.routeId}`)}
                        className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {changeLabel[change.kind]}
                            {route ? ` · ${route.name}` : ""}
                          </span>
                          <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
                            {change.hostname}
                          </span>
                        </span>
                        <ChevronRight
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      </button>
                    </li>
                  );
                })}
                {data.upstreamPolicyChanged && (
                  <li>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setDetail("policy")}
                      className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
                    >
                      <span className="flex-1 text-sm font-medium">更新目的服務設定</span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    </button>
                  </li>
                )}
              </ul>
            )}
          </Group>
          <DrillList
            label="套用詳情"
            items={[
              {
                href: "#gateway-details",
                icon: Server,
                title: "服務詳情",
                summary: "查看設定與檢查結果",
              },
            ]}
            onOpen={() => {
              if (!busy) setDetail("service");
            }}
          />
        </>
      ) : (
        <>
          <Button
            type="button"
            variant="ghost"
            className="mb-4 h-11 rounded-full"
            onClick={() => setDetail(null)}
          >
            <ChevronLeft aria-hidden />
            返回
          </Button>
          {detail === "service" ? (
            <>
              <Group title="目前設定" info="路由服務只接受簽章過的設定；檢查失敗時保留目前設定。">
                <dl className="grid gap-2 text-sm">
                  <div>
                    <dt className="text-muted-foreground">發布版本</dt>
                    <dd>{latest === null ? "尚未發布" : `v${latest}`}</dd>
                  </div>
                  {data.published && (
                    <div>
                      <dt className="text-muted-foreground">發布時間</dt>
                      <dd>{formatDate(data.published.publishedAt)}</dd>
                    </div>
                  )}
                  {!data.configured && (
                    <div>
                      <dt className="text-muted-foreground">待完成設定</dt>
                      <dd>需要 APP_ROUTE_SUFFIX、簽章金鑰與 agent token。</dd>
                    </div>
                  )}
                </dl>
                {publishError && (
                  <p className="mt-3 text-sm break-words text-warning">{publishError}</p>
                )}
              </Group>
              {wanRoutes.length > 0 && (
                <Group title="WAN 入口">
                  <p className="mb-3 text-sm text-muted-foreground">
                    {wanBlocked
                      ? "WAN 入口尚未配置，無法套用。"
                      : "網址需設定 DNS-only A 記錄，並確認 WAN HTTPS 轉送已開放；套用只變更路由設定。"}
                  </p>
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
              <Group title="服務回報">
                {data.gateways.length === 0 ? (
                  <p className="text-sm text-muted-foreground">尚未收到回報</p>
                ) : (
                  <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
                    {data.gateways.map((gateway) => (
                      <li key={gateway.agentId} className="grid gap-2 px-4 py-3.5 text-sm">
                        <span className="break-all font-mono">{gateway.agentId}</span>
                        <StatusBadge
                          label={gatewayOnline(gateway) ? "線上" : "離線"}
                          tone={gatewayOnline(gateway) ? "good" : "neutral"}
                        />
                        <dl className="grid gap-2">
                          <div>
                            <dt className="text-muted-foreground">套用版本</dt>
                            <dd>
                              {gateway.appliedVersion === null
                                ? "尚未套用"
                                : `v${gateway.appliedVersion}`}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">憑證期限</dt>
                            <dd>
                              {gateway.certificateNotAfter
                                ? formatDate(gateway.certificateNotAfter)
                                : "尚未簽發"}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">最後回報</dt>
                            <dd>{formatDate(gateway.lastSeenAt)}</dd>
                          </div>
                          {gateway.lastError && (
                            <div>
                              <dt className="text-muted-foreground">檢查結果</dt>
                              <dd className="break-words text-warning">{gateway.lastError}</dd>
                            </div>
                          )}
                        </dl>
                      </li>
                    ))}
                  </ul>
                )}
              </Group>
            </>
          ) : detail === "policy" ? (
            <p className="text-sm">
              目的地政策將改為：
              {data.allowAnyUpstream ? "直接指定 IP，不需登錄網段" : "僅限已核准網段"}。
              本機、metadata、Kubernetes API、控制節點、入口 VIP、本代理與封鎖位址仍禁止；套用後由
              agent 驗證載入。
            </p>
          ) : selectedChange ? (
            <>
              <Group title={changeLabel[selectedChange.kind]}>
                <dl className="grid gap-3 text-sm">
                  {selectedChange.details.map((item) => (
                    <div key={item.field}>
                      <dt className="mb-1 text-muted-foreground">
                        {fieldLabel[item.field] ?? item.field}
                      </dt>
                      <dd className="flex min-w-0 flex-wrap items-center gap-1.5 break-all">
                        {selectedChange.kind === "changed" && (
                          <>
                            <span className="text-muted-foreground line-through">
                              {fieldValue(item.field, item.from)}
                            </span>
                            <ArrowRight
                              className="size-3.5 shrink-0 text-muted-foreground"
                              aria-label="改為"
                            />
                          </>
                        )}
                        <span
                          className={cn(
                            selectedChange.kind === "removed" &&
                              "text-muted-foreground line-through",
                          )}
                        >
                          {fieldValue(
                            item.field,
                            selectedChange.kind === "removed" ? item.from : item.to,
                          )}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </Group>
              {selectedRoute && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 rounded-full"
                  onClick={() => {
                    onOpenChange(false);
                    openRoute(selectedRoute.id);
                  }}
                >
                  編輯這個服務
                </Button>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">這項變更已更新，請返回確認目前狀態。</p>
          )}
        </>
      )}
    </EditSheet>
  );
}
