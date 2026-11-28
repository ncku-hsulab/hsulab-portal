import { createHash, randomBytes } from "node:crypto";
import { Prisma, type EmailChange, type EmailChangeKind } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { MailFailure, type Mailer } from "../../lib/mail.ts";
import { codeDigest, equalHex, randomCode } from "../../lib/security.ts";
import { MAX_CODE_ATTEMPTS } from "../auth/email-code.ts";
import { requestNasSync } from "../nas/sync.ts";

/**
 * Changing an account's email (approved 2026-11-28). The new address must prove it receives
 * mail before anything changes: the owner types a code sent there (in the re-verified session
 * that asked), or — when an administrator asked — the recipient confirms a one-time link with
 * a POST from the confirmation page. Only then is User.email swapped, the previous address
 * told (no links), outstanding sign-in codes to the old address voided and a NAS pass
 * requested so DSM receives the new address. OIDC/SAML/gateway read User.email per token.
 */

export const CODE_MS = 600_000;
export const LINK_MS = 86_400_000;
const COOLDOWN_MS = 60_000;
const SENDS_PER_DAY = 10;
/** Requests refused as unchanged or in use still count, so the check cannot enumerate. */
const REQUESTS_PER_DAY = 20;
const DAY_MS = 86_400_000;
const REQUEST_ACTION = "user.email.change_request";

/** "n***@example.com": enough to recognise, not enough to copy. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

export const linkDigest = (token: string) => createHash("sha256").update(token).digest("hex");

export type StartResult =
  | { kind: "sent"; email: string; expiresAt: Date }
  | { kind: "unchanged" | "in_use" | "limited" | "failed" | "not_found" };

/**
 * Records the request and mails the new address. Every request (accepted or not) is audited
 * under a per-account lock and counts toward the daily budget; sends also have a one-minute
 * cooldown and their own daily quota. A newer request of the same kind replaces older ones.
 */
