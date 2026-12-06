import { Ellipsis, Pencil, Pin, Trash2, Wrench } from "lucide-react";
import { createElement, useState } from "react";
import { toast } from "sonner";
import type { Crumb } from "@/components/breadcrumbs";
import { DeletionReview } from "@/components/deletion-review";
import { Section, ValueRow } from "@/components/list";
import { PageHeader } from "@/components/page-layout";
import { paneBar } from "@/components/split-panes";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import {
  deleteAnnouncement,
  getDeletion,
  type Announcement,
  type AnnouncementDeletion,
} from "./client";
import { AnnouncementBody } from "./markdown";
import {
  announcementError,
  authorName,
  categoryIcon,
  categoryLabel,
  postedWhen,
  windowState,
  windowText,
} from "./meta";

const emailText: Record<Announcement["delivery"]["email"], string> = {
  OFF: "未寄送",
  OPT_IN: "依個人設定",
  FORCED: "一定寄出",
};

/** 「所有人」, or the roles and people it names. */
export function audienceText(audience: Announcement["audience"]): string {
  if (audience.all) return "所有人";
  const names = [
    ...audience.roles.map((role) => role.name),
    ...audience.people.map((person) => person.displayName),
  ];
  if (!names.length) return "沒有對象";
  return names.length > 4
    ? `${names.slice(0, 4).join("、")} 等 ${names.length} 個`
    : names.join("、");
}

/** The maintenance window as a strip under the title: when, and whether it is on now. */
function MaintenanceStrip({
  window,
  now,
}: {
  window: { start: string; end: string };
  now: number;
}) {
  const state = windowState(window, now);
  return (
    <div
      className={cn(
        "mt-4 flex items-center gap-3 rounded-2xl px-4 py-3",
        state === "over" ? "bg-muted text-muted-foreground" : "bg-warning/12",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-xl",
          state === "over" ? "bg-background/60" : "bg-warning/18 text-warning",
        )}
      >
        <Wrench className="size-[18px]" />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-muted-foreground">
          {state === "now" ? "維護中" : state === "upcoming" ? "維護時間" : "維護已結束"}
        </span>
        <span className="block text-[16px] font-semibold tabular-nums">{windowText(window)}</span>
      </span>
    </div>
  );
}

/**
 * One announcement: the title, who posted it and when, the maintenance window up front, the body
 * as reading text, then who it is for and how it was sent. 編輯 for the author, 刪除 for the author
 * and administrators, both in the ⋯ menu; deleting shows what goes with it first.
 */
export function AnnouncementDetail({
  item,
  crumbs,
  now,
  onEdit,
  onDeleted,
  layout = "page",
}: {
  item: Announcement;
  crumbs: Crumb[];
  now: number;
  /** `pane`: the reader beside the list (from 1024 px): a bar with the menu, no page title. */
  layout?: "page" | "pane";
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [impact, setImpact] = useState<AnnouncementDeletion | null>(null);
  const [asking, setAsking] = useState(false);

  async function askDelete() {
    try {
      setImpact(await getDeletion(item.id));
      setAsking(true);
    } catch (failure) {
      toast.error(announcementError(failure, "暫時無法刪除，請稍後再試。"));
    }
  }

  const menu =
    item.can.edit || item.can.delete ? (
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="這則公告的選項"
          className="grid size-10 place-items-center rounded-full text-link hover:bg-muted data-[state=open]:bg-muted"
        >
          <Ellipsis className="size-5" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {item.can.edit && (
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil aria-hidden />
              編輯
            </DropdownMenuItem>
          )}
          {item.can.delete && (
            <DropdownMenuItem variant="destructive" onSelect={() => void askDelete()}>
              <Trash2 aria-hidden />
              刪除
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : undefined;

  const removed = impact
    ? [
        "這則公告",
        ...(impact.notifications ? [`${impact.notifications} 人收件匣裡的通知`] : []),
        ...(impact.pendingDeliveries
          ? [`${impact.pendingDeliveries} 則還沒送出的推播或 Email`]
          : []),
      ]
    : [];
  const kept = [
    ...(impact && impact.notifications - impact.unread > 0
      ? ["已送出的 Email 與推播仍在對方裝置上"]
      : []),
    "稽核紀錄",
  ];

  return (
    <>
      {layout === "pane" ? (
        <div data-scroll-inset="" className={cn(paneBar, "sticky top-0 z-10 justify-end bg-card")}>
          {menu}
        </div>
      ) : (
        <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title="公告" actions={menu} />
      )}
      <div className={layout === "pane" ? "mx-auto max-w-3xl px-8 py-6" : undefined}>
        <article aria-labelledby={`announcement-${item.id}`}>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 text-link">
              {createElement(categoryIcon(item.category), {
                className: "size-3.5",
                "aria-hidden": true,
              })}
              {categoryLabel(item.category)}
            </span>
            {item.pinned && (
              <span className="inline-flex items-center gap-1">
                <Pin className="size-3.5" aria-hidden />
                置頂
              </span>
            )}
            {item.expired && <span className="rounded-full bg-muted px-2 py-0.5">已下架</span>}
          </p>
          <h2
            id={`announcement-${item.id}`}
            className="mt-1.5 text-[24px] leading-tight font-bold tracking-tight sm:text-[28px]"
          >
            {item.title}
          </h2>
          <p className="mt-2 text-[14px] text-muted-foreground">
            {authorName(item)} ·{" "}
            <time dateTime={item.createdAt} title={formatDate(item.createdAt)}>
              {postedWhen(item.createdAt, now)}
            </time>
            {item.editedAt && " · 已編輯"}
          </p>
          {item.maintenance && <MaintenanceStrip window={item.maintenance} now={now} />}
          <AnnouncementBody body={item.body} className="mt-5" />
        </article>
        <div className="mt-8">
          <Section caption="對象">
            <ValueRow label="給" value={audienceText(item.audience)} stack />
            {item.expiresAt && (
              <ValueRow
                label={item.expired ? "已於" : "下架時間"}
                value={formatDate(item.expiresAt)}
                stack
              />
            )}
          </Section>
          {(item.mine || item.can.delete) && (
            <Section caption="發送" footer="發佈後對象與發送方式不能更改。">
              <ValueRow label="收到的人" value={`${item.delivery.recipients} 人`} />
              <ValueRow label="推播" value={item.delivery.push ? "已傳送" : "未傳送"} />
              <ValueRow label="Email" value={emailText[item.delivery.email]} />
            </Section>
          )}
        </div>
      </div>
      <DeletionReview
        open={asking}
        onOpenChange={setAsking}
        title={`刪除「${item.title}」？`}
        removed={removed}
        kept={kept}
        hold={Boolean(impact && impact.recipients > 10)}
        summary={impact ? `公告與 ${impact.notifications} 則通知會一起刪除。` : undefined}
        confirmLabel="刪除公告"
        onDelete={async () => {
          try {
            await deleteAnnouncement(item.id);
            toast.success("已刪除公告");
            onDeleted();
            return true;
          } catch (failure) {
            toast.error(announcementError(failure, "暫時無法刪除，請稍後再試。"));
            return false;
          }
        }}
      />
    </>
  );
}
