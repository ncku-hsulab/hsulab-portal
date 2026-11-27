import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import type { SyncJob, SyncOverview } from "@/api/contract";
import { formatShortDate } from "@/lib/format-date";
import { describeFailure, type SyncTone } from "./model";
import { StatusText } from "./status-text";

/** A closed-by-default section for things looked at now and then. */
function Disclosure({
  title,
  count,
  children,
}: {
  title: string;
  count: string;
  children: ReactNode;
}) {
  return (
    <details className="group">
      <summary className="-mx-2 flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-2 text-[15px] font-medium transition-colors hover:bg-foreground/[0.035] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <ChevronRight
          className="size-4 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
          aria-hidden
        />
        {title}
        <span className="text-[13px] font-normal text-muted-foreground">{count}</span>
      </summary>
      <div className="pt-1 pb-2">{children}</div>
    </details>
  );
}

const row =
  "relative flex items-start justify-between gap-3 px-4 py-2.5 before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border/70 sm:px-0 sm:before:inset-x-0 first:before:hidden";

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

export function SyncDetails({ overview }: { overview: SyncOverview }) {
  const cloudflare = overview.sources.find((source) => source.provider === "cloudflare");
  const resources = cloudflare?.snapshot?.resources ?? [];
  return (
    <div className="mt-10 grid gap-1">
      {cloudflare?.configured && (
        <Disclosure
          title="Cloudflare 資源"
          count={cloudflare.snapshot ? `${resources.length} 項` : "尚未同步"}
        >
          {resources.length === 0 ? (
            <p className="py-2 text-[13px] text-muted-foreground">
              {cloudflare.snapshot ? "帳號目前沒有網域、Tunnel 或 Worker。" : "更新後會列在這裡。"}
            </p>
          ) : (
            <ul aria-label="Cloudflare 資源" className="-mx-4 sm:mx-0">
              {resources.map((item) => {
                const [label, tone] = resourceStates[item.status] ?? [item.status, "quiet"];
                return (
                  <li key={`${item.kind}:${item.id}`} className={row}>
                    <span className="min-w-0">
                      <span className="block truncate text-[14px]">{item.name}</span>
                      <span className="text-[12.5px] text-muted-foreground">
                        {kinds[item.kind]}
                      </span>
                    </span>
                    <StatusText label={label} tone={tone} />
                  </li>
                );
              })}
            </ul>
          )}
        </Disclosure>
      )}
      <Disclosure
        title="工作紀錄"
        count={overview.jobs.length ? `最近 ${overview.jobs.length} 筆` : "沒有紀錄"}
      >
        {overview.jobs.length === 0 ? (
          <p className="py-2 text-[13px] text-muted-foreground">更新來源後會列在這裡。</p>
        ) : (
          <ul aria-label="同步工作紀錄" className="-mx-4 sm:mx-0">
            {overview.jobs.map((job) => {
              const [label, tone] = jobStates[job.status];
              return (
                <li key={job.id} className={row}>
                  <span className="min-w-0">
                    <span className="block text-[14px]">
                      {job.provider === "github" ? "GitHub" : "Cloudflare"}
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatShortDate(job.updatedAt)}
                      </span>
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
        )}
      </Disclosure>
    </div>
  );
}
