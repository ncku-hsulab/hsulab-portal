import { useQuery } from "@tanstack/react-query";
import { Mail, Pin, Send, Timer, Wrench } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { createElement, useState, type FormEvent } from "react";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import {
  FieldRow,
  Section,
  ToggleRow,
  ValueRow,
  insetControl,
  sectionSurface,
} from "@ncku-hsulab/ui/list";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { SaveBar } from "@ncku-hsulab/ui/settings-page";
import { Input } from "@ncku-hsulab/ui/input";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { audienceText } from "./announcement-detail";
import { AudiencePicker } from "./audience-picker";
import {
  getReach,
  type Announcement,
  type AnnouncementOptions,
  type AnnouncementPatch,
  type Audience,
  type Category,
  type NewAnnouncement,
} from "./client";
import { AnnouncementBody } from "./markdown";
import { MaintenanceStrip } from "./maintenance-line";
import { announcementError, categories, categoryIcon, categoryLabel } from "./meta";

const HOUR = 3_600_000;

/** A `datetime-local` value (local time, minutes) for a Date. */
function localInput(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}
const fromLocal = (value: string) => (value ? new Date(value).toISOString() : null);
const nextHour = (offsetHours: number) => {
  const date = new Date(Date.now() + offsetHours * HOUR);
  date.setMinutes(0, 0, 0);
  return localInput(date);
};

type Draft = {
  title: string;
  body: string;
  category: Category | "";
  pinned: boolean;
  maintenanceOn: boolean;
  start: string;
  end: string;
  expiryOn: boolean;
  expiresAt: string;
  audience: Audience;
  push: boolean;
  email: boolean;
  force: boolean;
};

const blank: Draft = {
  title: "",
  body: "",
  category: "",
  pinned: false,
  maintenanceOn: false,
  start: "",
  end: "",
  expiryOn: false,
  expiresAt: "",
  audience: { all: true, roleIds: [], userIds: [] },
  push: true,
  email: false,
  force: false,
};

function fromAnnouncement(item: Announcement): Draft {
  return {
    ...blank,
    title: item.title,
    body: item.body,
    category: item.category ?? "",
    pinned: item.pinned,
    maintenanceOn: Boolean(item.maintenance),
    start: item.maintenance ? localInput(new Date(item.maintenance.start)) : "",
    end: item.maintenance ? localInput(new Date(item.maintenance.end)) : "",
    expiryOn: Boolean(item.expiresAt),
    expiresAt: item.expiresAt ? localInput(new Date(item.expiresAt)) : "",
  };
}

/** Why the draft cannot go on yet, in a line; null when it can. */
function problemOf(draft: Draft, editing: boolean): string | null {
  if (!draft.title.trim()) return "請輸入標題。";
  if (!draft.body.trim()) return "請輸入內容。";
  if (draft.maintenanceOn && (!draft.start || !draft.end)) return "請選擇維護的開始與結束時間。";
  if (draft.maintenanceOn && Date.parse(draft.end) <= Date.parse(draft.start))
    return "維護結束要晚於開始。";
  if (draft.expiryOn && (!draft.expiresAt || Date.parse(draft.expiresAt) <= Date.now()))
    return "下架時間要在現在之後。";
  if (
    !editing &&
    !draft.audience.all &&
    !draft.audience.roleIds.length &&
    !draft.audience.userIds.length
  )
    return "請選擇要給誰看。";
  return null;
}

function fields(draft: Draft) {
  return {
    title: draft.title.trim(),
    body: draft.body.trim(),
    category: draft.category || null,
    maintenance:
      draft.maintenanceOn && draft.start && draft.end
        ? { start: fromLocal(draft.start)!, end: fromLocal(draft.end)! }
        : null,
    expiresAt: draft.expiryOn ? fromLocal(draft.expiresAt) : null,
  };
}

/**
 * 新增公告 (fill in → 預覽 → 發佈) and 編輯 (the text, category, times and pin; the audience and
 * delivery are fixed once posted). The Email row says who will actually get it before posting.
 */
