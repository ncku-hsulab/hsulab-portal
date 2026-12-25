import type { ReauthStatus } from "@/api/contract";

export type ReauthMethod = "passkey" | "email" | "totp" | "recovery" | "github" | "discord";
export type StrongMethod = Extract<ReauthMethod, "passkey" | "totp" | "github" | "discord">;

/** The account's strong methods, strongest first; none means a Passkey is set up first. */
export function strongMethods(
  status: Pick<ReauthStatus, "passkey" | "mfa" | "oauth">,
): StrongMethod[] {
  return [
    ...(status.passkey ? (["passkey"] as const) : []),
    ...(status.mfa ? (["totp"] as const) : []),
    ...status.oauth,
  ];
}

/**
 * The account's ways to re-verify, strongest first: the first is the dialog's single primary
 * action, the rest are quiet alternatives. Email and a recovery code answer only a "recent"
 * request, and never on a strong session, which they would weaken (an administrator would lose
 * the console). `primary` is null when a strong method is needed and none can be used now.
 */
export function reauthMethods(
  status: Pick<ReauthStatus, "passkey" | "mfa" | "oauth" | "strong">,
  level: "recent" | "strong" = "recent",
): { primary: ReauthMethod | null; others: ReauthMethod[] } {
  const strong = strongMethods(status);
  const all: ReauthMethod[] =
    level === "strong" || (status.strong && strong.length > 0)
      ? strong
      : [...strong, "email", ...(status.mfa ? (["recovery"] as const) : [])];
  const [primary, ...others] = all;
  return { primary: primary ?? null, others };
}

/** Whether a typed code is complete enough to submit for the given method. */
export function codeReady(method: ReauthMethod, code: string): boolean {
  if (method === "email") return /^\d{8}$/.test(code);
  if (method === "totp") return /^\d{6}$/.test(code);
  if (method === "recovery") return code.trim().length >= 8;
  return false;
}
