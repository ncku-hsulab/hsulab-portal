import { InfoTip } from "@/components/info-tip";
import { DataState } from "@/components/page-layout";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { StateDot } from "./charts";
import { loadIncidents } from "./client";
import { byDay, clockText, durationText, incidentTotals } from "./model";
import { inAppClick } from "./overview";

const REFRESH_MS = 60_000;

type Incident = {
  start: string;
  end: string | null;
  seconds: number;
  serviceId?: string;
  serviceName?: string;
};

/** "依每 5 分鐘…": how incidents are derived, under every incident list. */
export function IncidentNote({ stepSeconds }: { stepSeconds: number }) {
  const minutes = Math.round(stepSeconds / 60);
  return (
    <p className="mt-5 inline-flex items-center gap-1 text-[12px] text-muted-foreground">
      每 {minutes} 分鐘推算一次
      <InfoTip label="中斷紀錄">
        依每 {minutes} 分鐘內最差的一次檢查推算，時間誤差約 {minutes}{" "}
        分鐘；單次檢查失敗也算一次中斷，沒有資料的期間不算。
      </InfoTip>
    </p>
  );
}

/** Totals in one line: "過去 30 天 3 次中斷，合計約 25 分鐘". */
export function IncidentSummary({ incidents }: { incidents: readonly Incident[] }) {
  const totals = incidentTotals(incidents);
  if (totals.count === 0) return <p className="text-[15px]">過去 30 天沒有中斷。</p>;
  return (
    <p className="text-[15px]">
      過去 30 天 <span className="font-medium tabular-nums">{totals.count}</span> 次中斷，合計約{" "}
      <span className="font-medium tabular-nums">{durationText(totals.seconds)}</span>
      {totals.ongoing > 0 && (
        <span className="text-destructive">，{totals.ongoing} 個仍在中斷</span>
      )}
    </p>
  );
}

/** Newest first under a heading per day; with service names the names open the service. */
export function IncidentList({
  incidents,
  onOpen,
}: {
  incidents: readonly Incident[];
  onOpen?: (id: string) => void;
}) {
  if (incidents.length === 0) return null;
  return (
    <div className="mt-6 grid gap-6">
      {byDay(incidents).map(({ day, items }) => (
        <section key={day} aria-label={day}>
          <h3 className="mb-1 text-[12px] font-medium text-muted-foreground">{day}</h3>
          <ul className="-mx-4 grid sm:mx-0">
            {items.map((incident) => {
              const ongoing = incident.end === null;
              const when = (
                <span
                  className={cn(
                    "tabular-nums",
                    ongoing ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {clockText(incident.start)}
                  {ongoing ? " 起，仍在中斷" : ` – ${formatEnd(incident.start, incident.end!)}`}
                </span>
              );
              const body = (
                <>
                  <span className="flex min-w-0 items-center gap-2.5">
                    {incident.serviceName && <StateDot tone={ongoing ? "bad" : "warn"} />}
                    <span className="min-w-0 flex-1 truncate text-[14px]">
                      {incident.serviceName ?? when}
                    </span>
                    <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
                      約 {durationText(incident.seconds)}
                    </span>
                  </span>
                  {incident.serviceName && (
                    <span className="mt-0.5 block pl-[18px] text-[13px]">{when}</span>
                  )}
                </>
              );
              const id = incident.serviceId;
              return (
                <li key={`${id ?? ""}:${incident.start}`}>
                  {id && onOpen ? (
                    <a
                      href={`/status/${encodeURIComponent(id)}`}
                      onClick={(event) => inAppClick(event, () => onOpen(id))}
                      className="block px-4 py-2.5 transition-colors hover:bg-foreground/[0.035] focus-visible:bg-foreground/[0.035] focus-visible:outline-none sm:-mx-3 sm:rounded-xl sm:px-3"
                    >
                      {body}
                    </a>
                  ) : (
                    <div className="px-4 py-2 sm:px-0">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The end as a time, or with its date when it fell on a later day. */
function formatEnd(start: string, end: string): string {
  return new Date(start).toDateString() === new Date(end).toDateString()
    ? clockText(end)
    : formatShortDate(end);
}

/** 事件: every service's outages and recoveries in the last 30 days. */
export function IncidentsView({ onOpen }: { onOpen: (id: string) => void }) {
  const [resource, reload] = useResource(
    loadIncidents,
    ["status", "incidents"],
    true,
    false,
    REFRESH_MS,
  );
  if (resource.status !== "ready")
    return (
      <DataState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
      />
    );
  const log = resource.value;
  return (
    <>
      <IncidentSummary incidents={log.incidents} />
      <IncidentList incidents={log.incidents} onOpen={onOpen} />
      {log.truncated && (
        <p className="mt-4 text-[13px] text-muted-foreground">
          只列出最近 {log.incidents.length} 次，較早的未顯示。
        </p>
      )}
      <IncidentNote stepSeconds={log.stepSeconds} />
    </>
  );
}
