import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { Skeleton } from "@ncku-hsulab/ui/skeleton";
import { statusDot, type StatusTone } from "@ncku-hsulab/ui/status-text";
import { AppLink } from "@ncku-hsulab/ui/navigation/link";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { Attention } from "./model";

/**
 * A titled group of an overview, with a link to the page that has all of it. Its children are
 * rows (OverviewRow, OverviewNote, SectionState).
 */
export function OverviewSection({
  title,
  more,
  children,
  className,
}: {
  title: string;
  more?: { href: string; label: string };
  children: ReactNode;
  className?: string;
}) {
  return (
    <Section
      caption={title}
      className={cn("mb-0 min-w-0", className)}
      action={
        more && (
          <AppLink
            href={more.href}
            className="group -mr-2 inline-flex min-h-9 items-center gap-0.5 rounded-full px-2.5 text-[13px] text-link hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            {more.label}
            <ChevronRight
              className="size-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
              aria-hidden
            />
          </AppLink>
        )
      }
    >
      {children}
    </Section>
  );
}

/** A row that leads somewhere: a state dot, a title, a quiet line, a value and the chevron. */
export function OverviewRow({
  href,
  tone,
  title,
  detail,
  trailing,
}: {
  href: string;
  tone?: StatusTone;
  title: ReactNode;
  detail?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <NavigationRow
      href={href}
      leading={
        tone && <span aria-hidden className={cn("block size-2 rounded-full", statusDot[tone])} />
      }
      title={title}
      subtitle={detail}
      value={trailing}
    />
  );
}

/** One quiet line in place of rows (nothing to show, not set up). */
export function OverviewNote({ children }: { children: ReactNode }) {
  return <ValueRow label={children} disabled />;
}

const toneOf: Record<Attention["tone"], StatusTone> = { bad: "bad", warn: "warn", info: "pending" };

/** 需要處理: each item says what and leads to where it is fixed. */
export function AttentionList({
  items,
  loading,
  empty,
}: {
  items: Attention[];
  /** Some reads have not answered yet: show a quiet placeholder instead of "nothing to do". */
  loading: boolean;
  empty: string;
}) {
  if (!items.length)
    return loading ? (
      <SectionState status="loading" error="" />
    ) : (
      <OverviewNote>{empty}</OverviewNote>
    );
  return items.map((item) => (
    <OverviewRow
      key={item.id}
      href={item.href}
      tone={toneOf[item.tone]}
      title={item.title}
      detail={item.detail}
      trailing={<span className="hidden sm:inline">{item.action}</span>}
    />
  ));
}

/** A section's own state: placeholder rows while loading, one quiet line when it failed. */
export function SectionState({ status, error }: { status: "loading" | "error"; error: string }) {
  return status === "loading" ? (
    <>
      <ValueRow label={<Skeleton className="h-3.5 w-40" />} />
      <ValueRow label={<Skeleton className="h-3.5 w-28" />} />
    </>
  ) : (
    <OverviewNote>{error}</OverviewNote>
  );
}
