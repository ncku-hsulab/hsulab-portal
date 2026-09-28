import { cn } from "@/lib/utils";

/** The lab's round "H" mark with the lime dot, as on the website. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-[13px] font-bold text-primary-foreground",
        className,
      )}
    >
      H
      <span className="absolute right-1 bottom-1 size-1.5 rounded-full bg-marker" />
    </span>
  );
}

export function BrandLockup({ className }: { className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <BrandMark />
      <span className="min-w-0 leading-none">
        <span className="block text-[15px] font-bold tracking-[0.08em]">HSULAB</span>
        <span className="mt-1 block text-[11px] text-muted-foreground">單一入口</span>
      </span>
    </span>
  );
}
