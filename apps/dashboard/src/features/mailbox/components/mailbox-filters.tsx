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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  ALL_MAILBOXES,
  folderLabel,
  type Folder,
  type MailboxKind,
  type PreviewMailbox,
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
  icon: LucideIcon;
  quarantine: boolean;
};

function choices(mailboxes: PreviewMailbox[]): MailboxChoice[] {
  return [
    { id: ALL_MAILBOXES, label: "全部可存取信箱", icon: Layers, quarantine: false },
    ...mailboxes.map((box) => ({
      id: box.id,
      label: box.label,
      detail: box.address,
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
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  count?: number;
  current: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={current}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        current
          ? "bg-sidebar-accent font-medium text-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-accent/60",
      )}
    >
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
  mailboxes: PreviewMailbox[];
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
    <nav aria-label="信箱與資料夾" className="flex h-full flex-col gap-5 overflow-y-auto p-3">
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
                onClick={() => onFolder(item)}
              />
            </li>
          ))}
        </ul>
      </div>
      {quarantine.length > 0 && (
        <div className="mt-auto border-t border-sidebar-border pt-3">
          <p className="mb-1.5 px-2.5 text-xs font-medium text-muted-foreground">另行授權</p>
          {quarantine.map((item) => (
            <NavButton
              key={item.id}
              icon={item.icon}
              label={item.label}
              detail={item.detail}
              count={unread(item.id)}
              current={mailboxId === item.id}
              onClick={() => onMailbox(item.id)}
            />
          ))}
        </div>
      )}
    </nav>
  );
}

/** Phone mailbox picker; folders use the shared FilterTabs beside it. */
export function MailboxSelect({
  mailboxes,
  mailboxId,
  unread,
  onMailbox,
}: {
  mailboxes: PreviewMailbox[];
  mailboxId: string;
  unread: (mailboxId: string) => number;
  onMailbox: (id: string) => void;
}) {
  const list = choices(mailboxes);
  return (
    <Select value={mailboxId} onValueChange={onMailbox}>
      <SelectTrigger aria-label="選擇信箱" className="h-10 w-full rounded-full bg-card">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectGroup>
          <SelectLabel>信箱</SelectLabel>
          {list
            .filter((item) => !item.quarantine)
            .map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.label}
                {unread(item.id) > 0 && ` · ${unread(item.id)} 未讀`}
              </SelectItem>
            ))}
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>另行授權</SelectLabel>
          {list
            .filter((item) => item.quarantine)
            .map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.label}
                {unread(item.id) > 0 && ` · ${unread(item.id)} 未讀`}
              </SelectItem>
            ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
