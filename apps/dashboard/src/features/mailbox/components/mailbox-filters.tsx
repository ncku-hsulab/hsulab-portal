import {
  Archive,
  ChevronsUpDown,
  Inbox,
  Layers,
  ShieldAlert,
  Star,
  Trash2,
  UserRound,
  UsersRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import {
  ALL_MAILBOXES,
  folderLabel,
  type Folder,
  type MailboxKind,
  type Mailbox,
} from "@/features/mailbox/model";
import { CopyAddressButton } from "@/features/mailbox/components/mailbox-addresses";

const kindIcon: Record<MailboxKind, LucideIcon> = {
  shared: UsersRound,
  personal: UserRound,
  quarantine: ShieldAlert,
};
const folderIcon: Record<Folder, LucideIcon> = {
  inbox: Inbox,
  starred: Star,
  archive: Archive,
  trash: Trash2,
};
export const folders: Folder[] = ["inbox", "starred", "archive", "trash"];

type MailboxChoice = {
  id: string;
  label: string;
  detail?: string;
  /** A real delivery address that members can copy and hand out. */
  address?: string;
  icon: LucideIcon;
  quarantine: boolean;
};

function choices(mailboxes: Mailbox[]): MailboxChoice[] {
  return [
    {
      id: ALL_MAILBOXES,
      label: "全部信箱",
      detail: "下列信箱的信一起看",
      icon: Layers,
      quarantine: false,
    },
    ...mailboxes.map((box) => ({
      id: box.id,
      label: box.label,
      detail: box.address,
      address: box.kind === "quarantine" ? undefined : box.address,
      icon: kindIcon[box.kind],
      quarantine: box.kind === "quarantine",
    })),
  ];
}

function NavButton({
  icon: Icon,
  label,
  detail,
  count,
  current,
  highlight,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  count?: number;
  current: boolean;
  /** Shared layout id so the current marker glides between items of one group. */
  highlight: string;
  onClick: () => void;
}) {
  const reduced = useReducedMotion();
  return (
    <button
      type="button"
      aria-pressed={current}
      onClick={onClick}
      className={cn(
        "relative isolate flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        current
          ? "font-medium text-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-accent/60",
      )}
    >
      {current && (
        <motion.span
          layoutId={highlight}
          aria-hidden
          className="absolute inset-0 -z-10 rounded-lg bg-sidebar-accent"
          transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 42 }}
        />
      )}
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {detail && (
          <span className="block truncate text-[11px] font-normal text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
      {count ? (
        <span className="rounded-full bg-primary px-1.5 text-[11px] leading-5 font-medium text-primary-foreground tabular-nums">
          <span className="sr-only">未讀 </span>
          {count}
        </span>
      ) : null}
    </button>
  );
}

/** Desktop column: which mailbox, then which folder. */
export function MailboxSidebar({
  mailboxes,
  mailboxId,
  folder,
  unread,
  onMailbox,
  onFolder,
}: {
  mailboxes: Mailbox[];
  mailboxId: string;
  folder: Folder;
  unread: (mailboxId: string) => number;
  onMailbox: (id: string) => void;
  onFolder: (folder: Folder) => void;
}) {
  const list = choices(mailboxes);
  const quarantine = list.filter((item) => item.quarantine);
  const regular = list.filter((item) => !item.quarantine);
  return (
    <nav
      aria-label="信箱與資料夾"
      className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-3 pt-4"
    >
      <div>
        <p className="mb-1.5 px-2.5 text-xs font-medium text-muted-foreground">信箱</p>
        <ul className="grid gap-0.5">
          {regular.map((item) => (
            <li key={item.id}>
              <NavButton
                icon={item.icon}
                label={item.label}
                detail={item.detail}
                count={unread(item.id)}
                current={mailboxId === item.id}
                highlight="mailbox-nav-box"
                onClick={() => onMailbox(item.id)}
              />
            </li>
          ))}
        </ul>
      </div>
      <div>
        <p className="mb-1.5 px-2.5 text-xs font-medium text-muted-foreground">資料夾</p>
        <ul className="grid gap-0.5">
          {folders.map((item) => (
            <li key={item}>
              <NavButton
                icon={folderIcon[item]}
                label={folderLabel[item]}
                current={folder === item}
                highlight="mailbox-nav-folder"
                onClick={() => onFolder(item)}
              />
            </li>
          ))}
        </ul>
      </div>
      {quarantine.length > 0 && (
        <div className="mt-auto border-t border-border pt-3">
          <p className="mb-1.5 px-2.5 text-xs font-medium text-muted-foreground">另行授權</p>
          {quarantine.map((item) => (
            <NavButton
              key={item.id}
              icon={item.icon}
              label={item.label}
              detail={item.detail}
              count={unread(item.id)}
              current={mailboxId === item.id}
              highlight="mailbox-nav-box"
              onClick={() => onMailbox(item.id)}
            />
          ))}
        </div>
      )}
    </nav>
  );
}

/**
 * Mailbox picker for screens without the mailbox column. Each mailbox shows its address with
 * a copy button, so members can see which addresses reach them where they choose a mailbox.
 */
export function MailboxPicker({
  mailboxes,
  mailboxId,
  unread,
  onMailbox,
  side,
}: {
  mailboxes: Mailbox[];
  mailboxId: string;
  unread: (mailboxId: string) => number;
  onMailbox: (id: string) => void;
  side: "bottom" | "left";
}) {
  const reduced = useReducedMotion();
  const list = choices(mailboxes);
  const current = list.find((item) => item.id === mailboxId) ?? list[0];
  if (!current) return null;
  const CurrentIcon = current.icon;
  const currentUnread = unread(current.id);

  const option = (item: MailboxChoice) => {
    const Icon = item.icon;
    const selected = item.id === mailboxId;
    const count = unread(item.id);
    return (
      <li key={item.id} className="flex items-center gap-1">
        <SheetClose asChild>
          <button
            type="button"
            aria-pressed={selected}
            onClick={() => onMailbox(item.id)}
            className="relative isolate flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {selected && (
              <motion.span
                layoutId="mailbox-picker-current"
                aria-hidden
                className="absolute inset-0 -z-10 rounded-xl bg-accent"
                transition={
                  reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 42 }
                }
              />
            )}
            <Icon className="size-[18px] shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate text-[15px]", selected && "font-medium")}>
                {item.label}
              </span>
              <span
                className={cn(
                  "block truncate text-xs text-muted-foreground",
                  item.address && "font-mono",
                )}
              >
                {item.detail}
              </span>
            </span>
            {count > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-[11px] leading-5 font-medium text-primary-foreground tabular-nums">
                {count}
                <span className="sr-only"> 封未讀</span>
              </span>
            )}
          </button>
        </SheetClose>
        {item.address ? (
          <CopyAddressButton address={item.address} />
        ) : (
          <span className="size-8 shrink-0 pointer-coarse:size-10" aria-hidden />
        )}
      </li>
    );
  };

  return (
    <Sheet>
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label={`信箱：${current.label}${currentUnread ? `，${currentUnread} 封未讀` : ""}，切換信箱`}
          className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full border border-input bg-card px-3.5 text-left text-sm shadow-xs transition-colors hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none pointer-coarse:h-11"
        >
          <CurrentIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate font-medium">{current.label}</span>
          {currentUnread > 0 && (
            <span className="text-xs text-muted-foreground tabular-nums" aria-hidden>
              {currentUnread} 未讀
            </span>
          )}
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </SheetTrigger>
      <SheetContent
        side={side}
        className={cn(
          "gap-0 px-3",
          side === "bottom"
            ? "max-h-[85dvh] rounded-t-[28px] border-0 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
            : "w-80 pt-2 pb-4",
        )}
      >
        {side === "bottom" && (
          <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" aria-hidden />
        )}
        <SheetTitle className="px-3 pt-4 text-base">信箱</SheetTitle>
        <SheetDescription className="px-3 pt-1 text-[13px]">
          寄到下列地址的信會出現在對應信箱；可複製地址提供給寄件者。
        </SheetDescription>
        <div className="mt-3 min-h-0 overflow-y-auto">
          <ul className="grid gap-0.5">{list.filter((item) => !item.quarantine).map(option)}</ul>
          {list.some((item) => item.quarantine) && (
            <>
              <p className="mt-4 mb-1 px-3 text-xs font-medium text-muted-foreground">另行授權</p>
              <ul className="grid gap-0.5">{list.filter((item) => item.quarantine).map(option)}</ul>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
