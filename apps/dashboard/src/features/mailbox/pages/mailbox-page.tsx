import { Inbox, MailSearch, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FilterTabs } from "@/components/filter-tabs";
import { DataState, EmptyState, Notice, PageHeader } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useMediaQuery } from "@/hooks/use-media-query";
import { formatShortDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import {
  folders,
  MailboxSelect,
  MailboxSidebar,
} from "@/features/mailbox/components/mailbox-filters";
import { MessageList } from "@/features/mailbox/components/message-list";
import { MessageReader, type ReaderAction } from "@/features/mailbox/components/message-reader";
import {
  ALL_MAILBOXES,
  filterMessages,
  folderLabel,
  unreadCount,
  type Folder,
  type PreviewMailbox,
  type PreviewMessage,
} from "@/features/mailbox/model";

/** Review states the preview can show; the real page derives these from its API calls. */
export type MailboxScenario = "ready" | "loading" | "error" | "empty" | "unavailable";

const folderOptions = folders.map((value) => ({ value, label: folderLabel[value] }));

/**
 * Mailbox reading and triage over synthetic messages. All changes stay in component state;
 * nothing here calls an API, and the mailbox list is not an authorization boundary.
 */
export function MailboxPage({
  mailboxes,
  initialMessages,
  checkedAt,
  scenario,
  onRetry,
}: {
  mailboxes: PreviewMailbox[];
  initialMessages: PreviewMessage[];
  checkedAt: string;
  scenario: MailboxScenario;
  onRetry: () => void;
}) {
  const desktop = useMediaQuery("(min-width: 1280px)");
  const [messages, setMessages] = useState(initialMessages);
  const [mailboxId, setMailboxId] = useState(ALL_MAILBOXES);
  const [folder, setFolder] = useState<Folder>("inbox");
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const returnFocusTo = useRef<string | null>(null);

  const source = scenario === "empty" ? [] : messages;
  const visible = filterMessages(source, mailboxes, { mailboxId, folder, query, unreadOnly });
  const selected = source.find((message) => message.id === selectedId) ?? null;
  const mailboxName = (id: string) =>
    id === ALL_MAILBOXES ? "全部可存取信箱" : (mailboxes.find((box) => box.id === id)?.label ?? "");
  const unread = (id: string) => unreadCount(source, mailboxes, id);
  const filtered = query.trim() !== "" || unreadOnly;
  const readingOnPhone = !desktop && selected !== null;

  // Follow the reader on phones; return to the row or empty list after back/deletion.
  useEffect(() => {
    if (readingOnPhone) headingRef.current?.focus();
    else if (returnFocusTo.current !== null) {
      const row = listRef.current?.querySelector<HTMLButtonElement>(
        `[data-mail-id="${returnFocusTo.current}"]`,
      );
      (row ?? listRef.current)?.focus();
      returnFocusTo.current = null;
    }
  }, [desktop, readingOnPhone, selectedId]);

  // Escape returns from the phone reader, like its back button.
  useEffect(() => {
    if (!readingOnPhone) return;
    const leave = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) back();
    };
    document.addEventListener("keydown", leave);
    return () => document.removeEventListener("keydown", leave);
  });

  function update(id: string, change: (message: PreviewMessage) => Partial<PreviewMessage>) {
    setMessages((current) =>
      current.map((message) => (message.id === id ? { ...message, ...change(message) } : message)),
    );
  }

  function open(id: string) {
    setSelectedId(id);
    update(id, () => ({ read: true }));
  }

  function back() {
    returnFocusTo.current = selectedId;
    setSelectedId(null);
  }

  function changeView(next: { mailboxId?: string; folder?: Folder }) {
    if (next.mailboxId !== undefined) setMailboxId(next.mailboxId);
    if (next.folder !== undefined) setFolder(next.folder);
    setSelectedId(null);
  }

  function act(action: ReaderAction) {
    if (!selected) return;
    const id = selected.id;
    if (action === "toggle-read") update(id, (message) => ({ read: !message.read }));
    if (action === "toggle-star") update(id, (message) => ({ starred: !message.starred }));
    if (action === "toggle-archive") {
      const archived = !selected.archived;
      update(id, () => ({ archived }));
      if (folder !== "starred") leaveSelection();
      toast(archived ? "已封存（僅存在本預覽）" : "已移回收件匣（僅存在本預覽）", {
        action: { label: "復原", onClick: () => update(id, () => ({ archived: !archived })) },
      });
    }
    if (action === "trash" || action === "restore" || action === "purge") {
      // Preview guard only; the real Worker must enforce the same mailbox manage ACL.
      if (!mailboxes.find((box) => box.id === selected.mailboxId)?.canManage) return;
      if (action === "trash" && selected.trashedAt === null) {
        update(id, () => ({ trashedAt: new Date().toISOString() }));
        leaveSelection();
        toast("已移到垃圾桶，保留 30 天（僅存在本預覽）", {
          action: { label: "復原", onClick: () => update(id, () => ({ trashedAt: null })) },
        });
      } else if (action === "restore" && selected.trashedAt !== null) {
        update(id, () => ({ trashedAt: null }));
        leaveSelection();
        toast("已還原到原資料夾（僅存在本預覽）");
      } else if (action === "purge" && selected.trashedAt !== null) {
        setMessages((current) => current.filter((message) => message.id !== id));
        leaveSelection();
        toast("已永久刪除這封範例信件");
      }
    }
  }

  function leaveSelection() {
    const index = visible.findIndex((message) => message.id === selectedId);
    const next = visible[index + 1] ?? visible[index - 1];
    returnFocusTo.current = next?.id ?? "";
    if (desktop && next) open(next.id);
    else setSelectedId(null);
  }

  const listPane = (
    <div ref={listRef} tabIndex={-1} className="flex min-h-0 flex-col outline-none">
      <div className="flex items-center gap-2 border-b border-border p-3">
        <div className="relative min-w-0 flex-1">
          <label htmlFor="mail-search" className="sr-only">
            搜尋信件
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="mail-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="寄件者、收件地址或主旨"
            maxLength={100}
            className="h-9 rounded-full bg-background pl-9"
          />
        </div>
        <Button
          variant={unreadOnly ? "default" : "outline"}
          size="sm"
          aria-pressed={unreadOnly}
          onClick={() => setUnreadOnly((value) => !value)}
          className="rounded-full"
        >
          未讀
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {scenario === "loading" ? (
          <output aria-label="正在讀取信件" className="grid gap-3 p-4">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-14 rounded-xl" />
            ))}
          </output>
        ) : scenario === "error" ? (
          <div className="p-4">
            <DataState
              status="error"
              message="範例錯誤：信件列表暫時無法讀取。"
              onRetry={onRetry}
            />
          </div>
        ) : visible.length === 0 ? (
          <div className="p-4">
            {filtered ? (
              <EmptyState
                icon={<MailSearch />}
                title="沒有符合的信件"
                description="目前只比對寄件者、收件地址與主旨。"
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
                description={`${mailboxName(mailboxId)}目前沒有這個資料夾的信。`}
              />
            )}
          </div>
        ) : (
          <MessageList
            messages={visible}
            selectedId={selectedId}
            showRecipient={mailboxId === ALL_MAILBOXES}
            label={`${mailboxName(mailboxId)}・${folderLabel[folder]}，${visible.length} 封`}
            onOpen={open}
          />
        )}
      </div>
    </div>
  );

  const reader = selected && (
    <MessageReader
      message={selected}
      mailboxLabel={mailboxName(selected.mailboxId)}
      canManage={mailboxes.find((box) => box.id === selected.mailboxId)?.canManage ?? false}
      shared={mailboxes.find((box) => box.id === selected.mailboxId)?.kind === "shared"}
      headingRef={headingRef}
      onAction={act}
      onBack={desktop ? undefined : back}
    />
  );

  return (
    <>
      <PageHeader
        title="收件匣"
        description="依收件信箱整理實驗室來信。只顯示你可存取的信箱；第一版只收信與整理，不提供寄信或回覆。"
      />
      <Notice tone={scenario === "unavailable" ? "warning" : "info"} className="mb-4 text-[13px]">
        {scenario === "unavailable"
          ? `信箱服務暫時無法連線。畫面保留 ${formatShortDate(checkedAt)} 的範例資料，操作不會送出。`
          : `最後更新 ${formatShortDate(checkedAt)}（範例時間）`}
      </Notice>
      {folder === "trash" && (
        <Notice className="mb-4 text-[13px]">
          垃圾桶保留 30 天，可還原或立即永久刪除。預覽不執行自動清理；共用信箱僅管理者可刪除與還原。
        </Notice>
      )}

      {!desktop && !readingOnPhone && (
        <div className="mb-3 grid gap-2">
          <MailboxSelect
            mailboxes={mailboxes}
            mailboxId={mailboxId}
            unread={unread}
            onMailbox={(id) => changeView({ mailboxId: id })}
          />
          <FilterTabs
            label="資料夾"
            value={folder}
            options={folderOptions}
            onChange={(value) => changeView({ folder: value })}
          />
        </div>
      )}

      <section
        aria-label="信件"
        className={cn(
          "overflow-hidden rounded-2xl border border-border bg-card",
          desktop &&
            "grid h-[calc(100dvh-15rem)] min-h-[560px] grid-cols-[220px_340px_minmax(0,1fr)]",
        )}
      >
        {desktop ? (
          <>
            <div className="min-h-0 border-r border-border bg-sidebar">
              <MailboxSidebar
                mailboxes={mailboxes}
                mailboxId={mailboxId}
                folder={folder}
                unread={unread}
                onMailbox={(id) => changeView({ mailboxId: id })}
                onFolder={(value) => changeView({ folder: value })}
              />
            </div>
            <div className="flex min-h-0 flex-col border-r border-border">{listPane}</div>
            <div className="min-h-0 overflow-y-auto">
              {reader ?? (
                <div className="grid h-full place-items-center p-8 text-center text-sm text-muted-foreground">
                  選擇一封信閱讀。可用 ↑↓ 或 j／k 在列表間移動。
                </div>
              )}
            </div>
          </>
        ) : (
          (reader ?? listPane)
        )}
      </section>
    </>
  );
}
