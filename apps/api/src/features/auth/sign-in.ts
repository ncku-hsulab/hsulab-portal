import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import type { Prisma, SignInFactor } from "../../generated/prisma/client.ts";
import { AuthMethod } from "../../generated/prisma/enums.ts";
import {
  sessionCookieName,
  sessionDigest,
  sessionToken,
  SESSION_SECONDS,
  RECOVERY_SESSION_SECONDS,
} from "../../lib/security.ts";
import { metrics } from "../../lib/metrics.ts";
import { noticeNewDevice } from "./new-device.ts";

const sessionsCreated = metrics.counter(
  "hsulab_portal_sessions_created_total",
  "Portal sessions created (sign-ins completed), by method (cli: a CLI sign-in) and whether recovery-only.",
  ["method", "recovery"],
);
// Present at 0 from the start, so the first sign-in after a restart counts in increase().
for (const method of [...Object.values(AuthMethod), "cli"])
  for (const recovery of ["no", "yes"])
    sessionsCreated.inc({ method: method.toLowerCase(), recovery }, 0);

/** Every place that creates a Portal session counts it here. */
export function countSession(method: AuthMethod | "cli", recoveryOnly: boolean): void {
  sessionsCreated.inc({ method: method.toLowerCase(), recovery: recoveryOnly ? "yes" : "no" });
}

export const MFA_SECONDS = 300;
export const mfaCookiePath = "/api/v1/auth/mfa";
export const mfaCookieName = (origin: string) =>
  origin.startsWith("https:") ? "__Secure-hsulab_mfa" : "hsulab_mfa";

export type ClientMeta = { userAgent: string | null; ipAddress: string | null };

/**
 * The factor a first sign-in method proves. OAuth is strong only when the provider account has
 * two-factor sign-in on (the strong-session rule, 2026-12-09); TOTP and recovery codes are set by
 * the second step, not by the method.
 */
export function factorFor(method: AuthMethod, twoFactor = false): SignInFactor {
  switch (method) {
    case "PASSKEY":
      return "PASSKEY";
    case "DEVICE":
      return "DEVICE";
    case "AUTOMATION_KEY":
      return "AUTOMATION_KEY";
    case "GITHUB":
    case "DISCORD":
      return twoFactor ? "OAUTH_2FA" : "OAUTH";
    default:
      return "EMAIL";
  }
}
export type SignIn = { kind: "session"; token: string } | { kind: "mfa"; token: string };
type Client = Prisma.TransactionClient;

/** Recovery sessions stay restricted after re-enrollment; sign in again for full access. */
export async function createSession(
  tx: Client,
  input: {
    userId: string;
    method: AuthMethod;
    meta: ClientMeta;
    /** The sign-in that approved this one (用其他裝置核准): it already shows the result. */
    approvedFrom?: string | null;
    /** OAuth only: the provider account has two-factor sign-in on. */
    twoFactor?: boolean;
    /** A second step's factor (TOTP or recovery code); defaults to the first factor's. */
    factor?: SignInFactor;
  },
): Promise<string> {
  const token = sessionToken();
  // Login and reset serialize on the same user; a stale read cannot create full access after reset.
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE`;
  const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId } });
  const session = await tx.session.create({
    data: {
      userId: input.userId,
      tokenHash: sessionDigest(token),
      authMethod: input.method,
      factor: input.factor ?? factorFor(input.method, input.twoFactor ?? false),
      recoveryOnly: user.mfaRecoveryRequired,
      userAgent: input.meta.userAgent,
      ipAddress: input.meta.ipAddress,
      expiresAt: new Date(
        Date.now() + (user.mfaRecoveryRequired ? RECOVERY_SESSION_SECONDS : SESSION_SECONDS) * 1000,
      ),
    },
    select: { id: true },
  });
  await noticeNewDevice(tx, {
    userId: input.userId,
    sessionId: session.id,
    method: input.method,
    approvedFrom: input.approvedFrom ?? null,
    ...input.meta,
  });
  // Counted inside the transaction: a rollback after this is rare and only over-counts by one.
  countSession(input.method, user.mfaRecoveryRequired);
  return token;
}

/**
 * After a first factor: a session, or — when the account has an authenticator and the
 * factor was not a Passkey — a five-minute challenge for the authenticator or a recovery code.
 * Every first-factor route goes through here, so none can skip the second step.
 */
export async function prepareSignIn(
  tx: Client,
  input: {
    userId: string;
    method: AuthMethod;
    meta: ClientMeta;
    returnTo?: string | null;
    twoFactor?: boolean;
  },
): Promise<SignIn> {
  // Decide whether MFA is required under the same lock as reset/re-enrollment.
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${input.userId}::uuid FOR UPDATE`;
  if (input.method !== "PASSKEY") {
    const totp = await tx.totpCredential.findUnique({ where: { userId: input.userId } });
    if (totp?.confirmedAt) {
      const token = sessionToken();
      await tx.mfaChallenge.create({
        data: {
          tokenHash: sessionDigest(token),
          userId: input.userId,
          method: input.method,
          returnTo: input.returnTo ?? null,
          expiresAt: new Date(Date.now() + MFA_SECONDS * 1000),
        },
      });
      return { kind: "mfa", token };
    }
  }
  return { kind: "session", token: await createSession(tx, input) };
}

/** Sets the session cookie, or the short-lived cookie that carries the pending second step. */
export function applySignIn(c: Context, publicOrigin: string, result: SignIn): void {
  const secure = publicOrigin.startsWith("https:");
  if (result.kind === "session")
    setCookie(c, sessionCookieName(publicOrigin), result.token, {
      path: "/",
      httpOnly: true,
      secure,
      sameSite: "Lax",
      maxAge: SESSION_SECONDS,
    });
  else
    setCookie(c, mfaCookieName(publicOrigin), result.token, {
      path: mfaCookiePath,
      httpOnly: true,
      secure,
      sameSite: "Lax",
      maxAge: MFA_SECONDS,
    });
}
