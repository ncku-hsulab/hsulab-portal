import {
  Archive,
  Inbox,
  Layers,
  ShieldAlert,
  Star,
  Trash2,
  UserRound,
  UsersRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  ALL_MAILBOXES,
  folderLabel,
  type Folder,
  type MailboxKind,
  type Mailbox,
} from "@/features/mailbox/model";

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
        "relative isolate flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        current
          ? "font-medium text-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-accent/60",
      )}
    >
      {current && (
        <m.span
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
