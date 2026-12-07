import { useQueryClient } from "@tanstack/react-query";
import { NavMoreMenu } from "@ncku-hsulab/ui/nav-actions";
import { BellOff, CheckCheck, Pencil, Settings, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/api/contract";
import { AutoLoadRow } from "@ncku-hsulab/ui/auto-load-row";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { NavigationRow, Section } from "@ncku-hsulab/ui/list";
import { EmptyState, NavButton, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { SwipeRow } from "@ncku-hsulab/ui/swipe-row";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { Button } from "@ncku-hsulab/ui/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@ncku-hsulab/ui/dropdown-menu";
import { useCursorList, type CursorList } from "@/hooks/use-cursor-list";
import { useListQuery } from "@/hooks/use-list-query";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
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
import { NotificationBody, NotificationDetail, NotificationLeading } from "./notification-view";
import { followLink } from "./push";

/** /notifications (the list) or /notifications/n/<id> (one notification). */
type View = { name: "list" } | { name: "item"; id: string };
const parseView = (pathname: string): View => {
  const id = pathname.match(/^\/notifications\/n\/([^/]+)/)?.[1];
  return id ? { name: "item", id } : { name: "list" };
};
const viewPath = (view: View) =>
  view.name === "item" ? `/notifications/n/${view.id}` : "/notifications";

type Filter = "all" | Category;

const filters: { value: Filter; label: string; admin?: boolean }[] = [
  { value: "all", label: "所有類別" },
  { value: "account", label: "帳號與權限" },
  { value: "security", label: "安全" },
  { value: "membership", label: "成員與應用" },
  { value: "mailbox", label: "信箱" },
  { value: "connect", label: "Connect" },
  { value: "announcements", label: "公告" },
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
  const { view, go, back } = useNestedPages(parseView, viewPath);
  // 編輯: select rows, then 刪除 them together.
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const loaded = list.status === "ready" ? list.items.filter((item) => !hidden.has(item.id)) : [];
  const hasRead = loaded.some((item) => item.readAt);
  // Search covers what has loaded; older pages keep loading as the list is scrolled.
  const visible = loaded.filter((item) => {
    const text = `${item.title} ${item.body}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const narrowed = words.length > 0 || filter !== "all" || unreadOnly;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });

  function remove(item: InboxItem, index: number) {
    // Keep keyboard focus in the list: the next row's delete button, or the previous one.
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>("[data-delete]");
    const focusNext = buttons?.[index + 1] ?? buttons?.[index - 1];
    removeMany([item]);
    focusNext?.focus();
  }

  /** Hides the rows at once and deletes them when the undo toast closes. */
  function removeMany(items: InboxItem[]) {
    if (!items.length) return;
    const ids = items.map((item) => item.id);
    setHidden((current) => new Set([...current, ...ids]));
    let settled = false;
    const restore = () =>
      setHidden((current) => {
        const next = new Set(current);
        for (const id of ids) next.delete(id);
        return next;
      });
    const commit = () => {
      if (settled) return;
      settled = true;
      deleteNotifications(ids).then(refresh, (failure: unknown) => {
        restore();
        toast.error(errorMessage(failure, "通知沒有刪除，請稍後再試。"));
      });
    };
    toast(items.length > 1 ? `已刪除 ${items.length} 則通知` : "已刪除通知", {
      description: items.length > 1 ? undefined : items[0]!.title,
      duration: UNDO_MS,
      action: {
        label: "復原",
        onClick: () => {
          settled = true;
          restore();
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

  const crumbs = [
    { label: "我的工作區", href: "/" },
    { label: "收件匣", href: "/mailbox" },
    { label: "通知", href: "/notifications" },
  ];
  const opened =
    view.name === "item"
      ? (list.status === "ready" ? list.items : []).find((item) => item.id === view.id)
      : undefined;
  const open = (item: InboxItem) => {
    read(item);
    go({ name: "item", id: item.id });
  };
  const stopEditing = () => {
    setEditing(false);
    setSelected(new Set());
  };
  const chosen = visible.filter((item) => selected.has(item.id));

  const rows = useRememberedCount(
    "notifications",
    list.status === "ready" ? visible.length : undefined,
    8,
  );

  if (view.name === "item")
    return (
      <ViewTransition viewKey={`item/${view.id}`} depth={1}>
        {opened ? (
          <NotificationDetail
            item={opened}
            crumbs={[
              ...crumbs.slice(0, 2),
              { ...crumbs[2]!, onNavigate: () => back({ name: "list" }) },
            ]}
            onOpenLink={(url) => followLink(url, navigate)}
            onDelete={() => {
              removeMany([opened]);
              back({ name: "list" });
            }}
          />
        ) : (
          <PageState
            status={list.status}
            message={list.message}
            onRetry={list.reload}
            skeleton={<ListSkeleton variant="value" rows={2} />}
          >
            {list.status === "ready" && (
              <>
                <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title="通知" />
                <EmptyState
                  icon={<BellOff />}
                  title="找不到這則通知"
                  info="可能已刪除，或超過 30 天。"
                  action={
                    <Button
                      variant="ghost"
                      className="rounded-full"
                      onClick={() => back({ name: "list" })}
                    >
                      回到通知
                    </Button>
                  }
                />
              </>
            )}
          </PageState>
        )}
      </ViewTransition>
    );

  return (
    <ViewTransition viewKey="list" depth={0}>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title="通知"
        info="帳號、安全、權限與服務狀態的變更，保留 30 天。"
        refreshing={list.status === "ready" && list.refreshing}
        actions={
          editing ? (
            <NavButton onClick={stopEditing}>完成</NavButton>
          ) : (
            // One ⋯ menu: the inbox's actions, then its settings.
            <NavMoreMenu label="通知選項">
              {visible.length > 0 && (
                <DropdownMenuItem onSelect={() => setEditing(true)}>
                  <Pencil aria-hidden />
                  編輯
                </DropdownMenuItem>
              )}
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
            </NavMoreMenu>
          )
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
      <PageState
        status={list.status}
        message={list.message}
        onRetry={list.reload}
        skeleton={<ListSkeleton variant="navigation" rows={rows} />}
      >
        {list.status !== "ready" ? null : visible.length === 0 ? (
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
                <SwipeRow
                  key={item.id}
                  name={`通知：${item.title}`}
                  onDelete={() => remove(item, index)}
                  selecting={editing}
                  selected={selected.has(item.id)}
                  onSelectedChange={(on) =>
                    setSelected((current) => {
                      const next = new Set(current);
                      if (on) next.add(item.id);
                      else next.delete(item.id);
                      return next;
                    })
                  }
                >
                  <NavigationRow
                    as="div"
                    // A real link: ⌘/Ctrl-click opens it in a new tab.
                    href={viewPath({ name: "item", id: item.id })}
                    onNavigate={() => open(item)}
                    chevron={false}
                    leading={<NotificationLeading item={item} />}
                    title={
                      <span className={item.readAt ? undefined : "font-semibold"}>
                        {!item.readAt && <span className="sr-only">未讀：</span>}
                        {item.title}
                      </span>
                    }
                    subtitle={<NotificationBody text={item.body} clamp />}
                    value={
                      <time dateTime={item.createdAt} className="text-[13px] tabular-nums">
                        {when(item.createdAt, now)}
                      </time>
                    }
                  />
                </SwipeRow>
              ))}
            </Section>
          </div>
        )}
      </PageState>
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
      {editing && (
        // 編輯's own bar, at the bottom like iOS Mail: select all, delete the chosen ones.
        <div
          data-scroll-inset=""
          className="sticky bottom-0 z-20 -mx-4 mt-4 -mb-6 flex items-center gap-2 border-t border-border bg-background/90 px-4 py-2.5 backdrop-blur lg:mx-0 lg:-mb-9 lg:rounded-t-2xl"
        >
          <Button
            type="button"
            variant="ghost"
            className="h-11 rounded-full"
            onClick={() =>
              setSelected(
                chosen.length === visible.length
                  ? new Set()
                  : new Set(visible.map((item) => item.id)),
              )
            }
          >
            {chosen.length === visible.length && visible.length > 0 ? "全部取消" : "全選"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="ml-auto h-11 rounded-full"
            disabled={chosen.length === 0}
            onClick={() => {
              removeMany(chosen);
              stopEditing();
            }}
          >
            <Trash2 aria-hidden />
            {chosen.length ? `刪除 ${chosen.length} 則` : "刪除"}
          </Button>
        </div>
      )}
    </ViewTransition>
  );
}
