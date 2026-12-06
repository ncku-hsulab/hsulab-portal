import { Pin } from "lucide-react";
import { NavigationRow, RowIcon, Section } from "@ncku-hsulab/ui/list";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { AnnouncementSummary } from "./client";
import { MaintenanceLine } from "./maintenance-line";
import { authorName, categoryIcon, categoryLabel, postedWhen } from "./meta";

/**
 * One announcement as a row (Mail-like, the same shape as 通知): the unread dot in its own column,
 * the category's tile, the title (semibold while unread, a pin before it when pinned) and when,
 * then who · category, one or two lines of the text, and a maintenance window on one short line.
 */
function AnnouncementRow({
  item,
  now,
  onOpen,
  selected,
  beside,
}: {
  item: AnnouncementSummary;
  now: number;
  onOpen: (item: AnnouncementSummary) => void;
  /** Open in the reader beside the list. */
  selected?: boolean;
  /** The list sits beside a reader: no chevrons. */
  beside?: boolean;
}) {
  const unread = !item.read;
  return (
    <li aria-current={selected || undefined} className={selected ? "bg-accent/60" : undefined}>
      <NavigationRow
        as="div"
        href={`/announcements/a/${item.id}`}
        chevron={!beside}
        onNavigate={() => onOpen(item)}
        // The unread dot in its own column (Mail), so read and unread titles share one edge.
        marker={unread ? <span className="size-2 rounded-full bg-link" /> : null}
        leading={
          <RowIcon icon={categoryIcon(item.category)} tone={unread ? "action" : undefined} />
        }
        title={
          <span
            className={cn("inline-flex min-w-0 items-baseline gap-1.5", unread && "font-semibold")}
          >
            {item.pinned && (
              <Pin
                className="size-3.5 shrink-0 translate-y-[0.1em] fill-current text-link"
                aria-label="置頂"
              />
            )}
            {unread && <span className="sr-only">未讀：</span>}
            <span className="min-w-0 truncate">{item.title}</span>
          </span>
        }
        subtitle={
          <>
            <span className="block truncate text-foreground/75">
              {authorName(item)} · {categoryLabel(item.category)}
            </span>
            {item.excerpt && <span className="mt-0.5 line-clamp-2">{item.excerpt}</span>}
            {item.maintenance && (
              <MaintenanceLine window={item.maintenance} now={now} className="mt-1 flex" />
            )}
          </>
        }
        value={
          <time dateTime={item.createdAt} className="text-[13px] tabular-nums">
            {postedWhen(item.createdAt, now)}
          </time>
        }
      />
    </li>
  );
}

/** 置頂 first, then the rest newest first (the API's order), each its own group. */
export function AnnouncementList({
  items,
  now,
  onOpen,
  beside,
  selectedId,
}: {
  items: AnnouncementSummary[];
  now: number;
  onOpen: (item: AnnouncementSummary) => void;
  /** The list sits beside a reader: no chevrons. */
  beside?: boolean;
  /** Beside a reader: the open one, highlighted. */
  selectedId?: string;
}) {
  const pinned = items.filter((item) => item.pinned);
  const rest = items.filter((item) => !item.pinned);
  const rows = (list: AnnouncementSummary[]) =>
    list.map((item) => (
      <AnnouncementRow
        key={item.id}
        item={item}
        now={now}
        onOpen={onOpen}
        selected={item.id === selectedId}
        beside={beside}
      />
    ));
  return (
    <>
      {pinned.length > 0 && <Section caption="置頂">{rows(pinned)}</Section>}
      {rest.length > 0 && (
        <Section caption={pinned.length ? "最新" : undefined} label="公告">
          {rows(rest)}
        </Section>
      )}
    </>
  );
}
