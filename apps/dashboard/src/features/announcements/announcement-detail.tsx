import { Pencil, Pin, Trash2 } from "lucide-react";
import { NavMoreMenu } from "@ncku-hsulab/ui/nav-actions";
import { MaintenanceStrip } from "./maintenance-line";
import { createElement, useState } from "react";
import { toast } from "sonner";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { PageState } from "@ncku-hsulab/ui/loading";
import { DetailHeaderSkeleton, ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { paneBar } from "@ncku-hsulab/ui/split-panes";
import { DropdownMenuItem } from "@ncku-hsulab/ui/dropdown-menu";
import { formatDate } from "@ncku-hsulab/ui/lib/format";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  deleteAnnouncement,
  getDeletion,
  type Announcement,
  type AnnouncementDeletion,
} from "./client";
import { AnnouncementBody } from "./markdown";
import { announcementError, authorName, categoryIcon, categoryLabel, postedWhen } from "./meta";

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

/**
 * One announcement, read like one: the title, then one muted line (who, when, the category), the
 * maintenance window as a strip under it, the body as reading text, then who it is for and how it
 * was sent. 編輯 for the author, 刪除 for the author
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
  /** Undefined while it loads: the bar stays, the body is one PageState with the content. */
  item: Announcement | undefined;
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
    if (!item) return;
    try {
      setImpact(await getDeletion(item.id));
      setAsking(true);
    } catch (failure) {
      toast.error(announcementError(failure, "暫時無法刪除，請稍後再試。"));
    }
  }

  const menu =
    item && (item.can.edit || item.can.delete) ? (
      <NavMoreMenu label="這則公告的選項" contentClassName="w-44">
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
      </NavMoreMenu>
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
      <PageState
        status={item ? "ready" : "loading"}
        skeleton={
          <div className={layout === "pane" ? "mx-auto max-w-3xl px-8 py-6" : undefined}>
            <DetailHeaderSkeleton leading="none" />
            <ListSkeleton variant="value" rows={3} />
          </div>
        }
      >
        {item && (
          <>
            <div className={layout === "pane" ? "mx-auto max-w-3xl px-8 py-6" : undefined}>
              <article aria-labelledby={`announcement-${item.id}`}>
                <h2
                  id={`announcement-${item.id}`}
                  className="text-[24px] leading-tight font-semibold tracking-tight sm:text-[28px]"
                >
                  {item.pinned && (
                    <Pin
                      className="mr-2 inline size-[0.7em] -translate-y-[0.08em] fill-current text-link"
                      aria-label="置頂"
                    />
                  )}
                  {item.title}
                </h2>
                <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-[14px] text-muted-foreground">
                  <span>{authorName(item)}</span>
                  <span aria-hidden>·</span>
                  <time dateTime={item.createdAt} title={formatDate(item.createdAt)}>
                    {postedWhen(item.createdAt, now)}
                  </time>
                  <span aria-hidden>·</span>
                  <span className="inline-flex items-center gap-1">
                    {createElement(categoryIcon(item.category), {
                      className: "size-3.5",
                      "aria-hidden": true,
                    })}
                    {categoryLabel(item.category)}
                  </span>
                  {item.editedAt && (
                    <>
                      <span aria-hidden>·</span>
                      <span>已編輯</span>
                    </>
                  )}
                  {item.expired && (
                    <>
                      <span aria-hidden>·</span>
                      <span>已下架</span>
                    </>
                  )}
                </p>
                {item.maintenance && (
                  <MaintenanceStrip window={item.maintenance} now={now} className="mt-4" />
                )}
                <AnnouncementBody body={item.body} className="mt-5" />
              </article>
              <div className="mt-8">
                <Section caption="對象">
                  <ValueRow label="給" detail={audienceText(item.audience)} detailLines={2} />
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
        )}
      </PageState>
    </>
  );
}
