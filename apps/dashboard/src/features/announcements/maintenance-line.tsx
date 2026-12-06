import { Wrench } from "lucide-react";
import { formatRange } from "@ncku-hsulab/ui/lib/format";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { windowState } from "./meta";

/**
 * A maintenance window as one short line that never wraps (DESIGN.md §5–§6): the range with what
 * repeats left out (`12/7 21:00–01:00`), 「維護中」 in the warning colour while it is on, muted
 * once it is over.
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
      <Wrench
        className={cn("size-3.5 shrink-0", state === "upcoming" && "text-warning")}
        aria-hidden
      />
      <span className="sr-only">維護時間：</span>
      {state === "now" && <span>維護中</span>}
      {state === "over" && <span>已結束</span>}
      <span>{formatRange(window.start, window.end, { now: new Date(now) })}</span>
    </span>
  );
}
