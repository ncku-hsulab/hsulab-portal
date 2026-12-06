import { Pin, Wrench } from "lucide-react";
import { NavigationRow, RowIcon, Section } from "@/components/list";
import type { AnnouncementSummary } from "./client";
import {
  authorName,
  categoryIcon,
  categoryLabel,
  postedWhen,
  windowState,
  windowText,
} from "./meta";

/**
 * One announcement as a row (Mail-like): the category's tile with an unread dot, the title (bold
 * while unread) and when, then who · category, then one or two lines of the text.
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
  const maintenance = item.maintenance && windowState(item.maintenance, now) !== "over";
  return (
    <li aria-current={selected || undefined} className={selected ? "bg-muted" : undefined}>
      <NavigationRow
        as="div"
        href={`/announcements/a/${item.id}`}
        chevron={!beside}
        onNavigate={() => onOpen(item)}
        leading={
          <span className="relative">
            <RowIcon icon={categoryIcon(item.category)} tone={unread ? "action" : undefined} />
            {unread && (
              <span
                aria-hidden
                className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-primary ring-2 ring-card"
              />
            )}
          </span>
        }
        title={
          <span className={unread ? "font-semibold" : undefined}>
            {unread && <span className="sr-only">未讀：</span>}
            {item.title}
          </span>
        }
        badges={
          maintenance && item.maintenance ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-warning/14 px-2 py-0.5 text-[12px] font-medium text-warning">
              <Wrench className="size-3" aria-hidden />
              {windowState(item.maintenance, now) === "now"
                ? "維護中"
                : windowText(item.maintenance)}
            </span>
          ) : undefined
        }
        subtitle={
          <>
            <span className="block truncate text-foreground/75">
              {authorName(item)} · {categoryLabel(item.category)}
            </span>
            {item.excerpt && <span className="mt-0.5 line-clamp-2">{item.excerpt}</span>}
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
      {pinned.length > 0 && (
        <Section
          caption={
            <span className="inline-flex items-center gap-1.5">
              <Pin className="size-3.5" aria-hidden />
              置頂
            </span>
          }
          label="置頂"
        >
          {rows(pinned)}
        </Section>
      )}
      {rest.length > 0 && (
        <Section caption={pinned.length ? "最新" : undefined} label="公告">
          {rows(rest)}
        </Section>
      )}
    </>
  );
}
