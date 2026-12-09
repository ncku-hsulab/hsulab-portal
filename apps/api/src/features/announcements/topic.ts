import { z } from "zod";
import { defineTopic, type RenderContext } from "../notifications/topics.ts";

/** 公告's categories and their names (also the dashboard's). */
export const announcementCategories = [
  "UPDATE",
  "FEATURE",
  "NEW_APP",
  "MAINTENANCE",
  "REQUEST",
] as const;
export type AnnouncementCategoryKey = (typeof announcementCategories)[number];
export const categoryLabel: Record<AnnouncementCategoryKey, string> = {
  UPDATE: "更新",
  FEATURE: "新功能",
  NEW_APP: "新應用",
  MAINTENANCE: "維護",
  REQUEST: "請大家協助",
};

function formatTime(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("zh-TW", {
      timeZone,
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** 「維護時間：12/8（一）22:00 – 12/9（二）02:00」 in the reader's time zone. */
export function maintenanceLine(
  window: { start: string; end: string },
  context: Pick<RenderContext, "timeZone">,
): string {
  return `維護時間：${formatTime(window.start, context.timeZone)} – ${formatTime(window.end, context.timeZone)}`;
}

const announcementData = z.object({
  title: z.string().transform((value) => value.slice(0, 120)),
  /** One paragraph for the bell and push. */
  excerpt: z.string().transform((value) => value.slice(0, 200)),
  /** The plain-text body for email (links spelled out). */
  text: z.string().transform((value) => value.slice(0, 6000)),
  category: z.enum(announcementCategories).nullable(),
  maintenance: z.object({ start: z.iso.datetime(), end: z.iso.datetime() }).nullable(),
  push: z.boolean(),
  email: z.enum(["OFF", "OPT_IN", "FORCED"]),
});
export type AnnouncementNotice = z.infer<typeof announcementData>;

/**
 * A new announcement for its audience. The poster chooses push (on by default; each recipient's
 * switch still applies) and email: off, to those who turned on 公告 email, or, for an
 * administrator, 一定寄出 to everyone.
 */
export const announcementPosted = defineTopic({
  key: "announcement.posted",
  label: "公告",
  category: "announcements",
  data: announcementData,
  url: (subject) => `/announcements/a/${subject.id}`,
  render: (data, context) => ({
    title: data.category ? `${categoryLabel[data.category]}：${data.title}` : `公告：${data.title}`,
    body: [
      data.maintenance ? `${maintenanceLine(data.maintenance, context)}。` : "",
      context.actorName ? `${context.actorName}：` : "",
      data.excerpt,
    ].join(""),
  }),
  emailBody: (data, context) =>
    [
      `${context.actorName ?? "實驗室成員"} 發佈了一則公告「${data.title}」。`,
      data.maintenance ? maintenanceLine(data.maintenance, context) : "",
      data.text,
    ]
      .filter(Boolean)
      .join("\n\n"),
  channels: (data) => ({
    push: data.push ? undefined : "off",
    email: data.email === "OFF" ? "off" : data.email === "FORCED" ? "force" : undefined,
  }),
});
