export type ReauthMethod = "passkey" | "email" | "totp" | "recovery";

/**
 * The account's ways to re-verify, strongest first. The first one is offered as the dialog's
 * single primary action; the rest are quiet alternatives. Email always exists; the
 * authenticator and its recovery codes only when enrolled.
 */
export function reauthMethods(status: { passkey: boolean; mfa: boolean }): {
  primary: ReauthMethod;
  others: ReauthMethod[];
} {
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
