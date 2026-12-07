import { useContentSwap } from "@ncku-hsulab/ui/loading";
import { Section, Row } from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { StateDot } from "./charts";
import { loadIncidents } from "./client";
import { byDay, clockText, durationText, incidentTotals } from "./model";

const REFRESH_MS = 60_000;

type Incident = {
  start: string;
  end: string | null;
  seconds: number;
  serviceId?: string;
  serviceName?: string;
};

/** How incidents are derived: behind the summary's ⓘ. */
function incidentInfo(stepSeconds: number) {
  const minutes = Math.round(stepSeconds / 60);
  return `依每 ${minutes} 分鐘內最差的一次檢查推算，誤差約 ${minutes} 分鐘；單次檢查失敗也算一次中斷，沒有資料的期間不算。`;
}

/** The last 30 days in a few rows: how many, how long, how many still down. */
export function IncidentSummary({
  incidents,
  stepSeconds,
  footnote,
}: {
  incidents: readonly Incident[];
  stepSeconds: number;
  footnote?: string;
}) {
  const totals = incidentTotals(incidents);
  return (
    <Section caption="過去 30 天" info={incidentInfo(stepSeconds)} footer={footnote}>
      <Row label="中斷" value={totals.count ? `${totals.count} 次` : "沒有"} />
      {totals.count > 0 && <Row label="合計" value={`約 ${durationText(totals.seconds)}`} />}
      {totals.ongoing > 0 && <Row label="仍在中斷" value={`${totals.ongoing} 個`} tone="bad" />}
    </Section>
  );
}

/** Newest first, one group per day; with service names the rows open the service. */
export function IncidentList({
  incidents,
  onOpen,
}: {
  incidents: readonly Incident[];
  onOpen?: (id: string) => void;
}) {
  if (incidents.length === 0) return null;
  return byDay(incidents).map(({ day, items }) => (
    <Section key={day} caption={day}>
      {items.map((incident) => {
        const ongoing = incident.end === null;
        const when = `${clockText(incident.start)}${
          ongoing ? " 起，仍在中斷" : ` – ${formatEnd(incident.start, incident.end!)}`
        }`;
        const id = incident.serviceId;
        return (
          <Row
            key={`${id ?? ""}:${incident.start}`}
            leading={
              incident.serviceName ? (
                <span className="grid size-8 place-items-center">
                  <StateDot tone={ongoing ? "bad" : "warn"} />
                </span>
              ) : undefined
            }
            label={incident.serviceName ?? when}
            detail={incident.serviceName ? when : undefined}
            value={`約 ${durationText(incident.seconds)}`}
            tone={ongoing ? "bad" : "default"}
            href={id && onOpen ? `/status/${encodeURIComponent(id)}` : undefined}
            onNavigate={id && onOpen ? () => onOpen(id) : undefined}
          />
        );
      })}
    </Section>
  ));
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
  const swap = useContentSwap(resource.status === "loading");
  if (resource.status !== "ready" || swap.hold)
    return (
      <PageState
        status={swap.hold ? "loading" : resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="two-line" rows={4} />}
      />
    );
  const log = resource.value;
  return (
    <div className={swap.fade}>
      <IncidentSummary
        incidents={log.incidents}
        stepSeconds={log.stepSeconds}
        footnote={log.truncated ? `只列出最近 ${log.incidents.length} 次。` : undefined}
      />
      <IncidentList incidents={log.incidents} onOpen={onOpen} />
    </div>
  );
}
