import type { SignInFactor } from "../generated/prisma/client.ts";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { isAdministrator } from "./administrators.ts";

export const SESSION_COOKIE = "__Host-hsulab_session";
// Central sign-in lasts 30 days so apps can renew silently the next day; revocation,
// account disabling and role changes still apply immediately to every renewal.
export const SESSION_SECONDS = 60 * 60 * 24 * 30;
export const RECOVERY_SESSION_SECONDS = 300;

/** All protected services share the same session state policy. Recovery is opt-in. */
export function isActiveSession<
  T extends {
    revokedAt: Date | null;
    expiresAt: Date;
    recoveryOnly: boolean;
    user: { status: string; mfaRecoveryRequired: boolean };
  },
>(session: T | null | undefined, allowRecovery = false): session is T {
  return Boolean(
    session &&
    !session.revokedAt &&
    session.expiresAt > new Date() &&
    session.user.status === "ACTIVE" &&
    (allowRecovery || (!session.recoveryOnly && !session.user.mfaRecoveryRequired)),
  );
}

export function sessionCookieName(origin: string): string {
  return new URL(origin).protocol === "https:" ? SESSION_COOKIE : "hsulab_session_dev";
}

export function randomCode(): string {
  return randomInt(0, 100_000_000).toString().padStart(8, "0");
}

export function codeDigest(secret: string, challengeId: string, code: string): string {
  return createHmac("sha256", secret).update(`${challengeId}:${code}`).digest("hex");
}

export function sessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function sessionDigest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export { RECENT_SIGN_IN_MS, isRecentSignIn } from "../../../../packages/recent-sign-in.ts";

export function equalHex(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function normalizedIdentity(value: string): string {
  return value.trim().toLowerCase();
}

/** The factors that count as strong for a high-risk action (strong session, 2026-12-09). */
export const STRONG_FACTORS: ReadonlySet<SignInFactor> = new Set<SignInFactor>([
  "PASSKEY",
  "TOTP",
  "OAUTH_2FA",
  "DEVICE",
]);

/** Whether a session's factor makes it a strong session. */
export const isStrongFactor = (factor: SignInFactor | null | undefined): boolean =>
  Boolean(factor && STRONG_FACTORS.has(factor));

export function hasAdminRole(auth: { roles: readonly string[] } | null): boolean {
  return auth?.roles.includes("admin") ?? false;
}

/**
 * The role keys that count for an account: `admin` only for a person who holds it (lib/administrators.ts).
 * Automation test accounts are never administrators (granting one is refused, see
 * features/admin/users-routes.ts).
 */
export function effectiveRoles(user: { kind: string }, roleKeys: readonly string[]): string[] {
  const others = roleKeys.filter((key) => key !== "admin");
  return isAdministrator(user, roleKeys) ? [...others, "admin"] : others;
}

export function removesActiveAdmin(
  status: string,
  roles: readonly string[],
  nextStatus: string | undefined,
  nextRoles: readonly string[] | undefined,
): boolean {
  return (
    status === "ACTIVE" &&
    roles.includes("admin") &&
    (nextStatus === "DISABLED" || (nextRoles !== undefined && !nextRoles.includes("admin")))
  );
}

/** One cookie's raw value from a `Cookie` request header (for the node:http identity servers). */
export function cookieFromHeader(header: string | undefined, name: string): string | undefined {
  for (const entry of (header ?? "").split(";")) {
    const [key, value] = entry.trim().split("=");
    if (key === name) return value;
  }
  return undefined;
}
