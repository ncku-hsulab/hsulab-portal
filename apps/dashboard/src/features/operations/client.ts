import { request } from "@/api/client";
import { record, text, items, choice } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export async function loadServiceStatus(
  signal: AbortSignal,
): Promise<components["schemas"]["ServiceStatus"]> {
  const value = record(await request("/admin/status", { signal }));
  return {
    checkedAt: text(value.checkedAt),
    services: items(value.services, (item) => {
      const service = record(item);
      return {
        key: text(service.key),
        label: text(service.label),
        status: choice(service.status, ["operational", "unavailable", "disabled"]),
      };
    }),
  };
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

const nullableText = (value: unknown) => (value === null ? null : text(value));

/** Who is a member, invited, held for review or unmanaged in the GitHub organization. */
export async function loadGithubPeople(signal: AbortSignal): Promise<GithubPeople> {
  const value = record(await request("/admin/sync/github/people", { signal }));
  return {
    organization: text(value.organization),
    mode: choice(value.mode, ["inventory", "membership"]),
    observedAt: nullableText(value.observedAt),
    people: items(value.people, (item) => {
      const person = record(item);
      const account = person.account === null ? null : record(person.account);
      return {
        githubId: text(person.githubId),
        login: text(person.login),
        profileUrl: text(person.profileUrl),
        account: account
          ? {
              id: text(account.id),
              displayName: text(account.displayName),
              email: text(account.email),
            }
          : null,
        status: choice(person.status, githubPersonStatuses),
        teams: items(person.teams, text),
        since: nullableText(person.since),
        expiresAt: nullableText(person.expiresAt),
      };
    }),
  };
}

export type BackupStatus = components["schemas"]["BackupStatus"];
export type BackupSchedule = Extract<BackupStatus, { configured: true }>["schedules"][number];

/** When each backup schedule last succeeded (from the cluster's monitoring), administrators only. */
export async function loadBackups(signal: AbortSignal): Promise<BackupStatus> {
  const value = record(await request("/admin/status/backups", { signal }));
  if (value.configured === false) return { configured: false };
  return {
    configured: true,
    checkedAt: text(value.checkedAt),
    schedules: items(value.schedules, (item) => {
      const schedule = record(item);
      return {
        name: text(schedule.name),
        lastSuccessAt: schedule.lastSuccessAt === null ? null : text(schedule.lastSuccessAt),
      };
    }),
  };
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
