import { Inbox, Mail, MailSearch } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { AutoLoadRow } from "@ncku-hsulab/ui/auto-load-row";
import { EmptyState, Notice, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { useContentSwap } from "@ncku-hsulab/ui/loading";
import { Pane, PaneEmpty, SplitPanes, paneBar } from "@ncku-hsulab/ui/split-panes";
import { type } from "@ncku-hsulab/ui/tokens";
import { Button } from "@ncku-hsulab/ui/button";
import { DetailHeaderSkeleton, ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import type { MoreStatus } from "@/hooks/use-cursor-list";
import { useMediaQuery } from "@ncku-hsulab/ui/hooks/use-media-query";
import { PANES_QUERY } from "@ncku-hsulab/ui/navigation/breakpoints";
import { NavLevel } from "@ncku-hsulab/ui/navigation/nav-level";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { MailToolbar } from "@/features/mailbox/components/list-toolbar";
import { SelectedMailboxAddress } from "@/features/mailbox/components/mailbox-addresses";
import { MailboxSidebar } from "@/features/mailbox/components/mailbox-filters";
import { MessageList } from "@/features/mailbox/components/message-list";
import { MessageReader, type ReaderAction } from "@/features/mailbox/components/message-reader";
import {
  ALL_MAILBOXES,
  filterMessages,
  folderLabel,
  inFolder,
  linkedMessageId,
  unreadCount,
  type Folder,
  type Mailbox,
  type MailMessage,
  type MailboxFilter,
} from "@/features/mailbox/model";

/** Review states the preview can show; the real page derives these from its API calls. */
export type MailboxScenario = "ready" | "loading" | "error" | "empty" | "unavailable";

const ease = [0.22, 1, 0.36, 1] as const;
const emptyMessages: MailMessage[] = [];

/**
 * The open message is a page of its own: /mailbox/m/<id> (also a notification's link). Opening
 * one pushes it, so back (the top bar's ‹, the browser's, the edge swipe) returns to the
 * list; moving between messages beside the list replaces it (docs/UI-PATTERNS.md §4a).
 */
const openPath = (id: string | null) => (id ? `/mailbox/m/${id}` : "/mailbox");

/**
 * Reading and triage layout; the live controller persists actions through the authenticated API.
 * The standalone design entry provides its own synthetic input.
 */
export function MailboxPage({
  mailboxes,
  initialMessages,
  checkedAt,
  scenario,
  onRetry,
  banner,
  remote,
}: {
  mailboxes: Mailbox[];
  initialMessages: MailMessage[];
  checkedAt: string;
  scenario: MailboxScenario;
  onRetry: () => void;
  /** A strip above the panes, e.g. the preview notice. */
  banner?: ReactNode;
  remote?: {
    open: (id: string) => Promise<MailMessage>;
    act: (message: MailMessage, action: ReaderAction) => Promise<MailMessage | "pending" | null>;
    filter: (filter: MailboxFilter) => void;
    unread: (id: string) => number;
    /** Older pages, loaded as the reader nears the end of the list. */
    more?: { hasMore: boolean; status: MoreStatus; load: () => void; retry: () => void };
    refresh: () => void;
    /** A background read is running. */
    refreshing?: boolean;
  };
}) {
  // From PANES_QUERY the Portal sidebar is shown and the mailbox fills the rest of the window
  // as side-by-side panes; xl adds a mailbox column. Narrower screens scroll as one page.
  const desktop = useMediaQuery(PANES_QUERY);
  const roomy = useMediaQuery("(min-width: 1280px)");
  const [snapshot, setSnapshot] = useState({ source: initialMessages, items: initialMessages });
  // Adopt a new response before committing the frame; preserve optimistic edits until it arrives.
  // An older page appended to the same list keeps the edits made to the rows already shown.
  if (snapshot.source !== initialMessages) {
    const appended =
      snapshot.source.length > 0 &&
      initialMessages.length > snapshot.source.length &&
      initialMessages[0]?.id === snapshot.source[0]?.id;
    const edited = new Map(snapshot.items.map((message) => [message.id, message]));
    setSnapshot({
      source: initialMessages,
      items: appended
        ? initialMessages.map((message) => edited.get(message.id) ?? message)
        : initialMessages,
    });
  }
  const messages = snapshot.items;
  const [detail, setDetail] = useState<MailMessage | null>(null);
  const [acting, setBusy] = useState(false);
  // Swiping another row must not lock the reader or race a write to the same message.
  const pendingWrites = useRef(new Set<string>());
  // The message whose read finished (or failed); until then the reader waits for it.
  const [loaded, setLoaded] = useState<string | null>(null);
  const requestGeneration = useRef(0);
  const [mailboxId, setMailboxId] = useState(ALL_MAILBOXES);
  const [folder, setFolder] = useState<Folder>("inbox");
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  // The live page keeps the open message in the URL; the design preview (its own HTML page,
  // no navigation) in local state.
  const live = remote !== undefined;
  const pages = useNestedPages(linkedMessageId, openPath);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const selectedId = live ? pages.view : previewId;
  const busy = acting || (live && selectedId !== null && loaded !== selectedId);
  const listRef = useRef<HTMLElement>(null);
  // State, not a ref: the list's virtualizer must re-read it once the pane exists.
  const [listPane, setListPane] = useState<HTMLDivElement | null>(null);
  const paneScroller = useCallback(() => listPane, [listPane]);
  const readerBody = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const returnFocusTo = useRef<string | null>(null);
  const reduced = useReducedMotion();

  const source = scenario === "empty" ? emptyMessages : messages;
  const visible = useMemo(
    () =>
      live
        ? source.filter((message) => inFolder(message, folder))
        : filterMessages(source, mailboxes, { mailboxId, folder, query, unreadOnly }),
    [live, source, folder, mailboxes, mailboxId, query, unreadOnly],
  );
  const remoteFilter = useEffectEvent((filter: MailboxFilter) => remote?.filter(filter));
  useEffect(() => {
    const timer = window.setTimeout(
      () => remoteFilter({ mailboxId, folder, query, unreadOnly }),
      query ? 250 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [mailboxId, folder, query, unreadOnly]);
  const selected =
    detail?.id === selectedId
      ? detail
      : (source.find((message) => message.id === selectedId) ?? null);
  const mailboxName = (id: string) =>
    id === ALL_MAILBOXES ? "全部信箱" : (mailboxes.find((box) => box.id === id)?.label ?? "");
  const unread = (id: string) => {
    if (!remote) return unreadCount(source, mailboxes, id);
    const change = unreadCount(source, mailboxes, id) - unreadCount(initialMessages, mailboxes, id);
    return Math.max(0, remote.unread(id) + change);
  };
  const filtered = query.trim() !== "" || unreadOnly;
  const readingOnPhone = !desktop && selectedId !== null;
  const shown = selected !== null;

  // Follow the reader on phones; return to the row or empty list after back/deletion. Scroll
  // positions are the navigation's: the reader starts at the top, back puts the list where it was.
  useEffect(() => {
    if (readingOnPhone) {
      if (shown) headingRef.current?.focus({ preventScroll: true });
    } else if (returnFocusTo.current !== null) {
      const row = listRef.current?.querySelector<HTMLButtonElement>(
        `[data-mail-id="${returnFocusTo.current}"]`,
      );
      (row ?? listRef.current)?.focus({ preventScroll: !desktop });
      returnFocusTo.current = null;
    }
  }, [desktop, readingOnPhone, selectedId, shown]);

  function update(id: string, change: (message: MailMessage) => Partial<MailMessage>) {
    setSnapshot((current) => ({
      ...current,
      items: current.items.map((message) =>
        message.id === id ? { ...message, ...change(message) } : message,
      ),
    }));
  }

  /**
   * Shows a message (or the list). Phones and tablets push the reader and pop back to the list;
   * beside the list, moving to another message replaces the entry, so back leaves 收件匣's
   * reading instead of stepping through each message read on the way.
   */
  function show(id: string | null) {
    if (!live) {
      if (id !== null) update(id, () => ({ read: true }));
      return setPreviewId(id);
    }
    if (id === null) {
      if (desktop) pages.replace(null);
      else pages.back(null);
    } else if (desktop && selectedId !== null) pages.replace(id);
    else pages.go(id);
  }

  function open(id: string) {
    if (busy || id === selectedId || pendingWrites.current.has(id)) return;
    show(id);
  }

  // Reads the message the URL names (a tap, back/forward, a notification's link to a message
  // filed anywhere) and marks it read.
  const latest = useRef({ remote, update, show, selectedId, folder, act });
  useLayoutEffect(() => {
    latest.current = { remote, update, show, selectedId, folder, act };
  });
  useEffect(() => {
    const generation = ++requestGeneration.current;
    const { remote } = latest.current;
    if (!remote || selectedId === null) return;
    remote
      .open(selectedId)
      .then(async (message) => {
        if (!message.read && !message.trashedAt) {
          const read = await remote.act(message, "toggle-read");
          if (read && read !== "pending") message = read;
        }
        if (requestGeneration.current === generation) {
          setDetail(message);
          latest.current.update(selectedId, () => message);
          setLoaded(selectedId);
        }
      })
      .catch(() => {
        if (requestGeneration.current === generation) {
          setLoaded(selectedId);
          latest.current.show(null);
          toast.error("無法讀取信件，請重新整理後再試。");
        }
      });
  }, [selectedId]);

  // Beside the list, another message starts at its top (back restores where it was).
  useEffect(() => {
    readerBody.current?.scrollTo({ top: 0 });
  }, [selectedId]);

  function back() {
    returnFocusTo.current = selectedId;
    show(null);
  }

  // Escape returns from the phone reader, unless the address popover consumed it.
  useEffect(() => {
    if (!readingOnPhone) return;
    const leave = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) back();
    };
    document.addEventListener("keydown", leave);
    return () => document.removeEventListener("keydown", leave);
  });

  function changeView(next: { mailboxId?: string; folder?: Folder }) {
    if (next.mailboxId !== undefined) setMailboxId(next.mailboxId);
    if (next.folder !== undefined) setFolder(next.folder);
    if (selectedId !== null) show(null);
  }

  async function act(action: ReaderAction, row?: MailMessage) {
    const target = row ?? selected;
    if (!target || pendingWrites.current.has(target.id)) return;
    const id = target.id;
    const reading = id === selectedId;
    if (reading && busy) return;
    if (row && (action !== "toggle-archive" || row.trashedAt !== null)) return;
    if (remote) {
      pendingWrites.current.add(id);
      if (reading) setBusy(true);
      try {
        const changed = await remote.act(target, action);
        if (changed && changed !== "pending") {
          if (latest.current.selectedId === id) setDetail(changed);
          update(id, () => changed);
        }
        if (["trash", "restore", "purge", "toggle-archive"].includes(action)) {
          if (
            latest.current.selectedId === id &&
            !(action === "toggle-archive" && latest.current.folder === "starred")
          )
            latest.current.show(null);
          latest.current.remote?.refresh();
        }
        if (action === "toggle-archive") toast(target.archived ? "已移回收件匣" : "已封存");
        if (action === "purge") toast(changed === "pending" ? "永久刪除處理中" : "已永久刪除");
        else if (action === "trash") toast("已移到垃圾桶，保留 30 天");
        else if (action === "restore") toast("已還原信件");
      } catch {
        toast.error("操作未能確認，請重新整理後再試。");
        latest.current.remote?.refresh();
      } finally {
        pendingWrites.current.delete(id);
        if (reading) setBusy(false);
      }
      return;
    }
    if (action === "toggle-read") update(id, (message) => ({ read: !message.read }));
    if (action === "toggle-star") update(id, (message) => ({ starred: !message.starred }));
    if (action === "toggle-archive") {
      const archived = !target.archived;
      update(id, () => ({ archived }));
      if (reading && folder !== "starred") leaveSelection();
      toast(archived ? "已封存" : "已移回收件匣", {
        action: { label: "復原", onClick: () => update(id, () => ({ archived: !archived })) },
      });
    }
    if (action === "trash" || action === "restore" || action === "purge") {
      // Preview guard only; the real Worker must enforce the same mailbox manage ACL.
      if (!mailboxes.find((box) => box.id === target.mailboxId)?.canManage) return;
      if (action === "trash" && target.trashedAt === null) {
        update(id, () => ({ trashedAt: new Date().toISOString() }));
        leaveSelection();
        toast("已移到垃圾桶，保留 30 天", {
          action: { label: "復原", onClick: () => update(id, () => ({ trashedAt: null })) },
        });
      } else if (action === "restore" && target.trashedAt !== null) {
        update(id, () => ({ trashedAt: null }));
        leaveSelection();
        toast("已還原到原資料夾");
      } else if (action === "purge" && target.trashedAt !== null) {
        setSnapshot((current) => ({
          ...current,
          items: current.items.filter((message) => message.id !== id),
        }));
        leaveSelection();
        toast("已永久刪除");
      }
    }
  }

  function leaveSelection() {
    const index = visible.findIndex((message) => message.id === selectedId);
    const next = visible[index + 1] ?? visible[index - 1];
    returnFocusTo.current = next?.id ?? "";
    if (desktop && next) open(next.id);
    else show(null);
  }

  const toolbar = (
    <MailToolbar
      mailboxes={mailboxes}
      mailboxId={mailboxId}
      folder={folder}
      unread={unread}
      onMailbox={(id) => changeView({ mailboxId: id })}
      onFolder={(value) => changeView({ folder: value })}
      query={query}
      onQuery={setQuery}
      unreadOnly={unreadOnly}
      onUnreadOnly={setUnreadOnly}
      // Phones and tablets: the folders are the bar's segmented control. The narrow desktop
      // pane has no room for it beside the search; the mailbox column lists them on wide ones.
      folders={!desktop ? "scopes" : roomy ? "none" : "filter"}
      showMailboxFilter={!roomy}
      placement={desktop ? "bar" : "page"}
      className={desktop ? undefined : "mx-0 px-4 sm:px-6"}
    />
  );

  const listContent =
    scenario === "loading" || scenario === "error" ? null : visible.length === 0 ? (
      filtered ? (
        <EmptyState
          icon={<MailSearch />}
          title="沒有符合的信件"
          info="目前只比對寄件者、收件地址與主旨。"
          action={
            <Button
              variant="outline"
              className="rounded-full"
              onClick={() => {
                setQuery("");
                setUnreadOnly(false);
              }}
            >
              清除搜尋與篩選
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={<Inbox />}
          title={`${folderLabel[folder]}沒有信件`}
          info={`${mailboxName(mailboxId)}目前沒有這個資料夾的信。`}
        />
      )
    ) : (
      <>
        <MessageList
          messages={visible}
          selectedId={selectedId}
          showRecipient={mailboxId === ALL_MAILBOXES}
          label={`${mailboxName(mailboxId)}・${folderLabel[folder]}，${visible.length} 封`}
          onOpen={open}
          onArchive={(message) => latest.current.act("toggle-archive", message)}
          complete={!remote?.more?.hasMore}
          getScrollElement={desktop ? paneScroller : undefined}
        />
        {remote?.more && (
          <AutoLoadRow
            className="border-t border-border"
            hasMore={remote.more.hasMore}
            status={remote.more.status}
            count={visible.length}
            onLoad={remote.more.load}
            onRetry={remote.more.retry}
            errorText="無法載入較早的信件。"
            rootMargin="0px 0px 600px 0px"
          />
        )}
        <p className="border-t border-border px-4 py-4 text-center text-xs text-muted-foreground">
          最後更新 {formatShortDate(checkedAt)}
        </p>
      </>
    );
  const listState = (
    <PageState
      status={scenario === "loading" ? "loading" : scenario === "error" ? "error" : "ready"}
      message="信件列表暫時無法讀取，請稍後重試。"
      onRetry={onRetry}
      label="正在讀取信件"
      skeleton={<ListSkeleton variant="two-line" rows={8} />}
    >
      {listContent}
    </PageState>
  );

  // Animate a mailbox/folder change once; a response must not restart the list's entrance.
  const listBody = (
    <m.div
      key={`${mailboxId}:${folder}`}
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.2, ease }}
    >
      {scenario === "unavailable" && (
        <Notice tone="warning" className="mx-4 mb-3">
          信箱服務暫時無法連線，請重新整理後再試。
        </Notice>
      )}
      {folder === "trash" && (
        <p className={cn("px-4 pb-2 sm:px-6 lg:px-4", type.secondary)}>保留 30 天。</p>
      )}
      {listState}
    </m.div>
  );

  const reader = selected && (
    <MessageReader
      key="reader"
      message={selected}
      mailboxLabel={mailboxName(selected.mailboxId)}
      canManage={mailboxes.find((box) => box.id === selected.mailboxId)?.canManage ?? false}
      shared={mailboxes.find((box) => box.id === selected.mailboxId)?.kind === "shared"}
      headingRef={headingRef}
      onAction={(action) => void act(action)}
      busy={busy}
      live={Boolean(remote)}
      page={!desktop}
    />
  );

  // A linked message's placeholder and its reader are different components: the shared timing
  // holds a placeholder that appeared its minimum and fades the reader in over it.
  const readerSwap = useContentSwap(!desktop && selectedId !== null && !reader);

  // Where the page sits and its name; compact, so the panes keep the height.
  const unreadTotal = unread("all");
  const currentBox = mailboxes.find((box) => box.id === mailboxId);
  const heading = (
    <PageHeader
      phoneTitle="bar"
      // Desktop: a small title in the first pane's bar, no breadcrumbs or large title above.
      layout={desktop ? "pane" : "page"}

      title="收件匣"
      size="medium"
      refreshing={remote?.refreshing}
      // Only when there is an address to show: an empty subtitle would leave an empty card.
      subtitle={
        roomy || !currentBox || currentBox.kind === "quarantine" ? undefined : (
          <SelectedMailboxAddress mailbox={currentBox} />
        )
      }
      info={
        scenario === "ready" || scenario === "empty"
          ? unreadTotal
            ? `${unreadTotal} 封未讀`
            : "沒有未讀的信"
          : "Portal 信箱裡你可以讀的信。"
      }
      className={desktop ? undefined : "mb-0 lg:mb-0"}
    />
  );

  if (!desktop)
    return (
      // Bleeds past the shell's page padding; the shell's content area is the scroll container.
      <div className="relative -mx-4 -mt-5 overflow-x-clip sm:-mx-6">
        <div className="px-4 pt-3 sm:px-6">{heading}</div>
        {banner}
        {/* 收件匣 › a message: the reader slides in from the right and back out (DESIGN.md §7). */}
        <NavLevel
          open={selectedId}
          className={cn(
            readingOnPhone &&
              "-mb-6 min-h-[calc(100dvh-7.5rem-1px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] bg-card pb-6",
          )}
          list={
            <section
              ref={listRef}
              tabIndex={-1}
              aria-label="信件"
              data-tour="mailbox-list"
              className="outline-none"
            >
              {/* The shared bar is sticky: it stays under the shell's top bar. */}
              {toolbar}
              {listBody}
            </section>
          }
        >
          {/* A linked message not in the list yet shows while it loads. */}
          {reader && !readerSwap.hold ? (
            <div className={readerSwap.fade}>{reader}</div>
          ) : (
            <PageState status="loading" skeleton={<DetailHeaderSkeleton leading="avatar" />} />
          )}
        </NavLevel>
      </div>
    );

  // Every message from the list rises in place, the first one too (the empty reader is a view
  // of the same stage), like 公告's reader; the pane keeps its own scroll memory.
  const readerPane = (
    <ViewTransition viewKey={reader ? `message/${selectedId}` : "none"} depth={0} fill>
      {reader ?? (
        <div className="flex flex-1 flex-col">
          {/* The reader's bar stays, empty, so the panes' top rows line up. */}
          <div className={paneBar} aria-hidden />
          <div className="min-h-0 flex-1">
            <PaneEmpty icon={<Mail />} title="沒有選擇信件" caption="↑↓ 或 j／k 切換信件" />
          </div>
        </div>
      )}
    </ViewTransition>
  );

  // Desktop: panes from the window's top edge, beside the Portal sidebar; only they scroll.
  // Wide: 信箱 | 信件 | 閱讀. Narrower: 信件 (the title above its search) | 閱讀.
  return (
    <SplitPanes
      banner={banner}
      columns={
        roomy
          ? "grid-cols-[232px_minmax(300px,380px)_minmax(0,1fr)]"
          : "grid-cols-[minmax(300px,360px)_minmax(0,1fr)]"
      }
    >
      {roomy && (
        <Pane tone="sidebar" aria-label="信箱與資料夾" data-tour="mailbox-folders" bar={heading}>
          <MailboxSidebar
            mailboxes={mailboxes}
            mailboxId={mailboxId}
            folder={folder}
            unread={unread}
            onMailbox={(id) => changeView({ mailboxId: id })}
            onFolder={(value) => changeView({ folder: value })}
          />
        </Pane>
      )}
      <Pane
        ref={listRef}
        tabIndex={-1}
        aria-label="信件"
        data-tour="mailbox-list"
        bar={roomy ? toolbar : heading}
        subBar={roomy ? undefined : toolbar}
        bodyRef={setListPane}
      >
        {listBody}
      </Pane>
      <Pane aria-label="閱讀" bodyRef={readerBody}>
        {readerPane}
      </Pane>
    </SplitPanes>
  );
}
