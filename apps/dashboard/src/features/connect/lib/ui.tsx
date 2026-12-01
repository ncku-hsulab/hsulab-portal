import { ChevronRight, Laptop, Monitor, Server, type LucideIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import type { MouseEvent, ReactNode } from "react";
import { BrandMark } from "@/app/components/brand-mark";
import { CopyButton } from "@/features/nas/copy-button";
import { cn } from "@/lib/utils";

/** Small pieces every Connect page shares: frameless rows, link tabs, terminal lines. */

/** A plain left click stays in the app; anything else (new tab, copy link) is the browser's. */
export function inApp(event: MouseEvent<HTMLAnchorElement>, open: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  open();
}

export function machineIcon(os: string | null): LucideIcon {
  const name = (os ?? "").toLowerCase();
  if (name.includes("mac")) return Laptop;
  if (name.includes("windows")) return Monitor;
  return Server;
}

/**
 * Rows separated by hairlines between them only (no outer frame), edge to edge on phones
 * (proposal §2: full-bleed lists; the model is /cli/devices).
 */
export function Rows({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="-mx-4 divide-y divide-border sm:mx-0">
      {children}
    </ul>
  );
}

/** A row that opens a page. */
export function LinkRowItem({
  href,
  onOpen,
  icon: Icon,
  title,
  trailing,
  meta,
  index = 0,
  appear = true,
}: {
  href: string;
  onOpen: () => void;
  icon: LucideIcon;
  title: ReactNode;
  trailing?: ReactNode;
  meta?: ReactNode;
  index?: number;
  /** Rise in on the first load only; a tab switch or a filter shows rows at once. */
  appear?: boolean;
}) {
  const reduced = useReducedMotion();
  return (
    <m.li
      initial={reduced || !appear ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay: Math.min(index, 8) * 0.035, ease: [0.22, 1, 0.36, 1] }}
    >
      <a
        href={href}
        onClick={(event) => inApp(event, onOpen)}
        className="group flex min-h-16 items-center gap-4 px-4 py-3.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none sm:rounded-2xl sm:px-3"
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-muted text-foreground/80">
          <Icon className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="text-[15px] font-medium break-all">{title}</span>
            {trailing}
          </span>
          {meta && (
            <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">
              {meta}
            </span>
          )}
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </a>
    </m.li>
  );
}

/** Scope tabs as real links; the pill slides unless motion is reduced (as StatusTabs). */
export function LinkTabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  id,
}: {
  label: string;
  tabs: { value: T; label: ReactNode; href: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Unique per tab set, for the sliding pill. */
  id: string;
}) {
  const reduced = useReducedMotion();
  return (
    <nav aria-label={label} className="mb-5">
      <ul className="no-scrollbar flex gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const current = tab.value === value;
          return (
            <li key={tab.value} className="shrink-0">
              <a
                href={tab.href}
                aria-current={current ? "page" : undefined}
                onClick={(event) => inApp(event, () => onChange(tab.value))}
                className={cn(
                  "relative inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:h-10",
                  current
                    ? "font-medium text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {current && (
                  <m.span
                    layoutId={`link-tab-${id}`}
                    className="absolute inset-0 rounded-full bg-primary"
                    transition={
                      reduced ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38 }
                    }
                  />
                )}
                <span className="relative inline-flex items-center gap-1.5">{tab.label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** A static dark terminal with one or more commands and a copy button. */
export function Terminal({ lines, copy }: { lines: string[]; copy?: string }) {
  return (
    <div className="-mx-4 overflow-hidden bg-[#1f231e] font-mono text-[12.5px] leading-6 text-[#f6f5f0] sm:mx-0 sm:rounded-2xl">
      <div className="flex h-10 items-center gap-2 pr-1.5 pl-4 text-[#a4ab9f]">
        <BrandMark tone="dark" className="size-3.5" />
        <span className="flex-1">hsulab</span>
        {copy && (
          <CopyButton
            value={copy}
            label="指令"
            className="text-[#a4ab9f] hover:bg-white/10 hover:text-[#f6f5f0]"
          />
        )}
      </div>
      <div className="px-4 pb-4">
        {lines.map((line) => (
          <p key={line} className="break-all whitespace-pre-wrap">
            {line.startsWith("→") ? (
              <span className="text-[#a4ab9f]">{line}</span>
            ) : (
              <>
                <span className="mr-[1ch] text-[#a4ab9f] select-none">$</span>
                {line}
              </>
            )}
          </p>
        ))}
      </div>
    </div>
  );
}

/** Label → value pairs; two columns on wide screens, label above value on phones. */
export function Facts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label} className="grid gap-0.5 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:gap-3">
          <dt className="text-[13px] text-muted-foreground">{item.label}</dt>
          <dd className="m-0 text-[14px] break-words">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A quiet empty state without a frame (spacing only). */
export function Quiet({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-2 py-8">
      <p className="text-[15px] font-medium">{title}</p>
      {children && (
        <div className="text-[13.5px] text-pretty text-muted-foreground">{children}</div>
      )}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export const code = "font-mono text-[0.92em] text-foreground";

/** Six numbered words, large enough to compare with a terminal across a desk. */
export function Words({ words, label }: { words: string[]; label: string }) {
  return (
    <ol aria-label={label} className="grid grid-cols-2 gap-x-6 gap-y-3 text-[20px] sm:grid-cols-3">
      {words.map((word, position) => (
        <li key={position} className="flex items-baseline gap-2">
          <span className="text-[12px] text-muted-foreground tabular-nums">{position + 1}</span>
          <span className="font-mono">{word}</span>
        </li>
      ))}
    </ol>
  );
}
