import { ChevronRight, type LucideIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { MouseEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type DrillItem = {
  href: string;
  icon: LucideIcon;
  title: string;
  /** A short state such as "已啟用" or "2 把"; the details live on the next page. */
  summary?: ReactNode;
  tone?: "default" | "good" | "muted";
  /** A `data-tour` anchor for the guided tour. */
  tour?: string;
};

/**
 * A list of sections, each opening its own page. Keeps a page to one line per topic and
 * moves the detail one level down, which suits phones.
 */
export function DrillList({
  items,
  onOpen,
  label,
}: {
  items: DrillItem[];
  onOpen: (href: string) => void;
  label?: string;
}) {
  const reduced = useReducedMotion();
  function open(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    onOpen(href);
  }
  return (
    <ul
      aria-label={label}
      className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card"
    >
      {items.map((item, index) => {
        const Icon = item.icon;
        return (
          <motion.li
            key={item.href}
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, delay: index * 0.035, ease: [0.22, 1, 0.36, 1] }}
          >
            <a
              href={item.href}
              onClick={(event) => open(event, item.href)}
              data-tour={item.tour}
              className="group flex min-h-16 items-center gap-3.5 px-4 py-3 transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-foreground/80">
                <Icon className="size-[18px]" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">{item.title}</span>
                {item.summary !== undefined && (
                  <span
                    className={cn(
                      "mt-0.5 block truncate text-[13px]",
                      item.tone === "good" ? "text-success" : "text-muted-foreground",
                    )}
                  >
                    {item.summary}
                  </span>
                )}
              </span>
              <ChevronRight
                className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </a>
          </motion.li>
        );
      })}
    </ul>
  );
}