export function ComposeView({
  options,
  editing,
  crumbs,
  onPost,
  onSave,
}: {
  options: AnnouncementOptions;
  /** The announcement being edited; none when posting a new one. */
  editing?: Announcement | undefined;
  crumbs: Crumb[];
  onPost: (input: NewAnnouncement) => Promise<void>;
  onSave: (patch: AnnouncementPatch) => Promise<void>;
}) {
  const reduced = useReducedMotion();
  const [draft, setDraft] = useState<Draft>(() =>
    editing
      ? fromAnnouncement(editing)
      : options.poster.canTargetAll
        ? blank
        : { ...blank, audience: { all: false, roleIds: [], userIds: [] } },
  );
  const [step, setStep] = useState<"form" | "review">("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The preview's 「維護中」 reads the time the composer opened.
  const [openedAt] = useState(() => Date.now());
  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError("");
  };
  const { poster } = options;
  const problem = problemOf(draft, Boolean(editing));
  const reach = useQuery({
    queryKey: ["announcements", "reach", draft.audience],
    queryFn: ({ signal }) => getReach(draft.audience, signal),
    enabled: !editing,
    staleTime: 30_000,
  });
  const people = reach.data?.recipients;

  const emailDetail = !reach.data
    ? undefined
    : draft.force
      ? `將寄給 ${reach.data.emailVerified} 人`
      : reach.data.emailOptIn === reach.data.recipients
        ? `將寄給 ${reach.data.emailOptIn} 人`
        : `將寄給 ${reach.data.emailOptIn} 人（其他人未開啟公告 Email）`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (problem) {
      setError(problem);
      return;
    }
    if (!editing && step === "form") {
      setStep("review");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (editing) {
        const next = fields(draft);
        await onSave({ ...next, ...(poster.canPin ? { pinned: draft.pinned } : {}) });
      } else
        await onPost({
          ...fields(draft),
          pinned: poster.canPin && draft.pinned,
          audience: draft.audience.all ? { all: true, roleIds: [], userIds: [] } : draft.audience,
          push: draft.push,
          email: !draft.email ? "OFF" : draft.force && poster.canForceEmail ? "FORCED" : "OPT_IN",
        });
    } catch (failure) {
      setError(announcementError(failure, editing ? "暫時無法儲存。" : "暫時無法發佈。"));
    } finally {
      setBusy(false);
    }
  }

  const preview = fields(draft);
  const title = editing ? "編輯公告" : step === "review" ? "預覽" : "新增公告";

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title={title}
        info={
          step === "review"
            ? "對象會在收件匣看到這則公告；推播與 Email 依下面的設定。"
            : editing
              ? "修改不會再通知一次。"
              : `一天最多發佈 ${poster.dailyLimit} 則。`
        }
      />
      <m.div
        key={step}
        initial={reduced ? false : { opacity: 0, x: step === "review" ? 24 : -24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        {step === "review" ? (
          <>
            <article className={cn(sectionSurface, "px-4 py-5 sm:px-6")}>
              <h2 className="text-[22px] leading-tight font-semibold tracking-tight">
                {preview.title}
              </h2>
              <p className="mt-1.5 inline-flex items-center gap-1 text-[14px] text-muted-foreground">
                {createElement(categoryIcon(preview.category), {
                  className: "size-3.5",
                  "aria-hidden": true,
                })}
                {categoryLabel(preview.category)}
              </p>
              {preview.maintenance && (
                <MaintenanceStrip window={preview.maintenance} now={openedAt} className="mt-3" />
              )}
              <AnnouncementBody body={preview.body} className="mt-4" />
            </article>
            <Section caption="發送" className="mt-6">
              <ValueRow
                label="給"
                detailLines={2}
                detail={`${audienceText({
                  all: draft.audience.all,
                  roles: options.roles.filter((role) => draft.audience.roleIds.includes(role.id)),
                  people: options.people.filter((person) =>
                    draft.audience.userIds.includes(person.id),
                  ),
                })}${people !== undefined ? `（${people} 人）` : ""}`}
              />
              <ValueRow label="收件匣" value="一定會收到" />
              <ValueRow label="推播" value={draft.push ? "依每個人的設定" : "不傳送"} />
              <ValueRow
                label="Email"
                detailLines={2}
                detail={draft.email ? (emailDetail ?? "計算中…") : "不寄送"}
              />
              {preview.expiresAt && (
                <ValueRow
                  label="下架時間"
                  value={new Date(preview.expiresAt).toLocaleString("zh-TW")}
                />
              )}
              {draft.pinned && poster.canPin && <ValueRow label="置頂" value="是" />}
            </Section>
          </>
        ) : (
          <>
            <Section caption="內容">
              <FieldRow id="announcement-title" label="標題">
                <Input
                  id="announcement-title"
                  value={draft.title}
                  onChange={(event) => set({ title: event.target.value })}
                  maxLength={120}
                  placeholder="例如：NAS 週六晚上維護"
                  className={insetControl}
                  required
                />
              </FieldRow>
              <FieldRow id="announcement-category" label="類別">
                <select
                  id="announcement-category"
                  value={draft.category}
                  onChange={(event) => set({ category: event.target.value as Category | "" })}
                  className={cn(insetControl, "cursor-pointer appearance-none text-link")}
                >
                  <option value="">不分類</option>
                  {categories.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </FieldRow>
              <FieldRow
                id="announcement-body"
                label="內文"
                stacked
                info="支援 **粗體**、*斜體*、`代碼`、以「- 」開頭的清單，以及 [文字](https://…) 連結；網址也會自動變成連結。"
              >
                <textarea
                  id="announcement-body"
                  value={draft.body}
                  onChange={(event) => set({ body: event.target.value })}
                  maxLength={10_000}
                  rows={8}
                  placeholder="要讓大家知道什麼？"
                  className="field-sizing-content min-h-40 w-full resize-none border-0 bg-transparent pb-3 text-[15.5px] leading-7 outline-none placeholder:text-muted-foreground/70"
                  required
                />
              </FieldRow>
            </Section>

            {!editing && (
              <AudiencePicker
                options={options}
                canTargetAll={poster.canTargetAll}
                value={draft.audience}
                onChange={(audience) => set({ audience })}
              />
            )}

            {!editing && (
              <Section caption="發送" footer="收件匣一定會收到；發佈後不能更改。">
                <ToggleRow
                  icon={Send}
                  label="推播"
                  info="依每個人的推播設定，關掉公告推播的人不會收到。"
                  detail={
                    reach.data?.pushOff ? `${reach.data.pushOff} 人關閉了公告推播` : undefined
                  }
                  checked={draft.push}
                  onChange={(push) => set({ push })}
                />
                <ToggleRow
                  icon={Mail}
                  label="Email"
                  detail={draft.email ? emailDetail : undefined}
                  checked={draft.email}
                  onChange={(email) => set({ email, force: email && draft.force })}
                />
                {poster.canForceEmail && draft.email && (
                  <ToggleRow
                    label="一定寄出"
                    info="不論對方是否開啟公告 Email 都寄送，用於維護或重要變更。"
                    checked={draft.force}
                    onChange={(force) => set({ force })}
                  />
                )}
              </Section>
            )}

            <Section caption="選項">
              <ToggleRow
                icon={Wrench}
                label="維護時間"
                info="在公告最上面顯示開始與結束時間。"
                checked={draft.maintenanceOn}
                onChange={(maintenanceOn) =>
                  set({
                    maintenanceOn,
                    ...(maintenanceOn && !draft.start
                      ? {
                          start: nextHour(24),
                          end: nextHour(26),
                          category: draft.category || "MAINTENANCE",
                        }
                      : {}),
                  })
                }
              />
              {draft.maintenanceOn && (
                <>
                  <FieldRow id="announcement-start" label="開始">
                    <input
                      id="announcement-start"
                      type="datetime-local"
                      value={draft.start}
                      onChange={(event) => set({ start: event.target.value })}
                      className={cn(insetControl, "text-link")}
                    />
                  </FieldRow>
                  <FieldRow id="announcement-end" label="結束">
                    <input
                      id="announcement-end"
                      type="datetime-local"
                      value={draft.end}
                      min={draft.start || undefined}
                      onChange={(event) => set({ end: event.target.value })}
                      className={cn(insetControl, "text-link")}
                    />
                  </FieldRow>
                </>
              )}
              <ToggleRow
                icon={Timer}
                label="自動下架"
                info="到時從列表移除，連結仍可開啟。"
                checked={draft.expiryOn}
                onChange={(expiryOn) =>
                  set({
                    expiryOn,
                    ...(expiryOn && !draft.expiresAt
                      ? {
                          expiresAt:
                            draft.maintenanceOn && draft.end ? draft.end : nextHour(24 * 7),
                        }
                      : {}),
                  })
                }
              />
              {draft.expiryOn && (
                <FieldRow id="announcement-expiry" label="下架時間">
                  <input
                    id="announcement-expiry"
                    type="datetime-local"
                    value={draft.expiresAt}
                    onChange={(event) => set({ expiresAt: event.target.value })}
                    className={cn(insetControl, "text-link")}
                  />
                </FieldRow>
              )}
              {poster.canPin && (
                <ToggleRow
                  icon={Pin}
                  label="置頂"
                  checked={draft.pinned}
                  onChange={(pinned) => set({ pinned })}
                />
              )}
            </Section>
          </>
        )}
      </m.div>
      <SaveBar
        label={editing ? "儲存" : step === "form" ? "預覽" : "發佈"}
        busy={busy}
        error={error}
        {...(step === "review"
          ? { secondary: { label: "上一步", onClick: () => setStep("form") } }
          : {})}
      />
    </form>
  );
}
