import type { AccessRequest, Grant, Machine, Permission } from "../api/types";
import { durations, type DurationValue } from "../lib/format";

/** What a request sheet starts with; everything stays editable. */
export type RequestDraft = {
  forward: boolean;
  ssh: boolean;
  accounts: string[];
  duration: DurationValue;
  reason: string;
  /** The device key chosen before; ignored when it is no longer the person's. */
  device: string;
  /** The end of the share being extended: only later ends are offered. */
  extends?: string;
};

// Requests default to 4 小時 (design §1); the approver may shorten it.
const DEFAULT_DURATION: DurationValue = "14400";

/** A new request, asking first for what the person does not hold yet. */
export function newDraft(held: readonly Permission[] = []): RequestDraft {
  const forward = !held.includes("FORWARD");
  return {
    forward,
    ssh: !forward && !held.includes("SSH"),
    accounts: [],
    duration: DEFAULT_DURATION,
    reason: "",
    device: "",
  };
}

/** SSH on top of what the person already has. */
export const sshDraft = (): RequestDraft => ({ ...newDraft(), forward: false, ssh: true });

/** The durations a request may ask for: when extending, only those that end later than now's end. */
export function durationChoices(extending: string | undefined, now = Date.now()) {
  if (!extending) return [...durations];
  const end = Date.parse(extending);
  return durations.filter((option) => option.seconds === null || now + option.seconds * 1000 > end);
}

/** 延長使用時間: the same access as the share, until later. */
export function extendDraft(
  grant: Pick<Grant, "permissions" | "sshAccounts" | "deviceKeyId"> & { expiresAt: string },
  now = Date.now(),
): RequestDraft {
  return {
    forward: grant.permissions.includes("FORWARD"),
    ssh: grant.permissions.includes("SSH"),
    accounts: grant.sshAccounts,
    duration: durationChoices(grant.expiresAt, now)[0]!.value,
    reason: "",
    device: grant.deviceKeyId ?? "",
    extends: grant.expiresAt,
  };
}

/** 重新請求: what was asked before. */
export function repeatDraft(
  request: Pick<
    AccessRequest,
    "permissions" | "sshAccounts" | "durationSec" | "reason" | "deviceKeyId"
  >,
): RequestDraft {
  return {
    forward: request.permissions.includes("FORWARD"),
    ssh: request.permissions.includes("SSH"),
    accounts: request.sshAccounts,
    duration:
      durations.find((option) => option.seconds === request.durationSec)?.value ?? DEFAULT_DURATION,
    reason: request.reason,
    device: request.deviceKeyId ?? "",
  };
}

/**
 * The machine, when access to it may be asked for: a lab machine I do not sign for and still lack
 * something on. Connect takes no request for someone's own machine.
 */
export const requestable = (machines: readonly Machine[], id: string): Machine | undefined =>
  machines.find(
    (machine) =>
      machine.id === id &&
      machine.kind === "LAB" &&
      !machine.canSign &&
      !(machine.permissions.includes("SSH") && machine.permissions.includes("FORWARD")),
  );
