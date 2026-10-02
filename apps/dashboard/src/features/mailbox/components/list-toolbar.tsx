import { Search, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { FilterTabs } from "@/components/filter-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { SelectedMailboxAddress } from "@/features/mailbox/components/mailbox-addresses";
import { folders, MailboxPicker } from "@/features/mailbox/components/mailbox-filters";
import { folderLabel, type Folder, type Mailbox } from "@/features/mailbox/model";

const folderOptions = folders.map((value) => ({ value, label: folderLabel[value] }));

function UnreadToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Button
      variant={on ? "default" : "outline"}
      size="sm"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className="h-9 shrink-0 rounded-full pointer-coarse:h-10"
    >
      未讀
    </Button>
  );
}

/**
 * Filters above the message list: mailbox and folder (unless a mailbox column shows them),
 * search, unread, and the addresses that deliver here. Phones fold search behind a button.
 */
export function ListToolbar({
  mailboxes,
  mailboxId,
  folder,
  unread,
  onMailbox,
  onFolder,
  query,
  onQuery,
  unreadOnly,
  onUnreadOnly,
  showMailboxPicker,
  collapsibleSearch,
  pickerSide,
  status,
}: {
  mailboxes: Mailbox[];
  mailboxId: string;
  folder: Folder;
  unread: (mailboxId: string) => number;
  onMailbox: (id: string) => void;
  onFolder: (folder: Folder) => void;
  query: string;
  onQuery: (query: string) => void;
  unreadOnly: boolean;
  onUnreadOnly: (on: boolean) => void;
  showMailboxPicker: boolean;
  collapsibleSearch: boolean;
  pickerSide: "bottom" | "left";
  /** A warning such as "service unavailable"; routine status lives at the end of the list. */
  status?: string;
}) {
  const reduced = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchShown = !collapsibleSearch || searchOpen || query !== "";

  useEffect(() => {
    if (collapsibleSearch && searchOpen) inputRef.current?.focus();
  }, [collapsibleSearch, searchOpen]);

  const searchField = (
    <div className="relative min-w-0 flex-1">
      <label htmlFor="mail-search" className="sr-only">
        搜尋信件
      </label>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        ref={inputRef}
        id="mail-search"
        type="search"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && collapsibleSearch && query === "") setSearchOpen(false);
        }}
        placeholder="寄件者、收件地址或主旨"
        maxLength={100}
        className="h-9 rounded-full bg-card pl-9"
      />
    </div>
  );

  const searchToggle = collapsibleSearch && (
    <button
      type="button"
      aria-expanded={searchShown}
      aria-controls="mail-search-row"
      aria-label={searchShown ? "收起搜尋" : "搜尋信件"}
      onClick={() => {
        if (searchShown) {
          onQuery("");
          setSearchOpen(false);
        } else setSearchOpen(true);
      }}
      className={cn(
        "relative grid size-10 shrink-0 place-items-center rounded-full border border-border bg-card transition-transform active:scale-95",
        query !== "" && "border-primary/40",
      )}
    >
      {searchShown ? (
        <X className="size-[18px]" aria-hidden />
      ) : (
        <Search className="size-[18px]" aria-hidden />
      )}
    </button>
  );

  return (
    <div className="grid gap-2.5 border-b border-border px-4 py-3">
      {showMailboxPicker && (
        <>
          <div className="flex items-center gap-2">
            <MailboxPicker
              mailboxes={mailboxes}
              mailboxId={mailboxId}
              unread={unread}
              onMailbox={onMailbox}
              side={pickerSide}
            />
            <UnreadToggle on={unreadOnly} onChange={onUnreadOnly} />
          </div>
          <FilterTabs
            label="資料夾"
            value={folder}
            options={folderOptions}
            onChange={onFolder}
            trailing={searchToggle}
          />
        </>
      )}

      <AnimatePresence initial={false}>
        {searchShown && (
          <motion.div
            id="mail-search-row"
            key="search"
            initial={reduced ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="-m-1 overflow-hidden p-1"
          >
            <div className="flex items-center gap-2">
              {searchField}
              {!showMailboxPicker && <UnreadToggle on={unreadOnly} onChange={onUnreadOnly} />}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <SelectedMailboxAddress mailbox={mailboxes.find((box) => box.id === mailboxId)} />

      {status && <p className="text-xs text-pretty text-warning">{status}</p>}
      {folder === "trash" && (
        <p className="text-xs text-pretty text-muted-foreground">
          垃圾桶保留 30 天，可還原或立即永久刪除。預覽不執行自動清理；共用信箱僅管理者可刪除與還原。
        </p>
      )}
    </div>
  );
}
