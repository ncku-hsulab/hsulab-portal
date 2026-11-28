import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { inAppClick } from "./overview";
import { statusTabs, type StatusTab } from "./view-path";

/**
 * 服務 · 叢集 · 事件 as real links (each tab has its own URL, so it can be opened in a new
 * tab or shared); the pill slides between them unless motion is reduced.
 */
export function StatusTabs({
  value,
  admin,
  onChange,
}: {
  value: StatusTab;
  /** 叢集 is listed for administrators only. */
  admin: boolean;
  onChange: (tab: StatusTab) => void;
}) {
  const reduced = useReducedMotion();
  return (
    <nav aria-label="服務狀態分頁" className="mb-7">
      <ul className="flex gap-1">
        {statusTabs
          .filter((tab) => admin || tab.value !== "cluster")
          .map((tab) => {
            const current = tab.value === value;
            return (
              <li key={tab.value}>
                <a
                  href={tab.path}
                  aria-current={current ? "page" : undefined}
                  onClick={(event) => inAppClick(event, () => onChange(tab.value))}
                  className={cn(
                    "relative inline-flex h-9 items-center rounded-full px-4 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:h-10",
                    current
                      ? "font-medium text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {current && (
                    <motion.span
                      layoutId="status-tab"
                      className="absolute inset-0 rounded-full bg-primary"
                      transition={
                        reduced ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38 }
                      }
                    />
                  )}
                  <span className="relative">{tab.label}</span>
                </a>
              </li>
            );
          })}
      </ul>
    </nav>
  );
}
