import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { InfoTip } from "./info-tip";

/**
 * The top line of a section's sub-page (帳號安全 › Passkey): its own actions on the right. Any
 * explanation sits behind an ⓘ (docs/UI-PATTERNS.md §6), never as a paragraph. Renders nothing
 * when there is neither.
 */
export function TabIntro({
  children,
  actions,
  label = "這一頁",
  className,
}: {
  /** An explanation, shown behind the ⓘ. */
  children?: ReactNode;
  actions?: ReactNode;
  /** What the explanation is about, for the ⓘ's name. */
  label?: string;
  className?: string;
}) {
  if (!children && !actions) return null;
  return (
    <div className={cn("mb-4 flex min-h-10 items-center justify-between gap-3", className)}>
      <div className="min-w-0">{children && <InfoTip label={label}>{children}</InfoTip>}</div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
