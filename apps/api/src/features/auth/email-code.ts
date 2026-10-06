import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import { isTransactionWriteConflict, type Db } from "../../lib/db.ts";
import { MailFailure, type Mailer } from "../../lib/mail.ts";
import { codeDigest, equalHex, randomCode } from "../../lib/security.ts";

const COOLDOWN_MS = 60_000;
const DAILY_LIMIT = 10;
const CODE_MS = 600_000;
export const MAX_CODE_ATTEMPTS = 5;

/**
 * Issues and mails a one-time sign-in code to the account's own address, with the shared
 * one-minute cooldown and ten-per-day quota. Sign-in and re-verification draw from the same
 * quota, so neither can be used to flood an inbox. Delivery failures are audited.
 */
export async function issueEmailCode(
  db: Db,
  config: Config,
  mailer: Mailer,
  user: { id: string; email: string },
): Promise<"sent" | "limited" | "failed"> {
  const now = new Date();
  let challenge: { id: string; code: string } | null;
  try {
    challenge = await db.$transaction(
      async (tx) => {
        const recent = await tx.emailChallenge.findFirst({
          where: { userId: user.id },
          orderBy: { createdAt: "desc" },
        });
        if (recent && now.getTime() - recent.createdAt.getTime() < COOLDOWN_MS) return null;
        const dailyCount = await tx.emailChallenge.count({
          where: { userId: user.id, createdAt: { gt: new Date(now.getTime() - 86_400_000) } },
        });
        if (dailyCount >= DAILY_LIMIT) return null;
        const id = crypto.randomUUID();
        const code = randomCode();
        await tx.emailChallenge.create({
          data: {
            id,
            userId: user.id,
            codeHash: codeDigest(config.OTP_SECRET, id, code),
            expiresAt: new Date(now.getTime() + CODE_MS),
          },
        });
        return { id, code };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (isTransactionWriteConflict(error)) return "limited";
    throw error;
  }
  if (!challenge) return "limited";
  try {
    await mailer.sendCode(user.email, challenge.code);
    return "sent";
  } catch (error) {
    const delivery = error instanceof MailFailure ? error.kind : "unknown";
    try {
      await db.$transaction([
        // Keep failed requests in the cooldown/quota history. An unknown receipt may
        // follow an accepted message, so its code retains the original expiry.
        ...(delivery === "unknown"
          ? []
          : [
              db.emailChallenge.updateMany({
                where: { id: challenge.id, consumedAt: null },
                data: { consumedAt: new Date() },
              }),
            ]),
        db.auditEvent.create({
          data: {
            actorId: user.id,
            action: "auth.email.send",
            targetType: "user",
            targetId: user.id,
            outcome: delivery === "unknown" ? "unknown" : "failure",
            detail: { delivery },
          },
        }),
      ]);
    } catch {
      process.stderr.write("Portal email delivery failure could not be audited.\n");
    }
    return "failed";
  }
}

/**
 * Checks a code against the account's latest unexpired challenge, counting the attempt
 * first so guesses stay limited even when the code is right but the caller later fails.
 * Returns the challenge ID to consume in the caller's transaction, or null.
 */
export async function checkEmailCode(
  db: Db,
  config: Config,
  userId: string,
  code: string,
): Promise<string | null> {
  const challenge = await db.emailChallenge.findFirst({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
  if (
    !challenge ||
    challenge.consumedAt ||
    challenge.expiresAt <= new Date() ||
    challenge.attempts >= MAX_CODE_ATTEMPTS
  )
    return null;
  const attempt = await db.emailChallenge.updateMany({
    where: {
      id: challenge.id,
      consumedAt: null,
      attempts: { lt: MAX_CODE_ATTEMPTS },
      expiresAt: { gt: new Date() },
    },
    data: { attempts: { increment: 1 } },
  });
  if (
    attempt.count !== 1 ||
    !equalHex(challenge.codeHash, codeDigest(config.OTP_SECRET, challenge.id, code))
  )
    return null;
  return challenge.id;
}
