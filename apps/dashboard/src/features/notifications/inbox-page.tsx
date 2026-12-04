import { useQueryClient } from "@tanstack/react-query";
import { BellOff, CheckCheck, Ellipsis, Settings, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/api/contract";
import { AutoLoadRow } from "@/components/auto-load-row";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ListToolbar } from "@/components/list-toolbar";
import { NavigationRow, Section } from "@/components/list";
import { DataState, EmptyState, PageHeader } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCursorList, type CursorList } from "@/hooks/use-cursor-list";
import { useListQuery } from "@/hooks/use-list-query";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import {
  clearRead,
  deleteNotifications,
  getInbox,
  getReadCount,
  markAllRead,
  markRead,
  type Category,
  type Inbox,
  type InboxItem,
} from "./client";
import { inboxKey, unreadKey } from "./notification-bell";
import { followLink } from "./push";

type Filter = "all" | Category;

const filters: { value: Filter; label: string; admin?: boolean }[] = [
  { value: "all", label: "所有類別" },
  { value: "account", label: "帳號與權限" },
  { value: "security", label: "安全" },
  { value: "membership", label: "成員與應用" },
  { value: "mailbox", label: "信箱" },
  { value: "connect", label: "Connect" },
  // Administrator categories: the server never sends them to members.
  { value: "alerts", label: "系統告警", admin: true },
  { value: "system", label: "Portal 背景工作", admin: true },
];

/** The toolbar state in the URL (`?category=alerts&read=unread&q=備份`). */
type InboxQuery = { q: string; category: string; read: string };
const inboxQueryDefaults: InboxQuery = { q: "", category: "all", read: "all" };

