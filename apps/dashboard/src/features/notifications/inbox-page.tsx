import { useQueryClient } from "@tanstack/react-query";
import { BellOff, CheckCheck, Settings2 } from "lucide-react";
import { useState, type MouseEvent } from "react";
import { toast } from "sonner";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { AutoLoadRow } from "@/components/auto-load-row";
import { FilterTabs } from "@/components/filter-tabs";
import { DataState, EmptyState, PageHeader } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { useCursorList, type CursorList } from "@/hooks/use-cursor-list";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import {
  getInbox,
  markAllRead,
  markRead,
  type Category,
  type Inbox,
  type InboxItem,
} from "./client";
import { inboxKey, unreadKey } from "./notification-bell";

type Filter = "all" | Category;

const filters: { value: Filter; label: string; admin?: boolean }[] = [
  { value: "all", label: "全部" },
  { value: "account", label: "帳號與權限" },
  { value: "security", label: "安全" },
  { value: "membership", label: "成員與應用" },
  { value: "system", label: "系統告警", admin: true },
];

function inboxList(filter: Filter): CursorList<Inbox, InboxItem> {
  const category = filter === "all" ? undefined : filter;
  return {
    queryKey: [...inboxKey, filter],
    fetchPage: (cursor, signal) => getInbox({ category, before: cursor }, signal),
    nextCursor: (page) => page.nextCursor,
    items: (page) => page.items,
  };
}

/** "3 分鐘前", "昨天 14:05" style times; older ones as a short date. */
function when(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小時前`;
  return formatShortDate(iso);
}

/** The signed-in person's notifications, newest first. Opening one marks it read. */
export function InboxPage({
  me,
  navigate,
  goTo,
}: {
  me: Me;
  navigate: (path: string) => void;
  goTo: (path: RoutePath) => void;
}) {
  const queryClient = useQueryClient();
  const isAdmin = me.roles.includes("admin");
  const [filter, setFilter] = useState<Filter>("all");
  const [now] = useState(() => Date.now());
  const [marking, setMarking] = useState(false);
  const list = useCursorList(inboxList(filter), { retainPrevious: true });
  const unread = list.pages?.[0]?.unread ?? 0;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });

  function open(event: MouseEvent<HTMLAnchorElement>, item: InboxItem) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      if (!item.readAt) void markRead([item.id]).then(refresh, () => undefined);
      return;
    }
    event.preventDefault();
    if (!item.readAt) void markRead([item.id]).then(refresh, () => undefined);
    navigate(item.url);
  }

  async function readAll() {
    setMarking(true);
    try {
      await markAllRead(filter === "all" ? undefined : filter);
      queryClient.setQueryData(unreadKey, 0);
      await refresh();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法標為已讀。"));
    } finally {
      setMarking(false);
    }
  }

  return (
    <>
      <PageHeader
        title="通知"
        actions={
          <>
            {unread > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full"
                disabled={marking}
                onClick={() => void readAll()}
              >
                <CheckCheck />
                全部標為已讀
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              aria-label="通知設定"
              onClick={() => goTo("/account/notifications")}
            >
              <Settings2 />
            </Button>
          </>
        }
      />
      <FilterTabs
        label="通知類別"
        value={filter}
        options={filters.filter((option) => !option.admin || isAdmin)}
        onChange={setFilter}
        className="mb-4"
      />
      {list.status !== "ready" ? (
        <DataState status={list.status} message={list.message} onRetry={list.reload} rows={4} />
      ) : list.items.length === 0 ? (
        <EmptyState
          icon={<BellOff />}
          title="目前沒有通知"
          description="帳號、安全與權限的變更會出現在這裡，保留 30 天。"
        />
      ) : (
        <ul className="-mx-2 grid gap-0.5">
          {list.items.map((item) => (
            <li key={item.id}>
              <a
                href={item.url}
                aria-label={`${item.readAt ? "" : "未讀："}${item.title}。${item.body}`}
                onClick={(event) => open(event, item)}
                className="flex gap-3 rounded-2xl px-2 py-3 transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span
                  aria-hidden
                  className={cn(
                    "mt-[7px] size-2 shrink-0 rounded-full",
                    item.readAt ? "bg-transparent" : "bg-primary",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-3">
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-[15px]",
                        item.readAt ? "font-normal" : "font-semibold",
                      )}
                    >
                      {item.title}
                    </span>
                    <time
                      dateTime={item.createdAt}
                      className="shrink-0 text-xs text-muted-foreground tabular-nums"
                    >
                      {when(item.createdAt, now)}
                    </time>
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-[13.5px] text-muted-foreground">
                    {item.body}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {list.status === "ready" && (
        <AutoLoadRow
          hasMore={list.hasMore}
          status={list.more}
          count={list.items.length}
          onLoad={list.loadMore}
          onRetry={list.retryMore}
        />
      )}
    </>
  );
}
