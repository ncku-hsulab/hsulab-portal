import { Search } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Pill tabs that page sideways when there are many, as on the website's lists.
 */
export function FilterTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  onSearch,
  filtered,
  trailing,
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  /** Phones: opens the search panel. */
  onSearch?: () => void;
  filtered?: boolean;
  trailing?: ReactNode;
  className?: string;
}) {
  const id = useId();
  const reduced = useReducedMotion();
  const list = useRef<HTMLFieldSetElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const update = () =>
      setEdges({
        start: element.scrollLeft > 4,
        end: element.scrollLeft + element.clientWidth < element.scrollWidth - 4,
      });
    update();
    element.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [options.length]);

  const fade = 28;
  const mask = `linear-gradient(to right, ${edges.start ? "transparent" : "#000"} 0, #000 ${fade}px, #000 calc(100% - ${fade}px), ${edges.end ? "transparent" : "#000"} 100%)`;

  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <fieldset
        ref={list}
        className="no-scrollbar m-0 flex border-0 p-0 min-w-0 flex-1 snap-x snap-proximity gap-1 overflow-x-auto overflow-y-hidden scroll-px-2"
        style={{ maskImage: mask, WebkitMaskImage: mask }}
      >
        <legend className="sr-only">{label}</legend>
        {options.map((option) => {
          const checked = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={checked}
              onClick={(event) => {
                onChange(option.value);
                event.currentTarget.scrollIntoView({
                  inline: "nearest",
                  block: "nearest",
                  behavior: reduced ? "auto" : "smooth",
                });
              }}
              className={cn(
                "relative h-9 shrink-0 snap-start rounded-full px-4 text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:h-10",
                checked
                  ? "font-medium text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {checked && (
                <motion.span
                  layoutId={`filter-tab-${id}`}
                  className="absolute inset-0 rounded-full bg-primary"
                  transition={
                    reduced ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38 }
                  }
                />
              )}
              <span className="relative">{option.label}</span>
            </button>
          );
        })}
      </fieldset>
      {trailing}
      {onSearch && (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={filtered ? "搜尋與篩選（已套用）" : "搜尋與篩選"}
          onClick={onSearch}
          className="relative grid size-10 shrink-0 place-items-center rounded-full border border-border bg-card text-foreground shadow-soft transition-transform active:scale-95 lg:hidden"
        >
          <Search className="size-[18px]" aria-hidden />
          {filtered && (
            <span className="absolute top-2 right-2 size-2 rounded-full bg-primary ring-2 ring-card" />
          )}
        </button>
      )}
    </div>
  );
}

/** Staggered, reduced-motion aware entry for list cards. */
export function CardItem({ index, children }: { index: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <motion.li
      initial={reduced ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 8) * 0.035, duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="min-w-0"
    >
      {children}
    </motion.li>
  );
}

export const cardClass =
  "group relative flex h-full w-full flex-col gap-2.5 rounded-2xl border border-border bg-card p-4 text-left shadow-soft transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-float focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.99] disabled:cursor-wait sm:p-5";
