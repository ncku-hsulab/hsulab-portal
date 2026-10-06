import { ChevronLeft, Globe, Loader2, Lock, ShieldCheck, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { InfoTip } from "@/components/info-tip";
import { cn } from "@/lib/utils";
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

export type Role = { key: string; label: string };
export const roleNames = (keys: string[], roles: Role[]) =>
  keys.length
    ? keys.map((key) => roles.find((role) => role.key === key)?.label ?? key).join("、")
    : "未選擇";

export function routeErrorMessage(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError && failure.code && routeErrors[failure.code])
    return routeErrors[failure.code]!;
  return errorMessage(failure, fallback);
}

/** Page title with the way back to the previous level (on every screen size). */
export function SubHeader({
  title,
  description,
  info,
  back,
  onBack,
  actions,
}: {
  title: string;
  description?: ReactNode;
  /** The explanation, behind an ⓘ next to the title. */
  info?: ReactNode;
  back: string;
  onBack: () => void;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5">
      <button
        type="button"
        onClick={onBack}
        className="group -ml-1 mb-2 inline-flex min-h-9 items-center gap-1 rounded-full pr-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft
          className="size-4 transition-transform group-hover:-translate-x-0.5"
          aria-hidden
        />
        {back}
      </button>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight text-balance break-words lg:text-[28px]">
            {title}
            {info && (
              <InfoTip label={title} className="ml-1.5 -translate-y-0.5">
                {info}
              </InfoTip>
            )}
          </h1>
          {description && (
            <p className="mt-1.5 max-w-2xl text-sm text-pretty text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** A small titled group of settings or rows. */
export function Group({
  title,
  children,
  info,
}: {
  title?: string;
  children: ReactNode;
  /** The explanation, behind an ⓘ next to the title. */
  info?: ReactNode;
}) {
  return (
    <section className="mb-6">
      {title && (
        <h2 className="mb-2 flex min-h-6 items-center gap-0.5 px-1 text-[13px] font-medium text-muted-foreground">
          {title}
          {info && <InfoTip label={title}>{info}</InfoTip>}
        </h2>
      )}
      {children}
    </section>
  );
}

/** The primary action of a form page; stays in reach above the phone tab bar. */
export function SaveBar({
  label,
  busy,
  disabled,
  error,
  secondary,
}: {
  label: string;
  busy: boolean;
  disabled?: boolean;
  error?: string;
  secondary?: ReactNode;
}) {
  return (
    <div className="sticky bottom-0 z-20 -mx-4 mt-6 -mb-6 bg-background/90 px-4 py-3 backdrop-blur lg:mx-0 lg:-mb-9 lg:px-0">
      {error && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2">
        {secondary}
        <Button
          type="submit"
          className="ml-auto h-11 min-w-32 rounded-full"
          disabled={busy || disabled}
        >
          {busy && <Loader2 className="animate-spin" />}
          {label}
        </Button>
      </div>
    </div>
  );
}

export function RoleChips({
  roles,
  value,
  onChange,
  label,
}: {
  roles: Role[];
  value: string[];
  onChange: (value: string[]) => void;
  label: string;
}) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
      <legend className="sr-only">{label}</legend>
      {roles.map((role) => {
        const on = value.includes(role.key);
        return (
          <button
            key={role.key}
            type="button"
            aria-pressed={on}
            onClick={() =>
              onChange(on ? value.filter((key) => key !== role.key) : [...value, role.key])
            }
            className={cn(
              "min-h-11 rounded-full px-4 text-sm transition-colors",
              on ? "bg-primary text-primary-foreground" : "bg-card text-foreground hover:bg-muted",
            )}
          >
            {role.label}
            <span
              className={cn(
                "ml-1.5 font-mono text-xs",
                on ? "opacity-70" : "text-muted-foreground",
              )}
            >
              {role.key}
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}

/** One choice among a few, as large tappable rows (access mode, protocol). */
export function ChoiceList<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T;
  options: { value: T; label: string; hint?: string; icon?: LucideIcon }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" className="grid gap-2">
      {options.map((option) => {
        const Icon = option.icon;
        const on = option.value === value;
        return (
          <label
            key={option.value}
            className={cn(
              "flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl px-4 py-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring/40",
              on ? "bg-accent text-accent-foreground" : "bg-card hover:bg-muted",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={on}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {Icon && <Icon className="size-5 shrink-0" aria-hidden />}
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium">{option.label}</span>
              {option.hint && (
                <span className="block text-[13px] text-muted-foreground">{option.hint}</span>
              )}
            </span>
            <span
              aria-hidden
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full border-2",
                on ? "border-primary" : "border-border",
              )}
            >
              {on && <span className="size-2.5 rounded-full bg-primary" />}
            </span>
          </label>
        );
      })}
    </div>
  );
}

export const accessOptions = (Object.keys(accessMeta) as RouteAccess[]).map((value) => ({
  value,
  ...accessMeta[value],
}));

/** Change list wording on the publish page. */
export const changeLabel = { added: "新增", removed: "移除", changed: "變更" } as const;
export const fieldLabel: Record<string, string> = {
  hostname: "網址",
  enabled: "狀態",
  upstream: "轉送到",
  access: "誰可以開啟",
  sourceAllowlist: "來源限制",
};
export function fieldValue(field: string, value: string | null): string {
  if (value === null) return "—";
  if (field === "enabled") return value === "on" ? "啟用" : "停用";
  if (field === "access") return accessMeta[value as RouteAccess]?.label ?? value;
  if (field === "sourceAllowlist") return value || "不限";
  return value;
}
