import type { Context } from "hono";

/**
 * Seam for the Turnstile check on the one step that asks a person to prove they are one: the
 * email form's 下一步, before any push, decoy or email code. The api-tokens branch provides the
 * real helper (`requireHumanCheck`); until both branches meet, every start passes.
 * Nothing else in this flow (number, Passkey, code) is checked again.
 */
export type HumanCheck = (
  c: Context,
  action: "sign-in",
  token: string | undefined,
) => Promise<boolean>;

export const noHumanCheck: HumanCheck = async () => true;
