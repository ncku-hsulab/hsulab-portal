import { Globe, Lock, ShieldCheck, type LucideIcon } from "lucide-react";
import { ApiError } from "@/api/client";
import { errorMessage } from "@/lib/errors";
export type { Role } from "@ncku-hsulab/ui/settings-page";
import type { Role } from "@ncku-hsulab/ui/settings-page";
import { routeErrors, type AccessPolicy, type AppRoute, type RouteAccess } from "../client";

export const accessMeta: Record<RouteAccess, { label: string; hint: string; icon: LucideIcon }> = {
  PUBLIC: { label: "免登入", hint: "任何人都能開啟", icon: Globe },
  SSO: { label: "需要登入", hint: "任何 HsuLab 帳號", icon: Lock },
  SSO_ROLES: { label: "限角色", hint: "只有指定角色能開啟", icon: ShieldCheck },
};

type MachineTarget = Pick<NonNullable<AppRoute["machine"]>, "machineId" | "service" | "mode">;

export const machineModeLabel: Record<MachineTarget["mode"], string> = {
  AUTO: "自動",
  DIRECT: "直連",
  TUNNEL: "經中繼",
};

/** The route's target in one line: its address, or the machine service and how it is reached. */
export const upstreamText = (route: {
  upstream: AppRoute["upstream"];
  machine?: MachineTarget | null;
}) => {
  if (route.machine)
    return `機器 ${route.machine.machineId.slice(0, 8) || "…"} · ${route.machine.service || "…"} · ${machineModeLabel[route.machine.mode]}`;
  if (!route.upstream) return "未設定";
  const { scheme, port, insecure } = route.upstream;
  // A Service name reads as people type it: grafana.monitoring.svc.
  const host = route.upstream.host.replace(/\.svc\.cluster\.local$/, ".svc");
  return `${scheme}://${host.includes(":") ? `[${host}]` : host}:${port}${insecure ? "（接受自簽）" : ""}`;
};

/** How the gateway reaches a machine route right now, e.g. 「直連 10.70.20.5:8888」. */
export function machinePath(machine: NonNullable<AppRoute["machine"]>): string {
  const direct = machine.directCandidate;
  if (machine.mode === "TUNNEL" || !direct) return "經中繼（relay.hsulab.net）";
  if (machine.mode === "DIRECT") return `直連 ${direct}`;
  return `直連 ${direct}，連不到時經中繼`;
}

/**
 * A route's access mode in the words every page uses (2026-12-06): 免登入, 需要登入, or 限角色
 * (sign-in limited to the route's roles). 單一登入 is the app kind, never an access mode.
 */
export function policyMode(policy: AccessPolicy): { label: string; icon: LucideIcon } {
  if (policy.mode === "PUBLIC") return { label: accessMeta.PUBLIC.label, icon: Globe };
  if (policy.members.enabled && policy.members.userIds)
    return { label: "限特定成員", icon: ShieldCheck };
  if (policy.members.enabled && policy.members.rolesOnly)
    return { label: accessMeta.SSO_ROLES.label, icon: ShieldCheck };
  return { label: accessMeta.SSO.label, icon: Lock };
}

/** A route's policy in one line, e.g. 「需要登入 · 成員、外部人員」 or 「限角色＋外部人員」. */
export function policyText(policy: AccessPolicy): string {
  const mode = policyMode(policy).label;
  if (policy.mode === "PUBLIC")
    return policy.members.enabled || policy.externals.enabled ? `${mode} · 可選擇登入` : mode;
  if (policy.members.enabled && policy.members.rolesOnly)
    return policy.externals.enabled ? `${mode}＋外部人員` : mode;
  const who = [
    ...(policy.members.enabled ? ["成員"] : []),
    ...(policy.externals.enabled ? ["外部人員"] : []),
  ];
  return `${mode} · ${who.length ? who.join("、") : "沒有人"}`;
}

export function accessText(route: Pick<AppRoute, "access" | "accessRoles">, roles: Role[]) {
  if (route.access !== "SSO_ROLES") return accessMeta[route.access].label;
  return `${accessMeta.SSO_ROLES.label}：${roleNames(route.accessRoles, roles)}`;
}

export const roleNames = (keys: string[], roles: Role[]) =>
  keys.length
    ? keys.map((key) => roles.find((role) => role.key === key)?.label ?? key).join("、")
    : "未選擇";

const conflictFieldLabel: Record<string, string> = {
  name: "名稱",
  hostnameLabel: "網址",
  customHost: "自訂網域",
  ingress: "入口方式",
  upstream: "目的服務",
  machine: "目的服務",
  enabled: "狀態",
  access: "誰可以開啟",
  accessRoles: "角色",
  sourceAllowlist: "來源 IP 限制",
  listed: "顯示在「應用」頁",
  directoryRoles: "誰看得到",
  category: "類別",
  rules: "路徑規則",
  tokenHeader: "權杖標頭",
};

/** 「王小明剛修改了「目的服務」…」 when the server says who; the plain message otherwise. */
function conflictMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const { by, conflictingFields } = body as { by?: unknown; conflictingFields?: unknown };
  const name =
    typeof by === "object" && by !== null && typeof (by as { name?: unknown }).name === "string"
      ? (by as { name: string }).name
      : null;
  const fields = Array.isArray(conflictingFields)
    ? conflictingFields.flatMap((field) =>
        typeof field === "string" && conflictFieldLabel[field] ? [conflictFieldLabel[field]] : [],
      )
    : [];
  if (!name && !fields.length) return null;
  return `${name ?? "其他人"}剛修改了${fields.length ? `「${fields.join("、")}」` : "這個服務"}，請重新整理後再編輯。`;
}

export function routeErrorMessage(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError && failure.code === "route_revision_conflict")
    return conflictMessage(failure.body) ?? routeErrors.route_revision_conflict!;
  if (failure instanceof ApiError && failure.code && routeErrors[failure.code])
    return routeErrors[failure.code]!;
  return errorMessage(failure, fallback);
}

export const accessOptions = (Object.keys(accessMeta) as RouteAccess[]).map((value) => ({
  value,
  ...accessMeta[value],
}));

export const ingressLabel = { INTERNAL: "內網／VPN", WAN: "公開網路" } as const;
