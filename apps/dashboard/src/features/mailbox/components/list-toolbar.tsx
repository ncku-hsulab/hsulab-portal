import { ListToolbar, type ToolbarFilter } from "@ncku-hsulab/ui/list-toolbar";
import { folders } from "@/features/mailbox/components/mailbox-filters";
import { ALL_MAILBOXES, folderLabel, type Folder, type Mailbox } from "@/features/mailbox/model";

const folderOptions = folders.map((value) => ({ value, label: folderLabel[value] }));

/**
 * The bar above the message list: the shared `ListToolbar` (docs/UI-PATTERNS.md §2). The
 * folders are its segmented scopes where they fit, a filter group in the narrow desktop pane,
 * and absent beside the mailbox column, which lists them. 信箱 (with more than one) and 未讀 are
 * filters.
 */
export function MailToolbar({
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
  folders: folderPlace,
  showMailboxFilter,
  placement,
  className,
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
  /** Where the folder choice goes: the segmented scopes, a filter group, or nowhere (a column). */
  folders: "scopes" | "filter" | "none";
  showMailboxFilter: boolean;
  /** `bar`: in a desktop pane's bar. */
  placement?: "page" | "bar";
  className?: string;
}) {
  const withCount = (label: string, id: string) => {
    const count = unread(id);
    return count ? `${label}（${count}）` : label;
  };
  const filters: ToolbarFilter[] = [
    ...(folderPlace === "filter"
      ? [
          {
            label: "資料夾",
            options: folderOptions,
            value: folder,
            onChange: (value: string) => onFolder(value as Folder),
          },
        ]
      : []),
    ...(showMailboxFilter && mailboxes.length > 1
      ? [
          {
            label: "信箱",
            options: [
              { value: ALL_MAILBOXES, label: withCount("全部信箱", ALL_MAILBOXES) },
              ...mailboxes.map((box) => ({ value: box.id, label: withCount(box.label, box.id) })),
            ],
            value: mailboxId,
            onChange: onMailbox,
          },
        ]
      : []),
    {
      label: "狀態",
      options: [
        { value: "all", label: "全部" },
        { value: "unread", label: "未讀" },
      ],
      value: unreadOnly ? "unread" : "all",
      onChange: (value: string) => onUnreadOnly(value === "unread"),
    },
  ];
  return (
    <ListToolbar
      tour="mailbox-toolbar"
      placement={placement}
      className={className}
      search={{ value: query, onChange: onQuery, placeholder: "寄件者、收件地址或主旨" }}
      scopes={
        folderPlace === "scopes"
          ? { label: "資料夾", value: folder, options: folderOptions, onChange: onFolder }
          : undefined
      }
      filters={filters}
    />
  );
}
