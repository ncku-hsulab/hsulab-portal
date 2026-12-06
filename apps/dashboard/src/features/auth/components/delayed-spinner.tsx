import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";

/**
 * A button's spinner on sign-in and ceremony screens (DESIGN.md §6.1): only when `busy` lasts
 * past 300 ms, then for at least 300 ms, so a fast request never flashes it. Until then the
 * button keeps its own icon (`fallback`), or nothing.
 */
export function DelayedSpinner({
  busy,
  fallback = null,
  className,
}: {
  busy: boolean;
  fallback?: ReactNode;
  className?: string;
}) {
  return useDelayedPending(busy) ? (
    <Loader2 aria-hidden className={cn("animate-spin motion-reduce:animate-none", className)} />
  ) : (
    fallback
  );
}
