import { useQuery, useQueryClient } from "@tanstack/react-query";
import { NavAddButton, NavMoreMenu } from "@ncku-hsulab/ui/nav-actions";
import { CheckCheck, Megaphone, Settings } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { Me } from "@/api/contract";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { EmptyState, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { useContentSwap, useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Pane, PaneEmpty, SplitPanes, paneBar } from "@ncku-hsulab/ui/split-panes";
import { Button } from "@ncku-hsulab/ui/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@ncku-hsulab/ui/dropdown-menu";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useListQuery } from "@/hooks/use-list-query";
import { useMediaQuery } from "@ncku-hsulab/ui/hooks/use-media-query";
import { PANES_QUERY } from "@ncku-hsulab/ui/navigation/breakpoints";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { AnnouncementDetail } from "./announcement-detail";
import { AnnouncementList } from "./announcement-list";
import {
  announcementKeys,
  createAnnouncement,
  getAnnouncement,
  getAnnouncementOptions,
  getAnnouncements,
  markAllAnnouncementsRead,
  markAnnouncementRead,
  updateAnnouncement,
  type AnnouncementSummary,
} from "./client";
import { ComposeView } from "./compose";
import { announcementError, categories } from "./meta";

/** /announcements, /announcements/new, /announcements/a/<id>, /announcements/a/<id>/edit. */
type View =
  | { name: "list" }
  | { name: "new" }
  | { name: "item"; id: string }
  | { name: "edit"; id: string };
const uuid = /^[0-9a-f-]{36}$/;
const parseView = (pathname: string): View => {
  const parts = pathname.slice("/announcements".length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "a" && parts[1] && uuid.test(parts[1]))
    return parts[2] === "edit" ? { name: "edit", id: parts[1] } : { name: "item", id: parts[1] };
  return { name: "list" };
};
const viewPath = (view: View) =>
  view.name === "new"
    ? "/announcements/new"
    : view.name === "item"
      ? `/announcements/a/${view.id}`
      : view.name === "edit"
        ? `/announcements/a/${view.id}/edit`
        : "/announcements";

const crumbs = [
  { label: "我的工作區", href: "/" },
  { label: "公告", href: "/announcements" },
];

type Query = { q: string; category: string; status: string };
const queryDefaults: Query = { q: "", category: "all", status: "current" };

/**
 * 公告: everyone's announcements for this person, pinned first and then newest. From 1024 px the
 * list and the open post sit side by side in `SplitPanes`, like 收件匣 (2026-12-06); narrower,
 * opening one drills into its reading page. Each post keeps its own URL either way. 新增 posts
 * one (members and admins); opening one marks it read, and 全部標為已讀 clears the badge.
 *
 * Two stages (DESIGN.md §7): the page (公告 › a post › 編輯, 新增; on desktop the panes are one
 * view) and, on desktop, the reader pane, where another post rises in place.
 */
