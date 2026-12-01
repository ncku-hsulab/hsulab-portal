import type { SyncJob, SyncOverview } from "@/api/contract";
import { ListToolbar } from "@/components/list-toolbar";
import { StatusText } from "@/components/status-text";
import { formatShortDate } from "@/lib/format-date";
import {
  describeFailure,
  filterJobs,
  filterResources,
  type SyncQuery,
  type SyncTone,
} from "./model";

const row =
  "relative flex items-start justify-between gap-3 px-4 py-3 before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border/70 sm:px-0 sm:before:inset-x-0 first:before:hidden";
const empty = "py-10 text-center text-sm text-muted-foreground";

const kinds = { zone: "網域", tunnel: "Tunnel", worker: "Worker" };
const resourceStates: Record<string, [string, SyncTone]> = {
  active: ["啟用", "good"],
  healthy: ["連線正常", "good"],
  degraded: ["連線降級", "warn"],
  down: ["未連線", "bad"],
  inactive: ["未啟用", "quiet"],
  pending: ["待處理", "pending"],
  listed: ["已列出", "quiet"],
};
const jobStates: Record<SyncJob["status"], [string, SyncTone]> = {
  queued: ["排隊中", "pending"],
  running: ["執行中", "pending"],
  succeeded: ["完成", "good"],
  failed: ["失敗", "bad"],
};

/** The zones, tunnels and workers the Cloudflare account had at the last sync. */
export function CloudflareResources({
  source,
  query,
  onQuery,
}: {
  source: SyncOverview["sources"][number];
  query: SyncQuery;
  onQuery: (patch: Partial<SyncQuery>) => void;
}) {
  const resources = source.snapshot?.resources ?? [];
  const shown = filterResources(resources, query);
  if (!source.configured) return <p className={empty}>設定 Cloudflare 憑證後，資源會列在這裡。</p>;
  if (resources.length === 0)
    return (
      <p className={empty}>
        {source.snapshot ? "帳號目前沒有網域、Tunnel 或 Worker。" : "更新後會列在這裡。"}
      </p>
    );
  return (
    <>
      <ListToolbar
        search={{ value: query.q, onChange: (q) => onQuery({ q }), placeholder: "搜尋資源名稱" }}
        filters={[
          {
            label: "種類",
            value: query.kind,
            onChange: (kind) => onQuery({ kind }),
            options: [
              { value: "all", label: "全部" },
              ...(["zone", "tunnel", "worker"] as const).map((kind) => ({
                value: kind,
                label: `${kinds[kind]} ${resources.filter((item) => item.kind === kind).length}`,
              })),
            ],
          },
        ]}
      />
      {shown.length === 0 && <p className={empty}>沒有符合的資源。</p>}
      <ul aria-label="Cloudflare 資源" className="-mx-4 sm:mx-0">
        {shown.map((item) => {
          const [label, tone] = resourceStates[item.status] ?? [item.status, "quiet"];
          return (
            <li key={`${item.kind}:${item.id}`} className={row}>
              <span className="min-w-0">
                <span className="block truncate text-[15px]">{item.name}</span>
                <span className="text-[12.5px] text-muted-foreground">{kinds[item.kind]}</span>
              </span>
              <StatusText label={label} tone={tone} />
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Recent runs of every source, newest first. */
export function SyncHistory({
  jobs,
  query,
  onQuery,
}: {
  jobs: SyncJob[];
  query: SyncQuery;
  onQuery: (patch: Partial<SyncQuery>) => void;
}) {
  if (jobs.length === 0) return <p className={empty}>更新來源後，工作紀錄會列在這裡。</p>;
  const shown = filterJobs(jobs, query);
  const failed = jobs.filter((job) => job.status === "failed").length;
  return (
    <>
      <ListToolbar
        filters={[
          {
            label: "來源",
            value: query.provider,
            onChange: (provider) => onQuery({ provider }),
            options: [
              { value: "all", label: "所有來源" },
              { value: "github", label: "GitHub" },
              { value: "cloudflare", label: "Cloudflare" },
            ],
          },
          {
            label: "結果",
            value: query.status,
            onChange: (status) => onQuery({ status }),
            options: [
              { value: "all", label: "所有結果" },
              { value: "failed", label: failed ? `失敗 ${failed}` : "失敗" },
              { value: "active", label: "進行中" },
              { value: "succeeded", label: "完成" },
            ],
          },
        ]}
      />
      {shown.length === 0 && <p className={empty}>沒有符合的工作。</p>}
      <ul aria-label="同步工作紀錄" className="-mx-4 sm:mx-0">
        {shown.map((job) => {
          const [label, tone] = jobStates[job.status];
          return (
            <li key={job.id} className={row}>
              <span className="min-w-0">
                <span className="block text-[15px]">
                  {job.provider === "github" ? "GitHub" : "Cloudflare"}
                  <span className="text-muted-foreground"> · {formatShortDate(job.updatedAt)}</span>
                </span>
                {(job.errorCode || job.summary) && (
                  <span className="block text-[12.5px] text-pretty text-muted-foreground">
                    {job.errorCode ? describeFailure(job.errorCode) : job.summary}
                  </span>
                )}
              </span>
              <StatusText label={label} tone={tone} />
            </li>
          );
        })}
      </ul>
    </>
  );
}
