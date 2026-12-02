import { PasskeyIcon } from "@/components/passkey-icon";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  CircleAlert,
  Link2,
  MonitorSmartphone,
  PenLine,
  Plus,
  Smartphone,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getIdentities, getMfaStatus, getPasskeys, getSessions } from "@/api/client";
import { InsetGroup, Row } from "@/components/inset-group";
import { Skeleton } from "@/components/ui/skeleton";
import { getTokens } from "@/features/access-tokens/client";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { useSigningState } from "@/features/connect/signing-devices/signing-row";
import { useResource } from "@/hooks/use-resource";
import { useNavigate } from "@/lib/navigate";
import { ReauthCancelled, useReauth } from "../reauth/reauth-context";
import { securityChecks, type SecurityCheck } from "../security-checks";

const value = <T,>(resource: { status: string; value?: T }) =>
  resource.status === "ready" ? resource.value : undefined;

/** The section's reads: the checks (what to fix) and the plain values for each row. */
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
  const input = {
    passkeys: value(passkeys),
    mfa: value(mfa),
    identities: value(identities),
    sessions: value(sessions),
    tokens: value(tokens)?.items,
    signing: signing ?? undefined,
  };
  return { checks: securityChecks(input), loading, input };
}

/** Checks that ask for something, shown first as one action row each. */
const actionable = (check: SecurityCheck) =>
  (check.state === "todo" || check.state === "warn") && check.fix !== undefined;

/**
 * 帳號安全's own page (its 概覽 tab; on phones the section's list): settings-style groups, one
 * row per sub-page with its state on the right. What needs doing comes first, as action rows.
 */
export function SecurityOverviewPage() {
  const { checks, loading, input } = useSecurityChecks();
  const connect = useConnectAvailability() === "up";
  const reauth = useReauth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [now] = useState(() => Date.now());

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

  if (loading && checks.length === 0)
    return (
      <output aria-label="正在讀取" className="grid gap-3">
        <Skeleton className="h-36 rounded-2xl" />
        <Skeleton className="h-36 rounded-2xl" />
      </output>
    );

  const todo = checks.filter(actionable);
  const { passkeys, mfa, identities, sessions, tokens, signing } = input;
  const liveTokens = tokens?.filter(
    (token) => !token.revokedAt && (token.expiresAt === null || Date.parse(token.expiresAt) > now),
  );
  const toneOf = (id: SecurityCheck["id"]) => {
    const state = checks.find((check) => check.id === id)?.state;
    return state === "warn" ? "warn" : state === "todo" ? "warn" : "default";
  };
  return (
    <>
      {todo.length > 0 && (
        <InsetGroup caption="建議處理">
          {todo.map((check) =>
            check.fix?.action.kind === "add-passkey" ? (
              <Row
                key={check.id}
                icon={Plus}
                label="新增 Passkey"
                action
                busy={adding}
                onClick={() => void addPasskey()}
              />
            ) : (
              <Row
                key={check.id}
                icon={CircleAlert}
                label={check.title}
                value={check.fix?.label}
                tone="warn"
                href={check.fix?.action.kind === "open" ? check.fix.action.href : check.href}
              />
            ),
          )}
        </InsetGroup>
      )}
      <InsetGroup caption="登入方式">
        <Row
          icon={PasskeyIcon}
          label="Passkey"
          value={passkeys ? (passkeys.length ? `${passkeys.length} 把` : "未設定") : undefined}
          tone={toneOf("passkey")}
          href="/security/passkeys"
          tour="security-passkey"
        />
        {mfa?.available !== false && (
          <Row
            icon={Smartphone}
            label="驗證器"
            value={mfa ? (mfa.totpEnabled ? "已開啟" : "未開啟") : undefined}
            tone={mfa && mfa.recoveryCodesRemaining <= 3 && mfa.totpEnabled ? "warn" : "default"}
            href="/security/authenticator"
            tour="security-authenticator"
          />
        )}
        <Row
          icon={Link2}
          label="連結帳號"
          value={
            identities ? (identities.length ? `${identities.length} 個` : "未連結") : undefined
          }
          href="/security/linked"
          tour="security-linked"
        />
      </InsetGroup>
      <InsetGroup caption="裝置與權杖">
        <Row
          icon={MonitorSmartphone}
          label="登入裝置"
          value={sessions ? `${sessions.length} 台` : undefined}
          href="/security/sessions"
          tour="security-sessions"
        />
        <Row
          icon={Bot}
          label="存取權杖"
          value={liveTokens ? (liveTokens.length ? `${liveTokens.length} 個` : "無") : undefined}
          tone={toneOf("tokens")}
          href="/security/tokens"
        />
        {(connect || signing) && (
          <Row
            icon={PenLine}
            label="簽名裝置"
            value={signing === "chain" ? "已建立" : signing === "missing" ? "未建立" : undefined}
            tone={signing === "missing" ? "warn" : "default"}
            href="/security/signing"
          />
        )}
      </InsetGroup>
    </>
  );
}
