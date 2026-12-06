import { cn } from "@ncku-hsulab/ui/lib/utils";

/** Approved H015-01 mark, exported from the website's geometric source. */
export function BrandMark({
  className,
  tone = "light",
}: {
  className?: string;
  tone?: "light" | "dark";
}) {
  return (
    <img
      src={`/hsulab-mark-${tone}.svg`}
      alt=""
      aria-hidden="true"
      className={cn("block size-8 shrink-0 object-contain", className)}
    />
  );
}

export function BrandLockup({ className }: { className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <BrandMark />
      <span data-brand-text className="min-w-0 leading-none">
        <span className="block font-brand text-[24px] font-extrabold tracking-[0.035em]">
          HSULAB
        </span>
        <span className="mt-1 block text-[11px] text-muted-foreground">單一入口</span>
      </span>
    </span>
  );
}
