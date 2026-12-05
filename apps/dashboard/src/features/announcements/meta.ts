import {
  AppWindow,
  HandHelping,
  Megaphone,
  RefreshCcw,
  Sparkles,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { ApiError } from "@/api/client";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import type { AnnouncementSummary, Category } from "./client";

/** The categories in the order the composer offers them (the API's names). */
export const categories: { value: Category; label: string; icon: LucideIcon }[] = [
  { value: "UPDATE", label: "更新", icon: RefreshCcw },
  { value: "FEATURE", label: "新功能", icon: Sparkles },
  { value: "NEW_APP", label: "新應用", icon: AppWindow },
  { value: "MAINTENANCE", label: "維護", icon: Wrench },
  { value: "REQUEST", label: "請大家協助", icon: HandHelping },
];
export const categoryLabel = (value: Category | null) =>
  categories.find((item) => item.value === value)?.label ?? "公告";
export const categoryIcon = (value: Category | null): LucideIcon =>
  categories.find((item) => item.value === value)?.icon ?? Megaphone;

/** 「剛剛」「3 小時前」, older ones as a short date. */
export function postedWhen(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小時前`;
  return formatShortDate(iso);
}

const dayTime = new Intl.DateTimeFormat("zh-TW", {
  month: "numeric",
  day: "numeric",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const timeOnly = new Intl.DateTimeFormat("zh-TW", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** 「12/8（週一）22:00 – 02:00」: the end's date only when it is another day. */
export function windowText(window: { start: string; end: string }): string {
  const start = new Date(window.start);
  const end = new Date(window.end);
  return `${dayTime.format(start)} – ${(sameDay(start, end) ? timeOnly : dayTime).format(end)}`;
}

/** Where a maintenance window stands now. */
export function windowState(
  window: { start: string; end: string },
  now = Date.now(),
): "upcoming" | "now" | "over" {
  if (now < Date.parse(window.start)) return "upcoming";
  return now < Date.parse(window.end) ? "now" : "over";
}

export const authorName = (item: Pick<AnnouncementSummary, "author" | "mine">) =>
  item.mine ? "你" : (item.author?.displayName ?? "已移除的帳號");

/** The API's refusals in a line each. */
export function announcementError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return errorMessage(error, fallback);
  switch (error.code) {
    case "rate_limited": {
      const body = error.body as
        | { retryAt?: string; limit?: number; scope?: "hour" | "day" | "site" }
        | undefined;
      const at = body?.retryAt ? dayTime.format(new Date(body.retryAt)) : null;
      const then = at ? `，${at} 後可以再發佈` : "";
      const limit = body?.limit ?? "幾";
      if (body?.scope === "site") return `今天全站的公告已達上限${then}。`;
      if (body?.scope === "hour") return `一小時最多發佈 ${limit} 則${then}。`;
      return `一天最多發佈 ${limit} 則${then}。`;
    }
    case "audience_empty":
      return "請選擇要給誰看。";
    case "unknown_role":
    case "unknown_person":
      return "有對象已不存在，請重新選擇。";
    case "invalid_link":
      return "連結只能是 https、mailto 或入口內的頁面。";
    case "expiry_in_past":
      return "下架時間要在現在之後。";
    case "email_force_admin_only":
      return "只有管理員可以設定一定寄出。";
    case "pin_admin_only":
      return "只有管理員可以置頂。";
    case "not_found":
      return "這則公告已刪除。";
    case "body_too_large":
      return "內容太長，請縮短後再發佈。";
    default:
      return errorMessage(error, fallback);
  }
}
