import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import type { AuthMethod, Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import {
  sessionCookieName,
  sessionDigest,
  sessionToken,
  SESSION_SECONDS,
} from "../../lib/security.ts";

export const MFA_SECONDS = 300;
export const mfaCookiePath = "/api/v1/auth/mfa";
export const mfaCookieName = (origin: string) =>
  origin.startsWith("https:") ? "__Secure-hsulab_mfa" : "hsulab_mfa";

export type ClientMeta = { userAgent: string | null; ipAddress: string | null };
export type SignIn = { kind: "session"; token: string } | { kind: "mfa"; token: string };
type Client = Db | Prisma.TransactionClient;

/** A full session for this account, with the device it was created on. */
export async function createSession(
  tx: Client,
  input: { userId: string; method: AuthMethod; meta: ClientMeta },
): Promise<string> {
  const token = sessionToken();
  await tx.session.create({
    data: {
      userId: input.userId,
      tokenHash: sessionDigest(token),
      authMethod: input.method,
      userAgent: input.meta.userAgent,
      ipAddress: input.meta.ipAddress,
      expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000),
    },
  });
  return token;
}

/**
 * After a first factor: a session, or — when the account has an authenticator and the
 * factor was not a Passkey — a five-minute challenge for the authenticator or a recovery code.
 * Every first-factor route goes through here, so none can skip the second step.
 */
export async function prepareSignIn(
  tx: Client,
  input: { userId: string; method: AuthMethod; meta: ClientMeta; returnTo?: string | null },
): Promise<SignIn> {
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
