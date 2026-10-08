import { Activity, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getSyncOverview, refreshInventory } from "@/api/client";
import type { SyncJob } from "@/api/contract";
import { CardItem, FilterTabs } from "@/components/filter-tabs";
import {
  Card,
  DataState,
  EmptyState,
  Notice,
  PageHeader,
  RefreshButton,
} from "@/components/page-layout";
import { StatusBadge, type Tone } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { formatDate } from "@/lib/format-date";
import { errorMessage } from "@/lib/errors";
import { queryClient } from "@/lib/query-client";
import type { RoutePath } from "@/app/routes";

const syncLabels: Record<SyncJob["status"], string> = {
  queued: "排隊中",
  running: "執行中",
  succeeded: "完成",
  failed: "失敗",
};

function tone(status: SyncJob["status"]): Tone {
  if (status === "succeeded") return "good";
  if (status === "failed") return "bad";
  return "warn";
}

const failures: Record<string, string> = {
  authentication_failed: "憑證已失效，請更新伺服器的專用憑證。",
  permission_denied: "同步憑證缺少所需的權限。",
  provider_unavailable: "外部服務暫時無法連線；仍保留上次完整資料。",
  rate_limited: "外部服務要求稍後再試，工作將依冷卻時間重試。",
  invalid_provider_response: "外部回應格式不符，尚未覆寫原有資料。",
  account_mismatch: "組織或帳號設定不符，請確認來源。",
  not_configured: "尚未設定同步來源的專用憑證。",
  membership_review_required: "先前新增資格的結果不明，請由管理員核對；系統不會擅自認領既有資格。",
  desired_state_changed: "帳號或角色已變更，下一次同步將依最新設定處理。",
  lease_expired: "工作未在期限內完成，請重新更新。",
  limit_exceeded: "資料超過本次同步上限，請由管理員確認後再調整。",
};
const kinds = { zone: "網域", tunnel: "Tunnel", worker: "Worker" };
const states: Record<string, string> = {
  active: "啟用",
  healthy: "連線正常",
  degraded: "連線降級",
  down: "未連線",
  inactive: "未啟用",
  pending: "待處理",
  listed: "已列出",
};

