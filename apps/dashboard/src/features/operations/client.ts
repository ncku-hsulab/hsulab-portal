import { request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export async function loadServiceStatus(
  signal: AbortSignal,
): Promise<components["schemas"]["ServiceStatus"]> {
  return parseAs(schemas.ServiceStatus)(await request("/admin/status", { signal }));
}

export type GithubPeople = components["schemas"]["GithubPeople"];
export type GithubPerson = GithubPeople["people"][number];
export const githubPersonStatuses = [
  "review",
  "unfinished",
  "expired",
  "invited",
  "waiting",
  "leaving",
  "member",
  "unmanaged",
  "inactive",
  "outside",
  "removed",
] as const satisfies readonly GithubPerson["status"][];

/** Who is a member, invited, held for review or unmanaged in the GitHub organization. */
export async function loadGithubPeople(signal: AbortSignal): Promise<GithubPeople> {
  return parseAs(schemas.GithubPeople)(await request("/admin/sync/github/people", { signal }));
}

export type BackupStatus = components["schemas"]["BackupStatus"];
export type BackupSchedule = Extract<BackupStatus, { configured: true }>["schedules"][number];

/** When each backup schedule last succeeded (from the cluster's monitoring), administrators only. */
export async function loadBackups(signal: AbortSignal): Promise<BackupStatus> {
  return parseAs(schemas.BackupStatus)(await request("/admin/status/backups", { signal }));
}

const HOUR = 3_600_000;
/** How stale each schedule may be before it needs a look (the backup alerts' thresholds). */
const backupLimitHours: Record<string, number> = { hourly: 2, daily: 26 };
export const backupScheduleLabel = (name: string) =>
  name === "hourly" ? "每小時備份" : name === "daily" ? "每日備份" : `備份（${name}）`;

/** A schedule's age in words and whether it is overdue (never succeeded counts as overdue). */
export function backupAge(
  schedule: BackupSchedule,
  now = Date.now(),
): { text: string; overdue: boolean } {
  if (!schedule.lastSuccessAt) return { text: "沒有成功紀錄", overdue: true };
  const hours = (now - Date.parse(schedule.lastSuccessAt)) / HOUR;
  const limit = backupLimitHours[schedule.name] ?? 26;
  const text =
    hours < 1
      ? `${Math.max(1, Math.round(hours * 60))} 分鐘前`
      : hours < 48
        ? `${Math.round(hours)} 小時前`
        : `${Math.round(hours / 24)} 天前`;
  return { text, overdue: hours > limit };
}
