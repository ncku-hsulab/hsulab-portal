import { Wrench } from "lucide-react";
import { formatRange } from "@ncku-hsulab/ui/lib/format";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { windowState } from "./meta";

/**
 * A maintenance window as one short line that never wraps (DESIGN.md §5–§6): the range with what
 * repeats left out (`12/7 21:00–01:00`), 「維護中」 in the warning colour while it is on, muted
 * once it is over. No icon: the category beside it already shows the wrench.
 */
export function MaintenanceLine({
  window,
  now,
  className,
}: {
  window: { start: string; end: string };
  now: number;
  className?: string;
}) {
  const state = windowState(window, now);
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 text-[13px] whitespace-nowrap tabular-nums",
        state === "now" ? "font-medium text-warning" : "text-muted-foreground",
        className,
      )}
    >
      <span className="sr-only">維護時間：</span>
      {state === "now" && <span>維護中</span>}
      {state === "over" && <span>已結束</span>}
      <span>{formatRange(window.start, window.end, { now: new Date(now) })}</span>
    </span>
  );
}

/**
 * The reader's maintenance window: the post's main fact, so it stands under the title as a strip
 * (the wrench, whether it is on, the range in the body's weight), tinted while it still matters
 * and muted once it is over.
 */
export function MaintenanceStrip({
  window,
  now,
  className,
}: {
  window: { start: string; end: string };
  now: number;
  className?: string;
}) {
  const state = windowState(window, now);
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-2xl px-4 py-3",
        state === "over" ? "bg-muted text-muted-foreground" : "bg-warning/12",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-xl",
          state === "over" ? "bg-background/60" : "bg-warning/18 text-warning",
        )}
      >
        <Wrench className="size-[18px]" />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-muted-foreground">
          {state === "now" ? "維護中" : state === "upcoming" ? "維護時間" : "維護已結束"}
        </span>
        <span className="block text-[16px] font-semibold tabular-nums">
          {formatRange(window.start, window.end, { now: new Date(now) })}
        </span>
      </span>
    </div>
  );
}
