import type { AccountSession, LinkedIdentity, MfaStatus, Passkey } from "@/api/contract";
import type { AccessToken } from "@/features/access-tokens/client";

/**
 * 帳號安全 › 概覽: one line per protection, with what to do next. Pure, so the rules can be
 * tested; the page draws the rows and runs the fixes.
 *
 * - `done`: in place.
 * - `todo`: missing; the row offers the fix.
 * - `warn`: in place but needs attention (codes running out, tokens about to expire).
 * - `info`: worth a look, nothing wrong (other signed-in devices).
 */
export type CheckState = "done" | "todo" | "warn" | "info";

/** The fix a row offers: run here (add a passkey) or open the tab that does it. */
export type CheckFix = { kind: "add-passkey" } | { kind: "open"; href: string };

export type SecurityCheck = {
  id: "passkey" | "authenticator" | "recovery" | "fallback" | "sessions" | "tokens" | "signing";
  state: CheckState;
  title: string;
  detail: string;
  fix?: { label: string; action: CheckFix };
  /** The tab with the details, for rows without a fix. */
  href: string;
};

/** Each read, or undefined while it loads or when it failed (its row is then left out). */
export type CheckInput = {
  passkeys?: Passkey[];
  mfa?: MfaStatus;
  identities?: LinkedIdentity[];
  sessions?: AccountSession[];
  tokens?: AccessToken[];
  /** 簽名裝置: a chain exists, Connect was used without one, or not applicable (undefined). */
  signing?: "chain" | "missing";
  now?: number;
};

const DAY = 86_400_000;
const EXPIRY_WARNING_DAYS = 14;
const LOW_RECOVERY_CODES = 3;

const live = (token: AccessToken, now: number) =>
  !token.revokedAt && (token.expiresAt === null || Date.parse(token.expiresAt) > now);

export function securityChecks(input: CheckInput): SecurityCheck[] {
  const now = input.now ?? Date.now();
  const checks: SecurityCheck[] = [];
  const { passkeys, mfa, identities, sessions, tokens, signing } = input;

  if (passkeys)
    checks.push(
      passkeys.length > 0
        ? {
            id: "passkey",
            state: "done",
            title: "Passkey",
            detail: `已註冊 ${passkeys.length} 把，可用指紋、臉部或裝置密碼登入`,
            href: "/security/passkeys",
          }
        : {
            id: "passkey",
            state: "todo",
            title: "新增 Passkey",
            detail: "用指紋、臉部或裝置密碼登入，不會被釣魚網站騙走",
            fix: { label: "新增", action: { kind: "add-passkey" } },
            href: "/security/passkeys",
          },
    );

  if (mfa?.available) {
    checks.push(
      mfa.totpEnabled
        ? {
            id: "authenticator",
            state: "done",
            title: "驗證器",
            detail: "用 Email 或 GitHub／Discord 登入時需要第二步驗證",
            href: "/security/authenticator",
          }
        : {
            id: "authenticator",
            state: "todo",
            title: "設定驗證器",
            detail: "用 Email 或 GitHub／Discord 登入時，多一道驗證碼",
            fix: {
              label: "設定",
              action: { kind: "open", href: "/security/authenticator?setup=1" },
            },
            href: "/security/authenticator",
          },
    );
    if (mfa.totpEnabled && mfa.recoveryCodesRemaining <= LOW_RECOVERY_CODES)
      checks.push({
        id: "recovery",
        state: "warn",
        title: "復原碼快用完了",
        detail: `只剩 ${mfa.recoveryCodesRemaining} 組，手機遺失時可能無法登入`,
        fix: { label: "重新產生", action: { kind: "open", href: "/security/authenticator" } },
        href: "/security/authenticator",
      });
  }

  // A second way in, so losing one device does not lock the account.
  if (passkeys && identities) {
    const ways = passkeys.length + identities.length;
    if (passkeys.length > 0 && ways < 2)
      checks.push({
        id: "fallback",
        state: "info",
        title: "備用登入方式",
        detail: "只有一種登入方式；連結 GitHub 或 Discord，或在另一台裝置加一把 Passkey",
        fix: { label: "連結帳號", action: { kind: "open", href: "/security/linked" } },
        href: "/security/linked",
      });
  }

  if (sessions) {
    const others = sessions.filter(
      (session) => !session.current && Date.parse(session.expiresAt) > now,
    );
    checks.push({
      id: "sessions",
      state: others.length > 0 ? "info" : "done",
      title: "登入裝置",
      detail:
        others.length > 0
          ? `還有 ${others.length} 個其他裝置登入中；認不得的請登出`
          : "只有這個裝置登入中",
      href: "/security/sessions",
    });
  }

  if (tokens) {
    const active = tokens.filter((token) => live(token, now));
    const expiring = active.filter(
      (token) =>
        token.expiresAt !== null && Date.parse(token.expiresAt) - now <= EXPIRY_WARNING_DAYS * DAY,
    );
    const idle = active.filter(
      (token) => now - Date.parse(token.lastUsedAt ?? token.createdAt) > 90 * DAY,
    );
    if (expiring.length > 0 || idle.length > 0)
      checks.push({
        id: "tokens",
        state: "warn",
        title: "存取權杖",
        detail: [
          expiring.length > 0 && `${expiring.length} 個將在 ${EXPIRY_WARNING_DAYS} 天內到期`,
          idle.length > 0 && `${idle.length} 個超過 90 天未使用，建議撤銷`,
        ]
          .filter(Boolean)
          .join("；"),
        fix: {
          label: "檢視",
          action: {
            kind: "open",
            href:
              expiring.length + idle.length === 1
                ? `/security/tokens/t/${(expiring[0] ?? idle[0])!.id}`
                : "/security/tokens",
          },
        },
        href: "/security/tokens",
      });
    else if (active.length > 0)
      checks.push({
        id: "tokens",
        state: "done",
        title: "存取權杖",
        detail: `${active.length} 個使用中，沒有快到期或閒置的`,
        href: "/security/tokens",
      });
  }

  if (signing)
    checks.push(
      signing === "chain"
        ? {
            id: "signing",
            state: "done",
            title: "簽名裝置",
            detail: "可以為 HsuLab Connect 的機器簽署變更",
            href: "/security/signing",
          }
        : {
            id: "signing",
            state: "todo",
            title: "建立簽名鏈",
            detail: "建立後才能為 HsuLab Connect 的機器核准存取或修改設定",
            fix: { label: "建立", action: { kind: "open", href: "/security/signing" } },
            href: "/security/signing",
          },
    );

  // What needs doing first, then the rest in a stable order.
  const rank: Record<CheckState, number> = { todo: 0, warn: 1, info: 2, done: 3 };
  return checks
    .map((check, index) => ({ check, index }))
    .sort((a, b) => rank[a.check.state] - rank[b.check.state] || a.index - b.index)
    .map(({ check }) => check);
}

/** How many rows ask for something (the 概覽 tab's count). */
export const pendingChecks = (checks: SecurityCheck[]) =>
  checks.filter((check) => check.state === "todo" || check.state === "warn").length;
