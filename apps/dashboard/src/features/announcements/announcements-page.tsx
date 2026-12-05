import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Ellipsis, Megaphone, Plus, Settings } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { Me } from "@/api/contract";
import { ListToolbar } from "@/components/list-toolbar";
import { DataState, EmptyState, NavButton, PageHeader } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ViewTransition } from "@/components/view-transition";
import { useListQuery } from "@/hooks/use-list-query";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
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
 * 公告: everyone's announcements for this person, pinned first and then newest. Phones drill into
 * one; from 1024 px the reader sits beside the list. 新增 posts one (members and admins); opening
 * one marks it read, and 全部標為已讀 clears the badge.
 */
export function AnnouncementsPage({ me, navigate }: { me: Me; navigate: (path: string) => void }) {
  const queryClient = useQueryClient();
  const wide = useMediaQuery("(min-width: 1024px)");
  const { view, go, replace, back } = useNestedPages(parseView, viewPath);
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
  const open = (item: AnnouncementSummary) => go({ name: "item", id: item.id });

  async function readAll() {
    try {
      const marked = await markAllAnnouncementsRead();
      toast.success(marked ? `已將 ${marked} 則標為已讀` : "沒有未讀公告");
      await refresh();
    } catch (failure) {
      toast.error(announcementError(failure, "暫時無法標為已讀。"));
    }
  }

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
        <DataState status="loading" onRetry={() => void options.refetch()} rows={4} />
      );
    return (
      <ViewTransition viewKey={view.name} depth={1}>
        {options.data && (view.name === "new" || editing) ? (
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

  const reader = (pane: boolean): ReactNode =>
    detail.data ? (
      <AnnouncementDetail
        item={detail.data}
        pane={pane}
        now={now}
        crumbs={[
          ...crumbs.slice(0, 1),
          { ...crumbs[1]!, onNavigate: () => back({ name: "list" }) },
          { label: detail.data.title, href: viewPath({ name: "item", id: detail.data.id }) },
        ]}
        onEdit={() => go({ name: "edit", id: detail.data.id })}
        onDeleted={() => {
          void refresh();
          replace({ name: "list" });
        }}
      />
    ) : detail.isError ? (
      <>
        {!pane && <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title="公告" />}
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
      <DataState status="loading" onRetry={() => void detail.refetch()} rows={3} />
    );

  // ── Phones and tablets: the reader is its own page ──
  if (view.name === "item" && !wide)
    return (
      <ViewTransition viewKey={`item/${view.id}`} depth={1}>
        {reader(false)}
      </ViewTransition>
    );

  const header = (
    <PageHeader
      phoneTitle="bar"
      breadcrumbs={crumbs}
      title="公告"
      info="成員與管理員發給大家的更新、新功能與維護時間。"
      refreshing={list.status === "ready" && list.refreshing}
      actions={
        <>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="公告選項"
              className="grid size-10 place-items-center rounded-full text-link hover:bg-muted data-[state=open]:bg-muted"
            >
              <Ellipsis className="size-5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem disabled={unread === 0} onSelect={() => void readAll()}>
                <CheckCheck aria-hidden />
                全部標為已讀
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => navigate("/account/notifications")}>
                <Settings aria-hidden />
                通知設定
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {canPost && (
            <NavButton onClick={() => go({ name: "new" })}>
              <Plus className="size-4" aria-hidden />
              新增
            </NavButton>
          )}
        </>
      }
    />
  );

  const listBody =
    list.status !== "ready" ? (
      <DataState
        status={list.status}
        message={list.status === "error" ? list.message : undefined}
        onRetry={reload}
        rows={4}
      />
    ) : items.length === 0 ? (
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
        selectedId={wide ? openId : undefined}
        wide={wide}
        now={now}
        onOpen={open}
      />
    );

  const toolbar = (
    <ListToolbar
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

  // ── Desktop: list and reader side by side ──
  // TODO(desktop-panes): move onto SplitPanes once it lands on main.
  if (wide)
    return (
      <ViewTransition viewKey="list" depth={0}>
        {header}
        {toolbar}
        <div className="grid grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)] items-start gap-8 xl:gap-10">
          <div className="min-w-0">{listBody}</div>
          <section
            aria-label="公告內容"
            className="sticky top-[calc(var(--sticky-top)+4.5rem)] max-h-[calc(100dvh-var(--sticky-top)-6rem)] min-w-0 overflow-y-auto overscroll-contain border-l border-border/70 pt-0 pb-8 pl-8 xl:pl-10"
          >
            {openId ? (
              reader(true)
            ) : (
              <div className="grid min-h-96 place-items-center text-center text-muted-foreground">
                <div>
                  <Megaphone className="mx-auto mb-3 size-8 opacity-50" aria-hidden />
                  <p className="text-[15px]">選擇一則公告</p>
                </div>
              </div>
            )}
          </section>
        </div>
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
