import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { useQueryClient } from "@tanstack/react-query";
import {
  AppWindow,
  Bot,
  CircleAlert,
  Link2,
  MonitorSmartphone,
  Plus,
  Smartphone,
  SquareTerminal,
} from "lucide-react";
import { listCliSessions } from "@/features/cli/cli-sessions";
import { useState } from "react";
import { toast } from "sonner";
import {
  getAppConsents,
  getIdentities,
  getMfaStatus,
  getPasskeys,
  getSessions,
} from "@/api/client";
import { ActionRow, NavigationRow, Section } from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { getTokens } from "@/features/access-tokens/client";
import { apiTokenEnded, getApiTokens } from "@/features/api-tokens/client";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useJoinNewPasskey } from "@/features/connect/signing-devices/join-chain";
import { useSigningState } from "@/features/connect/signing-devices/signers";
import { DeviceApprovalRow } from "@/features/auth/device-approval/setting-rows";
import { useResource } from "@/hooks/use-resource";
import { useNavigate } from "@ncku-hsulab/ui/navigation/link";
import { appConsentsKey } from "./app-consents-page";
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
  const [apiTokens] = useResource((signal) => getApiTokens("me", signal), ["api-tokens", "me"]);
  const signing = useSigningState();
  const loading = [passkeys, mfa, identities, sessions].some(
    (resource) => resource.status === "loading",
  );
  const [cliSessions] = useResource(listCliSessions, ["cli", "sessions"]);
  const input = {
    passkeys: value(passkeys),
    mfa: value(mfa),
    identities: value(identities),
    sessions: value(sessions),
    tokens: value(tokens)?.items,
    cliSessions: value(cliSessions),
    signing: signing ?? undefined,
  };
  const liveApiTokens = value(apiTokens)?.items.filter((token) => !apiTokenEnded(token)).length;
  return { checks: securityChecks(input), loading, input, liveApiTokens };
}

/** Checks that ask for something, shown first as one action row each. */
const actionable = (check: SecurityCheck) =>
  (check.state === "todo" || check.state === "warn") && check.fix !== undefined;

/**
 * 帳號安全's own page (its 概覽 tab; on phones the section's list): settings-style groups, one
 * row per sub-page with its state on the right. What needs doing comes first, as action rows.
 */
export function SecurityOverviewPage() {
  const { checks, loading, input, liveApiTokens } = useSecurityChecks();
  const [consents] = useResource(getAppConsents, appConsentsKey);
  const reauth = useReauth();
  const joinNewPasskey = useJoinNewPasskey();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [now] = useState(() => Date.now());

  async function addPasskey() {
    if (adding) return;
    setAdding(true);
    try {
      const created = await reauth(registerPasskey);
      const signs = await joinNewPasskey(created);
      await client.invalidateQueries({ queryKey: ["account", "passkeys"] });
      toast.success(signs ? "已新增 Passkey，也能簽署" : "已新增 Passkey");
      // Name it straight away, so it is recognisable later.
      navigate(`/security/passkeys/${created.id}/name?new=1`);
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled)) toast.error(passkeyError(failure));
    } finally {
      setAdding(false);
    }
  }

  // Both returns are one PageState, so a placeholder that appeared keeps its minimum and fades.
  const skeleton = <ListSkeleton variant="navigation" caption groups={2} rows={3} />;
  if (loading && checks.length === 0) return <PageState status="loading" skeleton={skeleton} />;

  const todo = checks.filter(actionable);
  const { passkeys, mfa, identities, sessions, tokens, cliSessions } = input;
  const liveRouteTokens = tokens?.filter(
    (token) => !token.revokedAt && (token.expiresAt === null || Date.parse(token.expiresAt) > now),
  ).length;
  // Both kinds: API 權杖 and 路由存取權杖.
  const liveTokens =
    liveRouteTokens === undefined || liveApiTokens === undefined
      ? undefined
      : liveRouteTokens + liveApiTokens;
  const toneOf = (id: SecurityCheck["id"]) => {
    const state = checks.find((check) => check.id === id)?.state;
    return state === "warn" ? "warn" : state === "todo" ? "warn" : "default";
  };
  return (
    <PageState status="ready" skeleton={skeleton}>
      {todo.length > 0 && (
        <Section caption="建議處理">
          {todo.map((check) =>
            check.fix?.action.kind === "add-passkey" ? (
              <ActionRow
                key={check.id}
                icon={Plus}
                label="新增 Passkey"
                busy={adding}
                onClick={() => void addPasskey()}
              />
            ) : (
              <NavigationRow
                key={check.id}
                icon={CircleAlert}
                title={check.title}
                value={check.fix?.label}
                tone="warn"
                href={check.fix?.action.kind === "open" ? check.fix.action.href : check.href}
              />
            ),
          )}
        </Section>
      )}
      <Section caption="登入方式">
        <NavigationRow
          icon={PasskeyIcon}
          title="Passkey"
          value={passkeys ? (passkeys.length ? `${passkeys.length} 把` : "未設定") : undefined}
          tone={toneOf("passkey")}
          href="/security/passkeys"
          tour="security-passkey"
        />
        {mfa?.available !== false && (
          <NavigationRow
            icon={Smartphone}
            title="驗證器"
            value={mfa ? (mfa.totpEnabled ? "已開啟" : "未開啟") : undefined}
            tone={mfa && mfa.recoveryCodesRemaining <= 3 && mfa.totpEnabled ? "warn" : "default"}
            href="/security/authenticator"
            tour="security-authenticator"
          />
        )}
        <NavigationRow
          icon={Link2}
          title="連結帳號"
          value={
            identities ? (identities.length ? `${identities.length} 個` : "未連結") : undefined
          }
          href="/security/linked"
          tour="security-linked"
        />
        <DeviceApprovalRow />
      </Section>
      <Section caption="裝置與存取">
        <NavigationRow
          icon={MonitorSmartphone}
          title="登入裝置"
          value={sessions ? `${sessions.length} 台` : undefined}
          href="/security/sessions"
          tour="security-sessions"
        />
        <NavigationRow
          icon={SquareTerminal}
          title="CLI 登入"
          value={cliSessions ? `${cliSessions.length} 個` : undefined}
          href="/security/cli-sessions"
        />
        <NavigationRow
          icon={Bot}
          title="權杖"
          value={liveTokens === undefined ? undefined : liveTokens ? `${liveTokens} 個` : "無"}
          tone={toneOf("tokens")}
          href="/security/tokens"
        />
        <NavigationRow
          icon={AppWindow}
          title="授權的應用"
          value={
            consents.status === "ready"
              ? consents.value.length
                ? `${consents.value.length} 個`
                : "無"
              : undefined
          }
          href="/security/apps"
        />
      </Section>
    </PageState>
  );
}
