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
 * The account's ways to re-verify, strongest first. The first one is offered as the dialog's
 * single primary action; the rest are quiet alternatives. Email always exists; the
 * authenticator and its recovery codes only when enrolled. At the "strong" level only the strong
 * methods count; an account without one sets up a Passkey ("setup").
 */
export function reauthMethods(
  status: Pick<ReauthStatus, "passkey" | "mfa" | "oauth">,
  level: "recent" | "strong" = "recent",
): { primary: ReauthMethod | "setup"; others: ReauthMethod[] } {
  if (level === "strong") {
    const [first, ...rest] = strongMethods(status);
    return { primary: first ?? "setup", others: rest };
  }
  const all: ReauthMethod[] = [
    ...(status.passkey ? (["passkey"] as const) : []),
    "email",
    ...(status.mfa ? (["totp", "recovery"] as const) : []),
  ];
  const [primary, ...others] = all;
  return { primary: primary ?? "email", others };
}

/** Whether a typed code is complete enough to submit for the given method. */
export function codeReady(method: ReauthMethod, code: string): boolean {
  if (method === "email") return /^\d{8}$/.test(code);
  if (method === "totp") return /^\d{6}$/.test(code);
  if (method === "recovery") return code.trim().length >= 8;
  return false;
}
