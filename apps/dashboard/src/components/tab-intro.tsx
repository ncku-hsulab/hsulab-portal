import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The first line of a section tab (帳號安全 › Passkey): what the tab is for, and its own actions
 * on the right. The section's PageHeader above stays the same for every tab, so per-tab actions
 * live here instead of in the header.
 */
export function TabIntro({
  children,
  actions,
  className,
}: {
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-5 flex flex-wrap items-center gap-x-4 gap-y-3", className)}>
      <div className="min-w-0 flex-1 basis-64 text-sm text-pretty text-muted-foreground">
        {children}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
