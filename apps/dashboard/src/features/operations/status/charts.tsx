import { cn } from "@/lib/utils";
import { chartCeiling, latencyText, slotLabel, slotTone, type Tone } from "./model";

export const toneFill: Record<Tone, string> = {
  good: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
  none: "bg-muted",
};
export const toneDot: Record<Tone, string> = {
  good: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
  none: "bg-muted-foreground/40",
};
export const toneText: Record<Tone, string> = {
  good: "text-success",
  warn: "text-warning",
  bad: "text-destructive",
  none: "text-muted-foreground",
};

export function StateDot({ tone, className }: { tone: Tone; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", toneDot[tone], className)}
    />
  );
}

/**
 * 30 days in slim slots, oldest on the left. In a list row it is decoration (the row says
 * the uptime in words); on the detail page each slot names its window.
 */
export function HistoryStrip({
  history,
  end,
  stepSeconds,
  labelled = false,
  className,
}: {
  history: readonly (number | null)[];
  end: string;
  stepSeconds: number;
  labelled?: boolean;
  className?: string;
}) {
  const last = Date.parse(end);
  return (
    <div
      className={cn("flex items-stretch gap-[2px]", className)}
      {...(labelled ? { role: "list", "aria-label": "30 天可用率" } : { "aria-hidden": true })}
    >
      {history.map((value, index) => {
        const slotEnd = new Date(last - (history.length - 1 - index) * stepSeconds * 1000);
        return (
          <span
            key={index}
            role={labelled ? "listitem" : undefined}
            title={labelled ? slotLabel(value, slotEnd, stepSeconds) : undefined}
            aria-label={labelled ? slotLabel(value, slotEnd, stepSeconds) : undefined}
            className={cn("min-w-0 flex-1 rounded-[2px]", toneFill[slotTone(value)])}
          />
        );
      })}
    </div>
  );
}

/** Average response time per 15 minutes over 24 hours, as a plain line; gaps stay gaps. */
export function LatencyChart({
  points,
}: {
  points: readonly { time: string; ms: number | null }[];
}) {
  const width = 600;
  const height = 160;
  const values = points.map((point) => point.ms);
  const known = values.filter((value): value is number => value !== null);
  const ceiling = chartCeiling(values);
  const x = (index: number) => (points.length < 2 ? 0 : (index / (points.length - 1)) * width);
  const y = (ms: number) => height - (ms / ceiling) * height;
  let path = "";
  let pen = false;
  values.forEach((value, index) => {
    if (value === null) {
      pen = false;
      return;
    }
    path += `${pen ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`;
    pen = true;
  });
  const average = known.length
    ? Math.round(known.reduce((sum, value) => sum + value, 0) / known.length)
    : null;
  const highest = known.length ? Math.max(...known) : null;
  return (
    <figure className="m-0">
      <div className="relative">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="h-36 w-full overflow-visible text-foreground sm:h-40"
          aria-hidden
        >
          {[0.5, 1].map((share) => (
            <line
              key={share}
              x1={0}
              x2={width}
              y1={height - share * height}
              y2={height - share * height}
              className="stroke-border"
              strokeDasharray="3 5"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <line
            x1={0}
            x2={width}
            y1={height}
            y2={height}
            className="stroke-border"
            vectorEffect="non-scaling-stroke"
          />
          {path && (
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.75}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <span className="pointer-events-none absolute top-0 right-0 -translate-y-1/2 bg-background pl-1.5 text-[11px] text-muted-foreground tabular-nums">
          {latencyText(ceiling)}
        </span>
      </div>
      <figcaption className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
        <span className="sr-only">
          {known.length
            ? `過去 24 小時平均 ${latencyText(average)}，最高 ${latencyText(highest)}`
            : "過去 24 小時沒有回應時間資料"}
        </span>
        <span>24 小時前</span>
        <span>現在</span>
      </figcaption>
    </figure>
  );
}
