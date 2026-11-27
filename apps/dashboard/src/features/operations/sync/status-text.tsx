import { cn } from "@/lib/utils";
import type { SyncTone } from "./model";

const text: Record<SyncTone, string> = {
  good: "text-success",
  pending: "text-foreground",
  warn: "text-warning",
  bad: "text-destructive",
  quiet: "text-muted-foreground",
};
const dot: Record<SyncTone, string> = {
  good: "bg-success",
  pending: "bg-primary",
  warn: "bg-warning",
  bad: "bg-destructive",
  quiet: "bg-muted-foreground/40",
};

/** A coloured dot and a word; the word carries the meaning, the colour only repeats it. */
export function StatusText({
  label,
  tone,
  className,
}: {
  label: string;
  tone: SyncTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap",
        text[tone],
        className,
      )}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", dot[tone])} aria-hidden />
      {label}
    </span>
  );
}
