import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, CircleAlert, CircleCheck, CircleDashed, Info, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getIdentities, getMfaStatus, getPasskeys, getSessions } from "@/api/client";
import { Rows } from "@/components/rows";
import { TabIntro } from "@/components/tab-intro";
import { Button } from "@/components/ui/button";
import { getTokens } from "@/features/access-tokens/client";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useSigningState } from "@/features/connect/signing-devices/signing-row";
import { useResource } from "@/hooks/use-resource";
import { AppLink, useNavigate } from "@/lib/navigate";
import { cn } from "@/lib/utils";
import { ReauthCancelled, useReauth } from "../reauth/reauth-context";
import {
  pendingChecks,
  securityChecks,
  type CheckState,
  type SecurityCheck,
} from "../security-checks";

const value = <T,>(resource: { status: string; value?: T }) =>
  resource.status === "ready" ? resource.value : undefined;

/** The reads behind the checklist; shared with the section's 概覽 count. */
export function useSecurityChecks() {
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [mfa] = useResource(getMfaStatus, ["account", "mfa"]);
  const [identities] = useResource(getIdentities, ["account", "identities"]);
  const [sessions] = useResource(getSessions, ["account", "sessions"]);
  const [tokens] = useResource((signal) => getTokens("me", signal), ["access-tokens", "me"]);
  const signing = useSigningState();
  const loading = [passkeys, mfa, identities, sessions].some(
    (resource) => resource.status === "loading",
  );
  const checks = securityChecks({
    passkeys: value(passkeys),
    mfa: value(mfa),
    identities: value(identities),
    sessions: value(sessions),
    tokens: value(tokens)?.items,
    signing: signing ?? undefined,
  });
  return { checks, loading };
}

const stateIcon: Record<
  CheckState,
  { icon: typeof CircleCheck; className: string; label: string }
> = {
  done: { icon: CircleCheck, className: "text-success", label: "已完成" },
  todo: { icon: CircleDashed, className: "text-primary", label: "建議設定" },
  warn: { icon: CircleAlert, className: "text-warning", label: "需要處理" },
  info: { icon: Info, className: "text-muted-foreground", label: "提醒" },
};

/**
 * 帳號安全 › 概覽: a checklist of the account's protections, most urgent first. Each missing one
 * is fixed from its row: a Passkey is added right here, the others open their tab with the
 * step already started.
 */
export function SecurityOverviewPage() {
  const { checks, loading } = useSecurityChecks();
  const pending = pendingChecks(checks);
  const reauth = useReauth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);

  async function addPasskey() {
    if (adding) return;
    setAdding(true);
    try {
      const created = await reauth(registerPasskey);
      await client.invalidateQueries({ queryKey: ["account", "passkeys"] });
      toast.success("已新增 Passkey");
      // Name it straight away, so it is recognisable later.
      navigate(`/security/passkeys/${created.id}/name?new=1`);
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled)) toast.error(passkeyError(failure));
    } finally {
      setAdding(false);
    }
  }

  return (
    <>
      <TabIntro>
        {loading && checks.length === 0
          ? "正在檢查帳號的保護…"
          : pending > 0
            ? `還有 ${pending} 項建議處理，可以直接在這裡完成。`
            : "登入方式都已設定好。定期看看登入裝置，認不得的就登出。"}
      </TabIntro>
      <Rows label="安全檢查">
        {checks.map((check) => (
          <CheckRow
            key={check.id}
            check={check}
            busy={adding && check.fix?.action.kind === "add-passkey"}
            onFix={() => {
              const action = check.fix?.action;
              if (action?.kind === "add-passkey") void addPasskey();
              else if (action?.kind === "open") navigate(action.href);
            }}
          />
        ))}
      </Rows>
    </>
  );
}

function CheckRow({
  check,
  busy,
  onFix,
}: {
  check: SecurityCheck;
  busy: boolean;
  onFix: () => void;
}) {
  const state = stateIcon[check.state];
  const Icon = state.icon;
  const body = (
    <>
      <Icon className={cn("mt-0.5 size-5 shrink-0", state.className)} aria-label={state.label} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{check.title}</span>
        <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">
          {check.detail}
        </span>
      </span>
    </>
  );
  if (check.fix)
    return (
      <li className="flex items-start gap-3.5 px-4 py-3.5 sm:px-3">
        {body}
        <Button
          size="sm"
          variant={check.state === "todo" ? "default" : "outline"}
          className="shrink-0 self-center rounded-full"
          disabled={busy}
          onClick={onFix}
        >
          {busy && <Loader2 className="animate-spin" />}
          {check.fix.label}
        </Button>
      </li>
    );
  return (
    <li>
      <AppLink
        href={check.href}
        className="group flex items-start gap-3.5 px-4 py-3.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none sm:rounded-2xl sm:px-3"
      >
        {body}
        <ChevronRight
          className="size-4 shrink-0 self-center text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
          aria-hidden
        />
      </AppLink>
    </li>
  );
}
