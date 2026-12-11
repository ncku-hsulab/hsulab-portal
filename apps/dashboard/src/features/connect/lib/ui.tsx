import { Laptop, Monitor, Server, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { BrandMark } from "@/app/components/brand-mark";
import { useInGroup } from "@ncku-hsulab/ui/list";
import { CopyButton } from "@/features/nas/copy-button";
import { cn } from "@ncku-hsulab/ui/lib/utils";

/** Small pieces every Connect page shares: machine icons, terminal lines, empty states. */

export function machineIcon(os: string | null): LucideIcon {
  const name = (os ?? "").toLowerCase();
  if (name.includes("mac")) return Laptop;
  if (name.includes("windows")) return Monitor;
  return Server;
}

/**
 * A static dark terminal with one or more commands and a copy button. Inside a `Section` it is
 * that section's one row (the section draws the edges); on its own it draws them itself.
 */
export function Terminal({ lines, copy }: { lines: string[]; copy?: string }) {
  const inSection = useInGroup();
  const body = (
    <div
      className={cn(
        "overflow-hidden bg-[#1f231e] font-mono text-[12.5px] leading-6 text-[#f6f5f0]",
        !inSection && "group-surface",
      )}
    >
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
  return inSection ? <li>{body}</li> : body;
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

/**
 * Two related groups side by side on wide screens (2026-12-06: a machine's pages use the width
 * instead of one long column); one after the other on phones and tablets.
 */
export function Columns({ children }: { children: ReactNode }) {
  // Paired groups share one height on wide screens: the grid stretches each section and its card
  // fills the rest, so the two cards line up. The pair keeps the gap to the next group itself:
  // a section's own bottom margin would push past a stretched cell and touch what follows.
  return (
    <div className="mb-6 last:mb-0 lg:grid lg:grid-cols-2 lg:gap-x-6 lg:[&>section]:mb-0 lg:[&>section]:flex lg:[&>section]:flex-col lg:[&>section>ul]:flex-1">
      {children}
    </div>
  );
}

/**
 * A row's or tile's icon, drawn quietly: one lucide size, muted, no tile behind it. Icons say
 * what a row is for scanning; the words stay the name.
 */
export function Glyph({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <Icon
      aria-hidden
      strokeWidth={2}
      className={cn("size-[18px] shrink-0 text-muted-foreground", className)}
    />
  );
}