export async function startEmailChange(
  db: Db,
  config: Config,
  mailer: Mailer,
  input: {
    userId: string;
    newEmail: string;
    kind: EmailChangeKind;
    actorId: string;
    sessionId?: string;
  },
): Promise<StartResult> {
  const now = new Date();
  const code = input.kind === "SELF" ? randomCode() : null;
  const token = input.kind === "ADMIN" ? randomBytes(32).toString("base64url") : null;
  const reserved = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`email-change:${input.userId}`}, 0))::text`;
    const user = await tx.user.findUnique({
      where: { id: input.userId },
      select: { email: true, username: true },
    });
    if (!user) return { kind: "not_found" as const };
    const audit = (outcome: string, reason?: string) =>
      tx.auditEvent.create({
        data: {
          actorId: input.actorId,
          action: REQUEST_ACTION,
          targetType: "user",
          targetId: input.userId,
          outcome,
          detail: { kind: input.kind, ...(reason ? { reason } : {}) },
        },
      });
    const since = new Date(now.getTime() - DAY_MS);
    const [requests, sends, latest] = await Promise.all([
      tx.auditEvent.count({
        where: { action: REQUEST_ACTION, targetId: input.userId, createdAt: { gt: since } },
      }),
      tx.emailChange.count({ where: { userId: input.userId, createdAt: { gt: since } } }),
      tx.emailChange.findFirst({
        where: { userId: input.userId },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
    ]);
    if (
      requests >= REQUESTS_PER_DAY ||
      sends >= SENDS_PER_DAY ||
      (latest && now.getTime() - latest.createdAt.getTime() < COOLDOWN_MS)
    )
      return { kind: "limited" as const };
    if (input.newEmail === user.email) {
      await audit("rejected", "unchanged");
      return { kind: "unchanged" as const };
    }
    // Only "in use", never by whom; the swap re-checks with the unique index.
    if (await tx.user.count({ where: { email: input.newEmail, id: { not: input.userId } } })) {
      await audit("rejected", "in_use");
      return { kind: "in_use" as const };
    }
    await tx.emailChange.updateMany({
      where: { userId: input.userId, kind: input.kind, consumedAt: null },
      data: { consumedAt: now },
    });
    const id = crypto.randomUUID();
    const expiresAt = new Date(now.getTime() + (input.kind === "SELF" ? CODE_MS : LINK_MS));
    await tx.emailChange.create({
      data: {
        id,
        userId: input.userId,
        kind: input.kind,
        newEmail: input.newEmail,
        oldEmail: user.email,
        sessionId: input.sessionId ?? null,
        requestedById: input.kind === "ADMIN" ? input.actorId : null,
        codeHash: code ? codeDigest(config.OTP_SECRET, id, code) : null,
        tokenHash: token ? linkDigest(token) : null,
        expiresAt,
      },
    });
    await audit("requested");
    return { kind: "reserved" as const, id, expiresAt, username: user.username };
  });
  if (reserved.kind !== "reserved") return reserved;

  try {
    if (code)
      await mailer.sendNotice(
        input.newEmail,
        "HsuLab 信箱變更驗證碼",
        `你的 HsuLab 帳號（@${reserved.username}）要把 email 改成這個地址。\n驗證碼：${code}\n10 分鐘內有效。若不是你本人操作，請忽略此信，帳號的 email 不會變更。`,
      );
    else
      await mailer.sendNotice(
        input.newEmail,
        "確認 HsuLab 帳號的新 email",
        `管理員要把 HsuLab 帳號 @${reserved.username} 的 email 改成這個地址。\n請在 24 小時內開啟下方連結，確認後才會生效：\n${new URL(`/email-change#${token}`, config.PUBLIC_ORIGIN).href}\n若這不是你的帳號，請忽略此信。`,
      );
    return { kind: "sent", email: input.newEmail, expiresAt: reserved.expiresAt };
  } catch (error) {
    const delivery = error instanceof MailFailure ? error.kind : "unknown";
    try {
      await db.$transaction([
        // An unknown receipt may follow an accepted message, so that code stays usable.
        ...(delivery === "unknown"
          ? []
          : [
              db.emailChange.updateMany({
                where: { id: reserved.id, consumedAt: null },
                data: { consumedAt: new Date() },
              }),
            ]),
        db.auditEvent.create({
          data: {
            actorId: input.actorId,
            action: "user.email.change_send",
            targetType: "user",
            targetId: input.userId,
            outcome: delivery === "unknown" ? "unknown" : "failure",
            detail: { delivery },
          },
        }),
      ]);
    } catch {
      process.stderr.write("Portal email change delivery failure could not be audited.\n");
    }
    return { kind: "failed" };
  }
}

/** The owner's open request from this session, to resume the code step. */
export async function pendingSelfChange(db: Db, userId: string, sessionId: string) {
  return db.emailChange.findFirst({
    where: {
      userId,
      kind: "SELF",
      sessionId,
      consumedAt: null,
      expiresAt: { gt: new Date() },
      attempts: { lt: MAX_CODE_ATTEMPTS },
    },
    orderBy: { createdAt: "desc" },
  });
}

/** An administrator's open request for an account (shown on its page). */
export async function pendingAdminChange(db: Db, userId: string) {
  return db.emailChange.findFirst({
    where: { userId, kind: "ADMIN", consumedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Checks the owner's code: only the newest SELF request, only from the session that asked.
 * The attempt is counted before comparing, so five guesses end the request.
 */
export async function checkSelfCode(
  db: Db,
  config: Config,
  userId: string,
  sessionId: string,
  code: string,
): Promise<EmailChange | null> {
  const change = await db.emailChange.findFirst({
    where: { userId, kind: "SELF" },
    orderBy: { createdAt: "desc" },
  });
  if (
    !change ||
    change.sessionId !== sessionId ||
    change.consumedAt ||
    change.expiresAt <= new Date() ||
    change.attempts >= MAX_CODE_ATTEMPTS ||
    !change.codeHash
  )
    return null;
  const attempt = await db.emailChange.updateMany({
    where: {
      id: change.id,
      consumedAt: null,
      attempts: { lt: MAX_CODE_ATTEMPTS },
      expiresAt: { gt: new Date() },
    },
    data: { attempts: { increment: 1 } },
  });
  if (
    attempt.count !== 1 ||
    !equalHex(change.codeHash, codeDigest(config.OTP_SECRET, change.id, code))
  )
    return null;
  return change;
}

/** The newest open administrator request a link token belongs to; older links are void. */
export async function changeForLink(db: Db, token: string) {
  const change = await db.emailChange.findUnique({
    where: { tokenHash: linkDigest(token) },
    include: { user: { select: { username: true, email: true } } },
  });
  if (
    !change ||
    change.kind !== "ADMIN" ||
    change.consumedAt ||
    change.expiresAt <= new Date() ||
    change.user.email !== change.oldEmail
  )
    return null;
  return change;
}

export type ApplyResult = "changed" | "gone" | "in_use";

/**
 * Swaps the address if the request is still open and the account still has the address the
 * request was made against. Ends the account's other sessions (all of them when an
 * administrator asked), voids every other open request and sign-in code, audits, then —
 * after commit — requests a NAS pass and tells the previous address.
 */
export async function applyEmailChange(
  db: Db,
  mailer: Mailer,
  change: Pick<EmailChange, "id" | "userId" | "kind" | "newEmail" | "oldEmail" | "requestedById">,
  actorId: string | null,
  /** Self-service keeps the session that confirmed; an administrator's change keeps none. */
  keepSessionId: string | null,
): Promise<ApplyResult> {
  let told: { verified: boolean; username: string };
  try {
    const result = await db.$transaction(async (tx) => {
      const [user] = await tx.$queryRaw<
        { email: string; status: string; emailVerifiedAt: Date | null; username: string }[]
      >`SELECT "email", "status", "emailVerifiedAt", "username" FROM "User" WHERE "id" = ${change.userId}::uuid FOR UPDATE`;
      const now = new Date();
      const consumed = await tx.emailChange.updateMany({
        where: { id: change.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (!user || consumed.count !== 1 || user.email !== change.oldEmail) return "gone" as const;
      await tx.user.update({
        where: { id: change.userId },
        data: {
          email: change.newEmail,
          // A pending account still activates through its first sign-in code.
          ...(user.status === "PENDING" ? {} : { emailVerifiedAt: now }),
        },
      });
      await tx.emailChange.updateMany({
        where: { userId: change.userId, consumedAt: null },
        data: { consumedAt: now },
      });
      // Every other sign-in ends (all of them for an administrator's change). Apps follow the
      // central session: gateway access state, OIDC refresh and UserInfo stop with it.
      const revoked = await tx.session.updateMany({
        where: {
          userId: change.userId,
          revokedAt: null,
          ...(keepSessionId ? { id: { not: keepSessionId } } : {}),
        },
        data: { revokedAt: now },
      });
      // Sign-in codes already mailed to the previous address stop working, and so does a
      // pending second step that a code to that address started.
      await tx.emailChallenge.updateMany({
        where: { userId: change.userId, consumedAt: null },
        data: { consumedAt: now },
      });
      await tx.mfaChallenge.deleteMany({ where: { userId: change.userId } });
      await tx.auditEvent.create({
        data: {
          actorId,
          action: "user.email.change",
          targetType: "user",
          targetId: change.userId,
          outcome: "success",
          detail: {
            kind: change.kind,
            ...(change.requestedById ? { requestedBy: change.requestedById } : {}),
            previousEmail: maskEmail(change.oldEmail),
            email: maskEmail(change.newEmail),
            sessionsRevoked: revoked.count,
          },
        },
      });
      return { verified: user.emailVerifiedAt !== null, username: user.username };
    });
    if (result === "gone") return result;
    told = result;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return "in_use";
    throw error;
  }
  // DSM's account email is part of the NAS desired state; ask for a pass now.
  requestNasSync();
  // An address that never verified may not be the person's; it is not told.
  if (told.verified)
    try {
      await mailer.sendNotice(
        change.oldEmail,
        "HsuLab 帳號 email 已變更",
        `你的 HsuLab 帳號（@${told.username}）email 已改為 ${maskEmail(change.newEmail)}。之後的登入驗證碼與通知會寄到新地址，${keepSessionId ? "其他裝置" : "所有裝置"}上的登入已結束。\n若不是你本人或管理員的操作，請立即聯絡 contact@hsulab.net。`,
      );
    } catch {
      await db.auditEvent
        .create({
          data: {
            actorId,
            action: "user.email.change_notice",
            targetType: "user",
            targetId: change.userId,
            outcome: "failure",
          },
        })
        .catch(() => process.stderr.write("Portal email change notice could not be audited.\n"));
    }
  return "changed";
}