/** Cached observations and durable work only; provider calls run outside the identity API. */
export function SyncPage({ goTo }: { goTo: (path: RoutePath) => void }) {
  const [resource, reload] = useResource(getSyncOverview, ["admin", "sync"]);
  const [tab, setTab] = useState<"github" | "cloudflare" | "history">("github");
  const [limit, setLimit] = useState(50);
  const [busy, setBusy] = useState<SyncJob["provider"] | null>(null);
  const active =
    resource.status === "ready" &&
    resource.value.jobs.some((job) => job.status === "queued" || job.status === "running");
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible")
        void queryClient.invalidateQueries({ queryKey: ["admin", "sync"], exact: true });
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [active]);
  async function update(provider: SyncJob["provider"]) {
    setBusy(provider);
    try {
      await refreshInventory(provider);
      toast.success("已排入更新工作。");
    } catch (error) {
      toast.error(errorMessage(error, "無法開始更新，請稍後再試。"));
    } finally {
      setBusy(null);
    }
  }
  return (
    <>
      <PageHeader title="同步中心" actions={<RefreshButton onClick={reload} />} />
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            {resource.value.sources.map((source) => (
              <Card key={source.provider}>
                <div className="flex items-start justify-between gap-3 p-5">
                  <div className="min-w-0">
                    <h2 className="font-semibold">
                      {source.provider === "github" ? "GitHub 成員與 Team" : "Cloudflare 資源"}
                    </h2>
                    <p className="mt-1 break-all text-xs text-muted-foreground">
                      {source.target ?? "尚未指定帳號"}
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {source.observedAt
                        ? `最後更新 ${formatDate(source.observedAt)}`
                        : "尚未取得資料"}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {resource.value.intervalMinutes > 0
                        ? `每 ${resource.value.intervalMinutes} 分鐘自動更新`
                        : "手動更新"}
                    </p>
                  </div>
                  <StatusBadge
                    label={
                      source.configured
                        ? source.mode === "membership"
                          ? "同步到 GitHub"
                          : "唯讀"
                        : "待設定"
                    }
                    tone={source.configured ? "good" : "warn"}
                  />
                </div>
                <div className="border-t border-border px-5 py-3">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      !source.configured ||
                      busy !== null ||
                      resource.value.jobs.some(
                        (job) =>
                          job.provider === source.provider &&
                          (job.status === "queued" || job.status === "running"),
                      )
                    }
                    onClick={() => void update(source.provider)}
                  >
                    <RefreshCw
                      className={busy === source.provider ? "size-4 animate-spin" : "size-4"}
                      aria-hidden
                    />
                    更新來源
                  </Button>
                  {!source.configured && (
                    <p className="mt-2 text-xs text-muted-foreground">請設定此來源的專用憑證。</p>
                  )}
                </div>
              </Card>
            ))}
          </div>
          <FilterTabs
            label="同步資料"
            value={tab}
            options={[
              { value: "github", label: "GitHub 名單" },
              { value: "cloudflare", label: "Cloudflare 資源" },
              { value: "history", label: "工作紀錄" },
            ]}
            onChange={(value) => {
              setTab(value);
              setLimit(50);
            }}
          />
          {tab === "github" && (
            <Notice tone="info">
              <div className="space-y-2">
                <p>
                  由本人綁定 GitHub 後，已開通的帳號會受邀加入組織。管理員加入 administrator
                  Team，一般成員不加 Team。邀請需本人接受；停用或解除綁定只撤除 Portal
                  新增的資格，保留原有成員及 Team。
                </p>
                <Button variant="outline" size="sm" onClick={() => goTo("/admin/users")}>
                  帳號與角色
                </Button>
              </div>
            </Notice>
          )}
          {tab === "github" &&
            resource.value.sources.find((source) => source.provider === "github")?.snapshot
              ?.membership &&
            (() => {
              const result = resource.value.sources.find((source) => source.provider === "github")!
                .snapshot!.membership!;
              return (
                <Notice tone={result.reviews ? "error" : "info"}>
                  上次同步：邀請 {result.invited} 人、加入 Team {result.addedTeams} 筆、撤除{" "}
                  {result.removed} 筆；{result.reviews} 筆需管理員確認。
                </Notice>
              );
            })()}
          {tab !== "history" &&
            (() => {
              const source = resource.value.sources.find((item) => item.provider === tab);
              const latest = resource.value.jobs.find((job) => job.provider === tab);
              const rows =
                tab === "github" ? source?.snapshot?.members : source?.snapshot?.resources;
              return (
                <>
                  {latest?.errorCode && (
                    <Notice tone="error">
                      {failures[latest.errorCode] ?? "更新尚未完成，請查看工作紀錄。"}
                    </Notice>
                  )}
                  {!source?.snapshot ? (
                    <EmptyState
                      icon={<Activity />}
                      title="尚未取得資料"
                      description={
                        source?.configured
                          ? "更新來源後，完整名單將顯示於此。"
                          : "完成專用憑證設定後即可更新。"
                      }
                    />
                  ) : rows?.length === 0 ? (
                    <EmptyState
                      icon={<Activity />}
                      title={tab === "github" ? "組織目前沒有成員" : "帳號目前沒有這些資源"}
                    />
                  ) : (
                    <>
                      <ul className="grid gap-2">
                        {rows?.slice(0, limit).map((row) => (
                          <CardItem key={"kind" in row ? `${row.kind}:${row.id}` : row.id}>
                            <article className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                              {"login" in row ? (
                                <div className="min-w-0">
                                  <a
                                    href={row.profileUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-semibold underline-offset-4 hover:underline"
                                  >
                                    {row.login}
                                  </a>
                                  <p className="mt-1 break-words text-sm text-muted-foreground">
                                    {row.teams.length ? row.teams.join(" · ") : "未加入 Team"}
                                  </p>
                                </div>
                              ) : (
                                <>
                                  <div className="min-w-0">
                                    <p className="text-xs text-muted-foreground">
                                      {kinds[row.kind]}
                                    </p>
                                    <h2 className="mt-1 break-all font-semibold">{row.name}</h2>
                                  </div>
                                  <span className="text-sm text-muted-foreground">
                                    {states[row.status] ?? row.status}
                                  </span>
                                </>
                              )}
                            </article>
                          </CardItem>
                        ))}
                      </ul>
                      {rows && rows.length > limit && (
                        <Button variant="outline" onClick={() => setLimit((value) => value + 50)}>
                          載入更多
                        </Button>
                      )}
                    </>
                  )}
                </>
              );
            })()}
          {tab === "history" &&
            (resource.value.jobs.length === 0 ? (
              <EmptyState
                icon={<Activity />}
                title="目前沒有同步工作"
                description="更新來源後，可在此查看最近 50 筆工作紀錄。"
              />
            ) : (
              <ul className="grid gap-2">
                {resource.value.jobs.map((job, index) => (
                  <CardItem key={job.id} index={index}>
                    <article className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
                          {job.provider}
                        </p>
                        <h2 className="mt-1 truncate font-semibold">{job.target}</h2>
                        {job.summary && (
                          <p className="mt-1 text-sm text-muted-foreground">{job.summary}</p>
                        )}
                        {job.errorCode && (
                          <p className="mt-1 text-sm text-muted-foreground">
                            {failures[job.errorCode] ?? "工作未完成"}
                          </p>
                        )}
                        <p className="mt-2 text-xs text-muted-foreground">
                          {formatDate(job.updatedAt)}
                        </p>
                      </div>
                      <StatusBadge label={syncLabels[job.status]} tone={tone(job.status)} />
                    </article>
                  </CardItem>
                ))}
              </ul>
            ))}
        </div>
      )}
    </>
  );
}
