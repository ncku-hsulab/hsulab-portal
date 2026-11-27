import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Label–value rows on hairlines, edge to edge on phones; no frame of their own. */
export function FieldList({
  label,
  children,
  className,
}: {
  label?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <dl aria-label={label} className={cn("-mx-4 lg:mx-0", className)}>
      {children}
    </dl>
  );
}

/** One field: a quiet label beside its value, wrapping under it when narrow. */
export function FieldRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="relative flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border/70 first:before:hidden lg:px-0 lg:before:inset-x-0">
      <dt className="flex w-28 shrink-0 items-center gap-0.5 text-[13px] text-muted-foreground">
        {label}
      </dt>
      <dd className="flex min-w-0 flex-1 items-center justify-between gap-3 text-[15px]">
        {children}
      </dd>
    </div>
  );
}

/** A section title above a field list. */
export function FieldHeading({ children }: { children: ReactNode }) {
  return <h2 className="mt-8 mb-1 text-[15px] font-semibold first:mt-0">{children}</h2>;
}
