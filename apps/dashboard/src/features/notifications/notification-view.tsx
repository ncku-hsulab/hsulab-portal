import {
  Bell,
  Cable,
  Inbox,
  Megaphone,
  Server,
  Shield,
  TriangleAlert,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { Archive, ArchiveRestore, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { ActionRow, NavigationRow, RowIcon, Section } from "@ncku-hsulab/ui/list";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { Category, InboxItem } from "./client";

/** Each category's icon, the same in the list, the detail and 通知設定. */
export const categoryIcon: Record<Category, LucideIcon> = {
  account: UserRound,
  security: Shield,
  membership: UsersRound,
  mailbox: Inbox,
  connect: Cable,
  announcements: Megaphone,
  alerts: TriangleAlert,
  system: Server,
};

/** A notification's leading slot: its category's icon, with the unread dot beside it. */
export function NotificationLeading({ item }: { item: InboxItem }) {
  const Icon = categoryIcon[item.category] ?? Bell;
  return (
    <span className="relative flex items-center">
      <span
        aria-hidden
        className={cn(
          "absolute -left-[11px] size-2 rounded-full",
          item.readAt ? "bg-transparent" : "bg-primary",
        )}
      />
      <RowIcon icon={Icon} />
    </span>
  );
}

/**
 * A notification's body as written: one paragraph per line, and lines that start with 「・」 as
 * a list (an alert group's items). `clamp` is the list's two-line preview.
 */
export function NotificationBody({ text, clamp = false }: { text: string; clamp?: boolean }) {
  if (clamp)
    return (
      <span className="line-clamp-2 whitespace-pre-line">
        {text.replace(/\n・/g, "\n· ").trim()}
      </span>
    );
  const blocks: ReactNode[] = [];
  let items: string[] = [];
  const flush = () => {
    if (!items.length) return;
    blocks.push(
      <ul
        key={`list-${blocks.length}`}
        className="grid list-disc gap-1 pl-5 marker:text-muted-foreground"
      >
        {items.map((item, index) => (
          <li key={`${index}-${item}`}>{item}</li>
        ))}
      </ul>,
    );
    items = [];
  };
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("・")) items.push(trimmed.slice(1).trim());
    else {
      flush();
      if (trimmed) blocks.push(<p key={`p-${blocks.length}`}>{trimmed}</p>);
    }
  }
  flush();
  return <div className="grid gap-2 text-[15px] leading-relaxed">{blocks}</div>;
}

/** One notification: its full text, when, and where it leads. */
export function NotificationDetail({
  item,
  crumbs,
  onOpenLink,
  archived,
  onArchive,
}: {
  item: InboxItem;
  crumbs: { label: string; href: string; onNavigate?: () => void }[];
  onOpenLink: (url: string) => void;
  /** It is in 封存: the action moves it back to the inbox. */
  archived: boolean;
  onArchive: () => void;
}) {
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        size="medium"
        breadcrumbs={crumbs}
        title={item.title}
        subtitle={formatShortDate(item.createdAt)}
      />
      <Section label="內容">
        <li className="flex gap-3 px-4 py-3">
          <NotificationLeading item={{ ...item, readAt: item.readAt ?? item.createdAt }} />
          <div data-selectable="" className="min-w-0 flex-1">
            <NotificationBody text={item.body} />
          </div>
        </li>
      </Section>
      <Section label="動作">
        {item.url && (
          <NavigationRow
            icon={ArrowUpRight}
            title="前往"
            action
            onClick={() => onOpenLink(item.url!)}
          />
        )}
        {archived ? (
          <ActionRow icon={ArchiveRestore} label="移回收件匣" onClick={onArchive} />
        ) : (
          <ActionRow icon={Archive} label="封存" onClick={onArchive} />
        )}
      </Section>
    </>
  );
}
