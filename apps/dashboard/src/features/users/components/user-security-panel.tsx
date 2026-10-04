import { KeyRound, Link2, MonitorSmartphone, Smartphone } from "lucide-react";
import { useCallback } from "react";
import { getUserSecurity } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { providerLabel } from "@/components/provider-icons";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";

/**
 * Someone's sign-in methods at a glance, for an administrator: counts and states only, never
 * the factors themselves. Resetting the authenticator is the one action offered here.
 */
export function UserSecurityPanel({
  user,
  onReset,
  revision,
}: {
  user: AdminUser;
  onReset: () => void;
  /** Bumped by the parent after a reset, to reload. */
  revision: number;
}) {
  const load = useCallback(
    (signal: AbortSignal) => getUserSecurity(user.id, signal),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revision only forces a reload
    [user.id, revision],
  );
  const [security] = useResource(load, ["admin", "user-security", user.id, revision]);
  if (security.status !== "ready")
    return (
      <p className="rounded-xl bg-muted px-4 py-3 text-[13px] text-muted-foreground">
        {security.status === "loading" ? "載入登入方式…" : security.message}
      </p>
    );
  const value = security.value;
  const rows = [
    {
      icon: Smartphone,
      label: "驗證器",
      value: value.totpEnabled ? `已啟用 · 剩 ${value.recoveryCodesRemaining} 組復原碼` : "未啟用",
    },
    { icon: KeyRound, label: "Passkey", value: value.passkeys ? `${value.passkeys} 把` : "無" },
    {
      icon: Link2,
      label: "連結的帳號",
      value: value.identities.length
        ? value.identities.map((provider) => providerLabel[provider]).join("、")
        : "無",
    },
    { icon: MonitorSmartphone, label: "有效登入", value: `${value.activeSessions} 個` },
  ];
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium">登入方式</h3>
      <dl className="divide-y divide-border rounded-xl border border-border bg-card text-sm">
        {rows.map(({ icon: Icon, label, value: text }) => (
          <div key={label} className="flex items-center gap-3 px-3.5 py-2.5">
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="ml-auto min-w-0 truncate text-right">{text}</dd>
          </div>
        ))}
      </dl>
      {value.totpEnabled && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={onReset}
        >
          重設驗證器…
        </Button>
      )}
    </div>
  );
}
