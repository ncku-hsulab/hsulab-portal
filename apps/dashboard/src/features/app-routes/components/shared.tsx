import { Globe, Lock, ShieldCheck, type LucideIcon } from "lucide-react";
import { ApiError } from "@/api/client";
import { errorMessage } from "@/lib/errors";
export {
  ChoiceList,
  Group,
  RoleChips,
  SaveBar,
  SubHeader,
  type Role,
} from "@/components/settings-page";
import type { Role } from "@/components/settings-page";
import { routeErrors, type AppRoute, type RouteAccess } from "../client";

export const accessMeta: Record<RouteAccess, { label: string; hint: string; icon: LucideIcon }> = {
  PUBLIC: { label: "公開", hint: "不需登入", icon: Globe },
  SSO: { label: "需登入", hint: "任何 HsuLab 帳號", icon: Lock },
  SSO_ROLES: { label: "需登入＋角色", hint: "限指定角色", icon: ShieldCheck },
};

export const upstreamText = (route: Pick<AppRoute, "upstream">) => {
  const { scheme, host, port, insecure } = route.upstream;
  return `${scheme}://${host.includes(":") ? `[${host}]` : host}:${port}${insecure ? "（接受自簽）" : ""}`;
};

export function accessText(route: Pick<AppRoute, "access" | "accessRoles">, roles: Role[]) {
  if (route.access !== "SSO_ROLES") return accessMeta[route.access].label;
  return `${accessMeta.SSO_ROLES.label}：${roleNames(route.accessRoles, roles)}`;
}

export const roleNames = (keys: string[], roles: Role[]) =>
  keys.length
    ? keys.map((key) => roles.find((role) => role.key === key)?.label ?? key).join("、")
    : "未選擇";

export function routeErrorMessage(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError && failure.code && routeErrors[failure.code])
    return routeErrors[failure.code]!;
  return errorMessage(failure, fallback);
}

export const accessOptions = (Object.keys(accessMeta) as RouteAccess[]).map((value) => ({
  value,
  ...accessMeta[value],
}));

/** Change list wording on the publish page. */
export const changeLabel = { added: "新增", removed: "移除", changed: "變更" } as const;
export const ingressLabel = { INTERNAL: "內網／VPN", WAN: "外部 · WAN IP" } as const;

export const fieldLabel: Record<string, string> = {
  hostname: "網址",
  ingress: "入口方式",
  enabled: "狀態",
  upstream: "目的服務",
  access: "誰可以開啟",
  sourceAllowlist: "來源限制",
  rules: "路徑規則",
  tokenHeader: "權杖標頭",
};
export function fieldValue(field: string, value: string | null): string {
  if (value === null) return "—";
  if (field === "ingress") return ingressLabel[value as keyof typeof ingressLabel] ?? value;
  if (field === "enabled") return value === "on" ? "啟用" : "停用";
  if (field === "access") return accessMeta[value as RouteAccess]?.label ?? value;
  if (field === "sourceAllowlist") return value || "不限";
  if (field === "rules") return value || "無";
  return value;
}
