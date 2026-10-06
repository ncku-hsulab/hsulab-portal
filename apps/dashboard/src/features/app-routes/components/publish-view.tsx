import { ArrowRight, CheckCircle2, Loader2, Rocket, Server } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InfoTip } from "@/components/info-tip";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { publishGateway, type AppRoutesOverview } from "../client";
import type { View } from "../lib/sub-path";
import { changeLabel, fieldLabel, fieldValue, Group, routeErrorMessage, SubHeader } from "./shared";

/** What publishing would change, the gateway's health, and the publish action. */
export function PublishView({
  data,
  back,
  go,
  reload,
}: {
  data: AppRoutesOverview;
  back: () => void;
  go: (view: View) => void;
  reload: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const latest = data.published?.version ?? null;

  async function publish() {
    if (busy) return;
    setBusy(true);
    try {
      const version = await publishGateway(latest);
      toast.success(`已發布 v${version}`);
      reload();
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法發布。"));
      reload();
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <>
      <SubHeader
        back="應用路由"
        onBack={back}
        title="發布"
        description={
          latest ? `目前 v${latest} · ${formatDate(data.published!.publishedAt)}` : "尚未發布"
        }
        info="gateway 只接受簽章過的版本；任何檢查失敗都會保留目前版本繼續服務。"
      />

      <Group title={data.changes.length ? `待發布的變更 · ${data.changes.length}` : "待發布的變更"}>
        {data.changes.length === 0 ? (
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
                    onClick={() => route && go({ name: "route", id: route.id })}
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

      <Group title="gateway" info="部署 apps-gateway 後，這裡顯示它套用的版本與萬用憑證期限。">
        {data.gateways.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
            尚未回報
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
          伺服器尚未設定 gateway，無法發布
          <InfoTip label="gateway 設定" className="ml-1 text-warning">
            需要 APP_ROUTE_SUFFIX、簽章金鑰與 agent token。
          </InfoTip>
        </p>
      )}
      <div className="sticky bottom-0 z-20 -mx-4 -mb-6 bg-background/90 px-4 py-3 backdrop-blur lg:mx-0 lg:-mb-9 lg:px-0">
        <Button
          className="h-12 w-full rounded-full text-[15px]"
          disabled={!data.configured || data.changes.length === 0 || busy}
          onClick={() => setConfirm(true)}
        >
          {busy ? <Loader2 className="animate-spin" /> : <Rocket />}
          {data.changes.length ? `發布 v${(latest ?? 0) + 1}` : "沒有需要發布的變更"}
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        busy={busy}
        title={`發布 v${(latest ?? 0) + 1}？`}
        description={`套用 ${data.changes.length} 項變更。`}
        confirmLabel="發布"
        onConfirm={() => void publish()}
      />
    </>
  );
}
