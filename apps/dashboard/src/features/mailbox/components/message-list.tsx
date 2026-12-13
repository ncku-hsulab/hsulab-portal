import { Archive, ArchiveRestore, Paperclip, Star } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useId, type KeyboardEvent } from "react";
import { VirtualList } from "@ncku-hsulab/ui/virtual-list";
import { SwipeRow } from "@ncku-hsulab/ui/swipe-row";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { MailMessage } from "@/features/mailbox/model";

/** Arrow keys and j/k move between rows; Enter or Space opens the focused one. */
function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
  const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key];
  const list = event.currentTarget.closest("ul[aria-label]");
  if (!step || !list) return;
  const rows = [...list.querySelectorAll<HTMLButtonElement>("[data-mail-row]")];
  const index = rows.indexOf(event.currentTarget);
  const next = rows[Math.min(rows.length - 1, Math.max(0, index + step))];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

export function MessageList({
  messages,
  selectedId,
  showRecipient,
  label,
  onOpen,
  onArchive,
  complete = true,
  getScrollElement,
}: {
  messages: MailMessage[];
  selectedId: string | null;
  /** Shows which address received each message when several mailboxes are mixed. */
  showRecipient: boolean;
  label: string;
  onOpen: (id: string) => void;
  onArchive: (message: MailMessage) => Promise<void>;
  /** False while older pages may still load. */
  complete?: boolean;
  /** The pane that scrolls the list on wide screens; phones scroll the shell. */
  getScrollElement?: () => HTMLElement | null;
}) {
  const highlight = useId();
  const reduced = useReducedMotion();
  return (
    <VirtualList
      items={messages}
      getKey={(message) => message.id}
      estimateSize={77}
      label={label}
      complete={complete}
      getScrollElement={getScrollElement}
      className={messages[0]?.trashedAt ? "divide-y divide-border" : undefined}
      renderItem={(message) => {
        const current = message.id === selectedId;
        const row = (
          <button
            type="button"
            data-mail-row
            data-mail-id={message.id}
            aria-current={current ? "true" : undefined}
            onClick={() => onOpen(message.id)}
            onKeyDown={moveFocus}
            className={cn(
              "relative isolate flex w-full gap-3 px-4 py-3 text-left transition-colors focus-visible:z-10 focus-inset",
              !current && "hover:bg-muted/70",
            )}
          >
            {current && (
              <m.span
                layoutId={highlight}
                aria-hidden
                className="absolute inset-0 -z-10 bg-accent"
                transition={
                  reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 44 }
                }
              />
            )}
            <span className="mt-1.5 w-2 shrink-0" aria-hidden>
              {!message.read && <span className="block size-2 rounded-full bg-primary" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-sm",
                    message.read ? "text-foreground/80" : "font-semibold",
                  )}
                >
                  {!message.read && <span className="sr-only">未讀，</span>}
                  {message.from.name || message.from.address}
                </span>
                <time
                  dateTime={message.receivedAt}
                  className="shrink-0 text-xs text-muted-foreground tabular-nums"
                >
                  {formatShortDate(message.receivedAt)}
                </time>
              </span>
              <span
                className={cn(
                  "mt-0.5 block truncate text-[13px]",
                  message.read ? "text-muted-foreground" : "font-medium text-foreground",
                )}
              >
                {message.subject}
              </span>
              <span className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">
                  {showRecipient ? `→ ${message.recipient}` : message.body.split("\n")[0]}
                </span>
                {message.attachments.length > 0 && (
                  <span className="flex shrink-0 items-center gap-0.5">
                    <Paperclip className="size-3.5" aria-hidden />
                    <span className="sr-only">附件</span>
                    {message.attachments.length}
                  </span>
                )}
                {message.starred && (
                  <Star
                    className="size-3.5 shrink-0 fill-warning text-warning"
                    aria-label="已加星號"
                  />
                )}
              </span>
            </span>
          </button>
        );
        if (message.trashedAt !== null) return row;
        // VirtualList owns the accessible list item and its position. SwipeRow renders
        // its own li, so keep its inner list presentational (no second list announced).
        return (
          <ul role="presentation">
            <SwipeRow
              name={`信件：${message.subject}`}
              inset={36}
              primary={
                message.archived
                  ? { label: "移回收件匣", icon: ArchiveRestore, tone: "primary" }
                  : { label: "封存", icon: Archive, tone: "primary" }
              }
              onDelete={() => onArchive(message)}
            >
              {row}
            </SwipeRow>
          </ul>
        );
      }}
    />
  );
}
