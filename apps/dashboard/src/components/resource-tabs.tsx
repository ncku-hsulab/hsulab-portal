import { m, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";

export type ResourceTab<T extends string> = {
  value: T;
  label: ReactNode;
  /** Each tab is a URL: open in a new tab, copy, come back. */
  href: string;
  /** A count or dot after the label (e.g. pending requests). */
  badge?: ReactNode;
};

/**
 * A resource's or section's secondary nav (docs/CONSOLE-IA.md §3.3): a row of URL tabs under
 * the page header, scrolling sideways on phones. Render it outside the part that changes, so
 * switching tabs keeps the header and the row mounted and only the content below changes.
 *
 * - `onSelect(value)`: navigate with the section's own router; without it, the app's router
 *   opens `href`.
 */
export function ResourceTabs<T extends string>({
  label,
  tabs,
  value,
  onSelect,
  onPrefetch,
  className,
}: {
  /** Accessible name of the nav, e.g. 「機器頁面」. */
  label: string;
  tabs: ResourceTab<T>[];
  value: T;
  onSelect?: (value: T) => void;
  /** Hover or focus on a tab: warm its data so the switch shows no loading. */
  onPrefetch?: (value: T) => void;
  className?: string;
}) {
  const id = useId();
  const reduced = useReducedMotion();
  // A row wider than the screen keeps the current tab in view (sideways only, never the page).
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const row = list.current;
    const tab = row?.querySelector<HTMLElement>('[aria-current="page"]')?.parentElement;
    if (!row || !tab || row.scrollWidth <= row.clientWidth) return;
    const left =
      tab.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
    if (left < row.scrollLeft || left + tab.offsetWidth > row.scrollLeft + row.clientWidth)
      row.scrollTo({
        left: left - (row.clientWidth - tab.offsetWidth) / 2,
        behavior: reduced ? "auto" : "smooth",
      });
  }, [value, reduced]);
  return (
    <nav aria-label={label} className={cn("-mx-4 mb-6 sm:mx-0", className)}>
      <ul
        ref={list}
        className="no-scrollbar flex gap-1 overflow-x-auto border-b border-border px-2 sm:px-0"
      >
        {tabs.map((tab) => {
          const current = tab.value === value;
          return (
            <li key={tab.value} className="relative shrink-0">
              <AppLink
                href={tab.href}
                aria-current={current ? "page" : undefined}
                onNavigate={onSelect ? () => onSelect(tab.value) : undefined}
                onPointerEnter={() => onPrefetch?.(tab.value)}
                onFocus={() => onPrefetch?.(tab.value)}
                className={cn(
                  "inline-flex h-11 items-center gap-1.5 rounded-t-lg px-3 text-sm whitespace-nowrap transition-colors focus-visible:bg-muted focus-visible:outline-none",
                  current
                    ? "font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
                {tab.badge}
              </AppLink>
              {current && (
                <m.span
                  layoutId={`resource-tab-${id}`}
                  aria-hidden
                  className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary"
                  transition={
                    reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 42 }
                  }
                />
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** A small count after a tab label. */
export function TabCount({ value }: { value: number }) {
  if (value <= 0) return null;
  return (
    <span className="rounded-full bg-marker px-1.5 text-[11.5px] font-semibold text-foreground tabular-nums">
      {value}
    </span>
  );
}
