import { randomInt } from "node:crypto";
import type { Db } from "../../lib/db.ts";
import { cliLoginRequest, cliUserCode } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";

/**
 * CLI sign-in approved from a signed-in app (hsulab-connect PROTOCOL §12.3.6, Q-S3). The device
 * authorization request may name the account (`login_hint`); Portal then keeps a two-digit
 * number with the device code, returns it to the terminal (`hsulab_match`) and asks that
 * account's devices to approve. The /device page shows the number among two others; only the
 * right pick approves, a wrong one denies the code. Whether the hint named a real account is
 * never revealed: the response is the same, and the lookup runs after it is sent.
 */

/** The device authorization response member carrying the number. */
export const MATCH_RESPONSE_PARAM = "hsulab_match";
/** Prompts per target account per window. */
export const PROMPTS_PER_WINDOW = 5;
export const PROMPT_WINDOW_MS = 10 * 60_000;

/** A `login_hint` that may name an account (a username or an email address), else null. */
export function loginHint(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const hint = value.trim();
  if (!hint || hint.length > 254 || /[\p{C}\s]/u.test(hint)) return null;
  return hint;
}

/** A fresh number, 10–99. */
export const matchNumber = (random: (min: number, max: number) => number = randomInt) =>
  random(10, 100);

/** Whether a stored device-code value is a match number. */
export const isMatchNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 10 && value <= 99;

/**
 * The three choices the confirm page shows: the right number and two other distinct two-digit
 * numbers, shuffled.
 */
export function matchChoices(
  match: number,
  random: (min: number, max: number) => number = randomInt,
): number[] {
  const choices = new Set([match]);
  while (choices.size < 3) choices.add(random(10, 100));
  const list = [...choices];
  for (let index = list.length - 1; index > 0; index--) {
    const other = random(0, index + 1);
    [list[index], list[other]] = [list[other]!, list[index]!];
  }
  return list;
}

/**
 * What a confirm POST does for a code with a match number: approve only with the right pick;
 * anything else (a wrong number, none, garbage) denies the code.
 */
export function matchDecision(match: number, picked: unknown): "approve" | "deny" {
  return typeof picked === "string" && /^\d{2}$/.test(picked) && Number(picked) === match
    ? "approve"
    : "deny";
}

/**
 * Notifies the hinted account, if it is an active one, unless it already had
 * `PROMPTS_PER_WINDOW` prompts in the window. Returns whether a prompt was queued (for tests;
 * callers ignore it so the outcome never shows).
 */
export async function promptLoginApproval(
  db: Db,
  input: { hint: string; userCode: string; deviceName: string | null },
  now = new Date(),
): Promise<boolean> {
  if (!cliUserCode.safeParse(input.userCode).success) return false;
  const hint = input.hint.toLowerCase();
  const user = await db.user.findFirst({
    where: {
      status: "ACTIVE",
      mfaRecoveryRequired: false,
      OR: [{ username: hint }, { email: { equals: hint, mode: "insensitive" } }],
    },
    select: { id: true },
  });
  if (!user) return false;
  return db.$transaction(async (tx) => {
    // One account's prompts in order, so parallel requests cannot all pass the count.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id}::uuid FOR UPDATE`;
    const recent = await tx.notification.count({
      where: {
        recipientId: user.id,
        topic: cliLoginRequest.key,
        createdAt: { gt: new Date(now.getTime() - PROMPT_WINDOW_MS) },
      },
    });
    if (recent >= PROMPTS_PER_WINDOW) return false;
    const created = await notify(tx, cliLoginRequest, {
      recipients: [user.id],
      subject: { type: "cli_device_code", id: input.userCode },
      data: { userCode: input.userCode, deviceName: input.deviceName },
      dedupeKey: `cli.login_request:${input.userCode}`,
    });
    return created > 0;
  });
}