function inboxList(filter: Filter, unreadOnly: boolean): CursorList<Inbox, InboxItem> {
  const category = filter === "all" ? undefined : filter;
  return {
    queryKey: [...inboxKey, filter, unreadOnly ? "unread" : "all"],
    fetchPage: (cursor, signal) => getInbox({ category, before: cursor, unreadOnly }, signal),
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

const UNDO_MS = 5_000;

/**
 * The signed-in person's notifications, newest first. Opening one marks it read. Deleting one
 * hides it at once and deletes it when the undo toast closes; 清除已讀 confirms first with
 * the number that will go.
 */
export function InboxPage({ me, navigate }: { me: Me; navigate: (path: string) => void }) {
  const queryClient = useQueryClient();
  const isAdmin = me.roles.includes("admin");
  const [query, setQuery] = useListQuery(inboxQueryDefaults);
  const shownFilters = filters.filter((option) => !option.admin || isAdmin);
  // Unknown values in a shared URL fall back to the defaults instead of hiding everything.
  const filter: Filter =
    shownFilters.find((option) => option.value === query.category)?.value ?? "all";
  const unreadOnly = query.read === "unread";
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const [now] = useState(() => Date.now());
  const [marking, setMarking] = useState(false);
  // Switching filters keeps the previous rows until the new ones arrive: no loading frame.
  const list = useCursorList(inboxList(filter, unreadOnly), { retainPrevious: true });
  const unread = list.pages?.[0]?.unread ?? 0;
  // Rows deleted in this view, hidden while their undo toast is open (and until refreshed).
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [clearing, setClearing] = useState<{ count: number } | null>(null);
  const [clearBusy, setClearBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const loaded = list.status === "ready" ? list.items.filter((item) => !hidden.has(item.id)) : [];
  const hasRead = loaded.some((item) => item.readAt);
  // Search covers what has loaded; older pages keep loading as the list is scrolled.
  const visible = loaded.filter((item) => {
    const text = `${item.title} ${item.body}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const narrowed = words.length > 0 || filter !== "all" || unreadOnly;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const show = (id: string, shown: boolean) =>
    setHidden((current) => {
      const next = new Set(current);
      if (shown) next.delete(id);
      else next.add(id);
      return next;
    });

  function remove(item: InboxItem, index: number) {
    // Keep keyboard focus in the list: the next row's delete button, or the previous one.
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>("[data-delete]");
    const focusNext = buttons?.[index + 1] ?? buttons?.[index - 1];
    show(item.id, false);
    focusNext?.focus();
    let settled = false;
    const commit = () => {
      if (settled) return;
      settled = true;
      deleteNotifications([item.id]).then(refresh, (failure: unknown) => {
        show(item.id, true);
        toast.error(errorMessage(failure, "通知沒有刪除，請稍後再試。"));
      });
    };
    toast("已刪除通知", {
      description: item.title,
      duration: UNDO_MS,
      action: {
        label: "復原",
        onClick: () => {
          settled = true;
          show(item.id, true);
        },
      },
      onAutoClose: commit,
      onDismiss: commit,
    });
  }

  async function askClear() {
    try {
      const count = await getReadCount(filter === "all" ? undefined : filter);
      setClearing({ count });
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法清除已讀通知。"));
    }
  }

  async function confirmClear() {
    setClearBusy(true);
    try {
      const deleted = await clearRead(filter === "all" ? undefined : filter);
      setClearing(null);
      toast.success(deleted ? `已刪除 ${deleted} 則已讀通知` : "沒有已讀通知需要清除");
      await refresh();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法清除已讀通知。"));
    } finally {
      setClearBusy(false);
    }
  }

  /** Any click on the row's link (a new tab too) marks it read. */
  function read(item: InboxItem) {
    if (!item.readAt) void markRead([item.id]).then(refresh, () => undefined);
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
        phoneTitle="bar"
        breadcrumbs={[
          { label: "我的工作區", href: "/" },
          { label: "收件匣", href: "/mailbox" },
          { label: "通知", href: "/notifications" },
        ]}
        title="通知"
        info="帳號、安全、權限與服務狀態的變更，保留 30 天。"
        refreshing={list.status === "ready" && list.refreshing}
        actions={
          // One ⋯ menu: the inbox's actions, then its settings.
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="通知選項"
              className="grid size-10 place-items-center rounded-full text-link hover:bg-muted data-[state=open]:bg-muted"
            >
              <Ellipsis className="size-5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {unread > 0 && (
                <DropdownMenuItem disabled={marking} onSelect={() => void readAll()}>
                  <CheckCheck aria-hidden />
                  全部標為已讀
                </DropdownMenuItem>
              )}
              {hasRead && (
                <DropdownMenuItem variant="destructive" onSelect={() => void askClear()}>
                  <Trash2 aria-hidden />
                  清除已讀
                </DropdownMenuItem>
              )}
              {(unread > 0 || hasRead) && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={() => navigate("/account/notifications")}>
                <Settings aria-hidden />
                通知設定
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: "搜尋通知標題或內容",
        }}
        filters={[
          {
            label: "已讀狀態",
            value: unreadOnly ? "unread" : "all",
            onChange: (read) => setQuery({ read }),
            options: [
              { value: "all", label: "全部" },
              { value: "unread", label: "未讀" },
            ],
          },
          {
            label: "通知類別",
            value: filter,
            onChange: (category) => setQuery({ category }),
            options: shownFilters,
          },
        ]}
      />
      {list.status !== "ready" ? (
        <DataState status={list.status} message={list.message} onRetry={list.reload} rows={4} />
      ) : visible.length === 0 ? (
        narrowed ? (
          <EmptyState
            icon={<BellOff />}
            title={
              words.length > 0
                ? `找不到「${query.q.trim()}」`
                : unreadOnly
                  ? "沒有未讀通知"
                  : "這個類別沒有通知"
            }
            info={
              words.length > 0 && list.hasMore
                ? "只搜尋已載入的通知；往下捲動會載入更早的。"
                : undefined
            }
            action={
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ q: "", category: "all", read: "all" })}
              >
                清除篩選
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<BellOff />}
            title="目前沒有通知"
            info="帳號、安全與權限的變更會出現在這裡，保留 30 天。"
          />
        )
      ) : (
        <div ref={listRef}>
          <Section label="通知">
            {visible.map((item, index) => (
              // The row's link opens it; the delete button sits beside it, outside the link.
              <li
                key={item.id}
                className="group relative flex items-center"
                onClickCapture={(event) => {
                  if ((event.target as Element).closest("a")) read(item);
                }}
              >
                <div className="min-w-0 flex-1">
                  <NavigationRow
                    as="div"
                    href={item.url}
                    onNavigate={() => followLink(item.url, navigate)}
                    chevron={false}
                    leading={
                      <span
                        aria-hidden
                        className={cn(
                          "block size-2 rounded-full",
                          item.readAt ? "bg-transparent" : "bg-primary",
                        )}
                      />
                    }
                    title={
                      <span className={item.readAt ? undefined : "font-semibold"}>
                        {!item.readAt && <span className="sr-only">未讀：</span>}
                        {item.title}
                      </span>
                    }
                    subtitle={<span className="line-clamp-2">{item.body}</span>}
                    value={
                      <time dateTime={item.createdAt} className="text-[13px] tabular-nums">
                        {when(item.createdAt, now)}
                      </time>
                    }
                  />
                </div>
                {/* Shown on hover or focus with a mouse; always there on touch screens. */}
                <button
                  type="button"
                  data-delete
                  aria-label={`刪除通知：${item.title}`}
                  onClick={() => remove(item, index)}
                  className="mr-2 grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color,color] group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-muted hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:opacity-100"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </Section>
        </div>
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
      <ConfirmDialog
        open={clearing !== null}
        onOpenChange={(open) => !open && setClearing(null)}
        title={clearing?.count ? `刪除 ${clearing.count} 則已讀通知？` : "沒有已讀通知需要清除"}
        description={
          filter === "all"
            ? "所有類別的已讀通知都會刪除，未讀通知保留。刪除後無法復原。"
            : `只刪除「${filters.find((option) => option.value === filter)?.label}」的已讀通知，未讀通知保留。刪除後無法復原。`
        }
        confirmLabel={clearing?.count ? "刪除" : "好"}
        destructive={Boolean(clearing?.count)}
        busy={clearBusy}
        onConfirm={() => (clearing?.count ? void confirmClear() : setClearing(null))}
      />
    </>
  );
}