export function AnnouncementsPage({ me, navigate }: { me: Me; navigate: (path: string) => void }) {
  const queryClient = useQueryClient();
  const { view, go, replace, back } = useNestedPages(parseView, viewPath);
  const desktop = useMediaQuery(PANES_QUERY);
  const readerBody = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useListQuery(queryDefaults);
  const status = query.status === "expired" ? "expired" : "current";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const canPost = me.roles.includes("member") || me.roles.includes("admin");
  const [list, reload] = useResource(
    (signal) => getAnnouncements(status, signal),
    announcementKeys.list(status),
    true,
    false,
    120_000,
  );
  const openId = view.name === "item" || view.name === "edit" ? view.id : undefined;
  const detail = useQuery({
    queryKey: announcementKeys.detail(openId ?? ""),
    queryFn: ({ signal }) => getAnnouncement(openId!, signal),
    enabled: Boolean(openId),
    retry: false,
  });
  const options = useQuery({
    queryKey: announcementKeys.options,
    queryFn: ({ signal }) => getAnnouncementOptions(signal),
    enabled: canPost && (view.name === "new" || view.name === "edit"),
    staleTime: 60_000,
  });

  const rows = useRememberedCount(
    `announcements/${status}`,
    list.status === "ready" ? list.value.items.length : undefined,
    5,
  );

  // Opening one marks it read (once it loaded, so a 404 marks nothing).
  const opened = detail.data;
  useEffect(() => {
    if (!opened || opened.read) return;
    void markAnnouncementRead(opened.id).then(
      () => queryClient.invalidateQueries({ queryKey: announcementKeys.all }),
      () => undefined,
    );
  }, [opened, queryClient]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: announcementKeys.all });
  // Beside the list, moving from one post to the next replaces the entry: back leaves 公告's
  // reading, not each post read on the way.
  const open = (item: AnnouncementSummary) =>
    desktop && view.name === "item"
      ? replace({ name: "item", id: item.id })
      : go({ name: "item", id: item.id });
  useEffect(() => {
    readerBody.current?.scrollTo({ top: 0 });
  }, [openId]);

  async function readAll() {
    try {
      const marked = await markAllAnnouncementsRead();
      toast.success(marked ? `已將 ${marked} 則標為已讀` : "沒有未讀公告");
      await refresh();
    } catch (failure) {
      toast.error(announcementError(failure, "暫時無法標為已讀。"));
    }
  }

  // Compose's loading frame and the editor are different components: the shared timing holds a
  // placeholder that appeared its minimum and fades the editor in over it.
  const composing = view.name === "new" || view.name === "edit";
  const composeReady = Boolean(options.data && (view.name === "new" || detail.data));
  const composeFailed = !canPost || options.isError || (view.name === "edit" && detail.isError);
  const composeSwap = useContentSwap(composing && !composeReady && !composeFailed);

  // ── Compose and edit: their own pages at every width ──
  if (view.name === "new" || view.name === "edit") {
    const editing = view.name === "edit" ? detail.data : undefined;
    const here = [
      ...crumbs.slice(0, 1),
      { ...crumbs[1]!, onNavigate: () => back({ name: "list" }) },
      ...(editing
        ? [{ label: "編輯", href: viewPath(view) }]
        : [{ label: "新增公告", href: "/announcements/new" }]),
    ];
    const loading =
      !canPost || options.isError || (view.name === "edit" && detail.isError) ? (
        <>
          <PageHeader
            phoneTitle="bar"
            breadcrumbs={here}
            title={editing ? "編輯公告" : "新增公告"}
          />
          <EmptyState
            icon={<Megaphone />}
            title={canPost ? "暫時無法開啟，請稍後再試。" : "你的帳號還不能發佈公告"}
          />
        </>
      ) : (
        <PageState status="loading" skeleton={<ListSkeleton variant="value" rows={4} />} />
      );
    return (
      <ViewTransition
        viewKey={view.name === "edit" ? `edit/${view.id}` : "new"}
        // 編輯 is below its post; 新增 below the list.
        depth={view.name === "edit" ? 2 : 1}
      >
        {options.data && (view.name === "new" || editing) && !composeSwap.hold ? (
          <div className={composeSwap.fade}>
            <ComposeView
              options={options.data}
              editing={editing}
              crumbs={here}
              onPost={async (input) => {
                const created = await createAnnouncement(input);
                toast.success(created.recipients ? `已發佈給 ${created.recipients} 人` : "已發佈");
                await refresh();
                replace({ name: "item", id: created.id });
              }}
              onSave={async (patch) => {
                await updateAnnouncement(view.name === "edit" ? view.id : "", patch);
                toast.success("已儲存");
                await refresh();
                back({ name: "item", id: view.name === "edit" ? view.id : "" });
              }}
            />
          </div>
        ) : (
          loading
        )}
      </ViewTransition>
    );
  }

  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const items =
    list.status === "ready"
      ? list.value.items.filter(
          (item) =>
            (query.category === "all" || item.category === query.category) &&
            words.every((word) =>
              `${item.title} ${item.excerpt} ${item.author?.displayName ?? ""}`
                .toLowerCase()
                .includes(word),
            ),
        )
      : [];
  const unread = list.status === "ready" ? list.value.unread : 0;
  const narrowed = words.length > 0 || query.category !== "all";

  const shown = detail.data;
  // Loading and ready are one AnnouncementDetail: its bar stays, and the body is one PageState,
  // so a placeholder that appeared keeps its minimum and the post fades in over it.
  const reader: ReactNode =
    detail.isError && !shown ? (
      <>
        {desktop ? (
          <div className={paneBar} aria-hidden />
        ) : (
          <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title="公告" />
        )}
        <EmptyState
          icon={<Megaphone />}
          title="找不到這則公告"
          info="可能已刪除，或不是給你的。"
          action={
            <Button variant="ghost" className="rounded-full" onClick={() => back({ name: "list" })}>
              回到公告
            </Button>
          }
        />
      </>
    ) : (
      <AnnouncementDetail
        item={shown}
        now={now}
        layout={desktop ? "pane" : "page"}
        crumbs={
          shown
            ? [
                ...crumbs.slice(0, 1),
                { ...crumbs[1]!, onNavigate: () => back({ name: "list" }) },
                { label: shown.title, href: viewPath({ name: "item", id: shown.id }) },
              ]
            : crumbs
        }
        onEdit={() => shown && go({ name: "edit", id: shown.id })}
        onDeleted={() => {
          void refresh();
          replace({ name: "list" });
        }}
      />
    );

  // ── Phones and tablets: the reader is its own page ──
  if (view.name === "item" && !desktop)
    return (
      <ViewTransition viewKey={`item/${view.id}`} depth={1}>
        {reader}
      </ViewTransition>
    );

  const headerProps = {
    title: "公告",
    info: "成員與管理員發給大家的更新、新功能與維護時間。",
    refreshing: list.status === "ready" && list.refreshing,
    actions: (
      <>
        <NavMoreMenu label="公告選項">
          <DropdownMenuItem disabled={unread === 0} onSelect={() => void readAll()}>
            <CheckCheck aria-hidden />
            全部標為已讀
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => navigate("/account/notifications")}>
            <Settings aria-hidden />
            通知設定
          </DropdownMenuItem>
        </NavMoreMenu>
        {canPost && <NavAddButton label="新增公告" onClick={() => go({ name: "new" })} />}
      </>
    ),
  };
  const header = <PageHeader phoneTitle="bar" breadcrumbs={crumbs} {...headerProps} />;

  const listBody = (
    <PageState
      status={list.status}
      message={list.status === "error" ? list.message : undefined}
      onRetry={reload}
      skeleton={<ListSkeleton variant="two-line" caption rows={rows} />}
    >
      {list.status !== "ready" ? null : items.length === 0 ? (
        narrowed ? (
          <EmptyState
            icon={<Megaphone />}
            title={words.length ? `找不到「${query.q.trim()}」` : "這個類別沒有公告"}
            action={
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ q: "", category: "all" })}
              >
                清除篩選
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Megaphone />}
            title={status === "expired" ? "沒有已下架的公告" : "目前沒有公告"}
            action={
              canPost && status === "current" ? (
                <Button className="rounded-full" onClick={() => go({ name: "new" })}>
                  新增公告
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <AnnouncementList
          items={items}
          now={now}
          onOpen={open}
          beside={desktop}
          selectedId={desktop ? openId : undefined}
        />
      )}
    </PageState>
  );

  const toolbar = (
    <ListToolbar
      placement={desktop ? "bar" : "page"}
      search={{
        value: query.q,
        onChange: (q) => setQuery({ q }),
        placeholder: "搜尋公告",
      }}
      filters={[
        {
          label: "類別",
          value: query.category,
          onChange: (category) => setQuery({ category }),
          options: [
            { value: "all", label: "所有類別" },
            ...categories.map(({ value, label }) => ({ value, label })),
          ],
        },
      ]}
      scopes={{
        label: "公告範圍",
        value: status,
        onChange: (next) => setQuery({ status: next }),
        options: [
          { value: "current", label: "目前" },
          { value: "expired", label: "已下架" },
        ],
      }}
    />
  );

  // ── From 1024 px: 公告 | the open post, beside the Portal sidebar; only the panes scroll ──
  // The panes are fixed: the page fades in instead of moving (docs/UI-PATTERNS.md §4a).
  if (desktop)
    return (
      <ViewTransition viewKey="panes" depth={0} viewportFixed>
        <SplitPanes columns="grid-cols-[minmax(320px,400px)_minmax(0,1fr)]">
          <Pane
            aria-label="公告"
            bar={<PageHeader layout="pane" {...headerProps} />}
            subBar={toolbar}
          >
            <div className="px-2 py-3">{listBody}</div>
          </Pane>
          <Pane aria-label="閱讀" bodyRef={readerBody}>
            {/* Every post from the list rises in place, the first one too (the empty reader is
                a view of the same stage); the pane keeps its own scroll memory. */}
            <ViewTransition
              viewKey={view.name === "item" ? `item/${view.id}` : "none"}
              depth={0}
              fill
            >
              {view.name === "item" ? (
                reader
              ) : (
                <div className="flex flex-1 flex-col">
                  <div className={paneBar} aria-hidden />
                  <div className="min-h-0 flex-1">
                    <PaneEmpty icon={<Megaphone />} title="沒有選擇公告" />
                  </div>
                </div>
              )}
            </ViewTransition>
          </Pane>
        </SplitPanes>
      </ViewTransition>
    );

  return (
    <ViewTransition viewKey="list" depth={0}>
      {header}
      {toolbar}
      {listBody}
    </ViewTransition>
  );
}
