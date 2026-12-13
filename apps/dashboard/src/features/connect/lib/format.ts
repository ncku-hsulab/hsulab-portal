import type { StatusTone } from "@ncku-hsulab/ui/status-text";
import type { Grant, Machine, Permission } from "../api/types";

/** Words for machines, grants and times, shared by every Connect page. */

export const isLiveGrant = (grant: Grant, now: number) =>
  !grant.revokedAt && (!grant.expiresAt || Date.parse(grant.expiresAt) > now);

export const permissionLabel: Record<Permission, string> = {
  VIEW: "查看",
  FORWARD: "使用服務",
  SSH: "SSH",
};

export const permanentShareHint = "永久分享不會到期，需手動停止分享。";

export function stopShareImpact(permissions: Permission[]): string {
  const ssh = permissions.includes("SSH");
  const forward = permissions.includes("FORWARD");
  if (!ssh && !forward) return "對方將無法透過這筆分享查看機器狀態。";
  const connections = ssh
    ? forward
      ? "服務與 SSH 連線（含 VS Code）"
      : "SSH 連線（含 VS Code）"
    : "服務連線";
  return `機器收到變更後，透過這筆分享建立的${connections}會中斷。`;
}

/** 「3 小時前」, 「2 天前」, 「剛剛」. */
export function ago(value: string, now: number = Date.now()): string {
  const seconds = Math.max(0, (now - Date.parse(value)) / 1000);
  if (seconds < 60) return "剛剛";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分鐘前`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} 小時前`;
  return `${Math.floor(seconds / 86_400)} 天前`;
}

/** 「剩 3 小時」, 「剩 2 天」, 「剩 12 分鐘」. */
export function left(value: string, now: number = Date.now()): string {
  const seconds = (Date.parse(value) - now) / 1000;
  if (seconds <= 0) return "已到期";
  if (seconds < 3600) return `剩 ${Math.max(1, Math.ceil(seconds / 60))} 分鐘`;
  if (seconds < 86_400) return `剩 ${Math.ceil(seconds / 3600)} 小時`;
  return `剩 ${Math.ceil(seconds / 86_400)} 天`;
}

/** 「23 小時後」. */
export function inTime(value: string, now: number = Date.now()): string {
  return left(value, now).replace(/^剩 /, "") + "後";
}

export function presence(
  machine: Machine,
  now: number = Date.now(),
): { label: string; tone: StatusTone } {
  if (machine.online)
    return {
      // The transport is a detail for 設定 › 連線 (with its ⓘ), not the status chip (2026-12-06).
      label: "線上",
      tone: "good",
    };
  return {
    label: machine.lastOnlineAt
      ? `離線 · ${ago(machine.lastOnlineAt, now).replace(/前$/, "前上線")}`
      : "離線",
    tone: "quiet",
  };
}

/** 「Ubuntu 24.04 · x86_64 · hsulabd 0.9.3」. */
export function machineMeta(machine: Machine): string {
  return [machine.os, machine.arch, machine.daemonVersion && `hsulabd ${machine.daemonVersion}`]
    .filter(Boolean)
    .join(" · ");
}

export const hasUpdate = (machine: Machine) =>
  Boolean(
    machine.latestVersion &&
    machine.daemonVersion &&
    machine.latestVersion !== machine.daemonVersion,
  );

/** 「SSH、使用服務」 for what someone may do (查看 is implied by the others). */
export function grantWordsFor(permissions: Permission[]): string {
  const shown = permissions.filter((value) => value !== "VIEW" || permissions.length === 1);
  return shown.map((value) => permissionLabel[value]).join("、");
}

export function grantWords(grant: Grant): string {
  const parts = grant.permissions
    .filter((permission) => permission !== "VIEW" || grant.permissions.length === 1)
    .map((permission) =>
      permission === "SSH" && grant.sshAccounts.length
        ? `SSH · ${grant.sshAccounts.join("、")}`
        : permissionLabel[permission],
    );
  return parts.join("、");
}

/** 1 小時／4 小時／1 天／7 天／永久, in seconds (null is permanent). */
export const durations = [
  { value: "3600", seconds: 3600, label: "1 小時" },
  { value: "14400", seconds: 14_400, label: "4 小時" },
  { value: "86400", seconds: 86_400, label: "1 天" },
  { value: "604800", seconds: 604_800, label: "7 天" },
  { value: "forever", seconds: null, label: "永久" },
] as const;
export type DurationValue = (typeof durations)[number]["value"];
export const durationSeconds = (value: DurationValue) =>
  durations.find((option) => option.value === value)!.seconds;
export const durationLabel = (seconds: number | null) =>
  durations.find((option) => option.seconds === seconds)?.label ??
  (seconds === null ? "永久" : `${Math.round(seconds / 3600)} 小時`);

/** DNS label (machine and service names; PROTOCOL.md §2). */
export const isDnsLabel = (value: string) => /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/.test(value);
/** POSIX account name. */
export const isAccountName = (value: string) => /^[a-z_][a-z0-9_-]{0,31}$/.test(value);

export const serviceAddress = (service: string, machine: string) =>
  `${service}.${machine}.hsulab.internal`;
export const sshAddress = (machine: string) => `${machine}.ssh.hsulab.internal`;

/** 「12月1日 14:30」: an absolute local time, for ends the approver may want to note. */
export const when = (value: string) =>
  new Date(value).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/** The end of an approved request's grant: 「可使用到 12/1 14:30（剩 3 小時）」. */
export function grantEnd(grantEndsAt: string | null, now: number = Date.now()): string {
  if (grantEndsAt === null) return "長期有效，直到被移除";
  if (Date.parse(grantEndsAt) <= now) return `存取已於 ${when(grantEndsAt)} 結束`;
  return `可使用到 ${when(grantEndsAt)}（${left(grantEndsAt, now)}）`;
}

// ownerLabel names who a machine belongs to. A lab machine belongs to the lab, not to the
// administrator who added it.
export function ownerLabel(machine: {
  kind: string;
  mine: boolean;
  ownerName?: string | null;
}): string {
  if (machine.kind === "LAB") return "實驗室";
  return machine.mine ? "你" : (machine.ownerName ?? "其他成員");
}
