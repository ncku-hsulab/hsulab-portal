import type { Db } from "../../lib/db.ts";
import {
  generateIdentityKey,
  sealFingerprint,
  sealIdentityKey,
  type IdentityJwk,
} from "../app-routes/gateway-identity.ts";

/**
 * Gateway identity signing keys. Portal generates each P-256 key, keeps only the public JWK and
 * the private key sealed for the agent token, and never stores or logs the private key in the
 * clear. The newest unretired key signs; a retired key stays published for a grace period so
 * apps that cached the key set keep verifying assertions made just before a rotation.
 */

/** Keys rotate on their own after this long. */
export const IDENTITY_KEY_ROTATE_MS = 30 * 24 * 60 * 60 * 1000;
/** A retired key stays in the published key set this long (assertions live 60 s). */
export const IDENTITY_KEY_GRACE_MS = 24 * 60 * 60 * 1000;
/** How long one API process trusts its last look at the active key. */
const CHECK_MS = 60_000;

export type ActiveIdentityKey = { kid: string; sealed: string };

let checked: { fingerprint: string; at: number; key: ActiveIdentityKey } | null = null;

/** Forgets the cached active key (tests, and after a manual rotation in this process). */
export function forgetIdentityKey() {
  checked = null;
}

/**
 * Replaces the active key in one transaction (the table's trigger bumps the access generation,
 * so every agent receives the new key within about a second). `revokePrevious` unpublishes the
 * old keys at once, for a suspected compromise.
 */
export async function rotateIdentityKey(
  db: Db,
  agentToken: string,
  options: {
    now?: Date;
    revokePrevious?: boolean;
    onlyIf?: (active: Active | null) => boolean;
  } = {},
): Promise<ActiveIdentityKey | null> {
  const now = options.now ?? new Date();
  const fingerprint = sealFingerprint(agentToken);
  const result = await db.$transaction(async (tx) => {
    // One rotation at a time across API replicas.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7426, 1)`;
    const active = await tx.gatewayIdentityKey.findFirst({
      where: { retiredAt: null },
      orderBy: { createdAt: "desc" },
    });
    if (options.onlyIf && !options.onlyIf(active)) return active;
    const retiredAt = options.revokePrevious
      ? new Date(now.getTime() - IDENTITY_KEY_GRACE_MS)
      : now;
    await tx.gatewayIdentityKey.updateMany({
      where: options.revokePrevious ? {} : { retiredAt: null },
      data: { retiredAt },
    });
    await tx.gatewayIdentityKey.deleteMany({
      where: { retiredAt: { lt: new Date(now.getTime() - 2 * IDENTITY_KEY_GRACE_MS) } },
    });
    const { publicJwk, privateDer } = generateIdentityKey();
    const sealed = sealIdentityKey(privateDer, publicJwk.kid, agentToken);
    privateDer.fill(0);
    return tx.gatewayIdentityKey.create({
      data: { kid: publicJwk.kid, publicJwk, sealed, sealedFor: fingerprint, createdAt: now },
    });
  });
  checked = null;
  return result && { kid: result.kid, sealed: result.sealed };
}

type Active = { kid: string; sealed: string; sealedFor: string; createdAt: Date };

const needsRotation = (fingerprint: string, now: Date) => (active: Active | null) =>
  !active ||
  active.sealedFor !== fingerprint ||
  now.getTime() - active.createdAt.getTime() >= IDENTITY_KEY_ROTATE_MS;

/**
 * The key agents sign with, created on first use and rotated on schedule or when the agent
 * token changed (a key sealed for an old token is useless to the agents).
 */
export async function activeIdentityKey(
  db: Db,
  agentToken: string,
  now = new Date(),
): Promise<ActiveIdentityKey | null> {
  const fingerprint = sealFingerprint(agentToken);
  if (checked?.fingerprint === fingerprint && now.getTime() - checked.at < CHECK_MS)
    return checked.key;
  const due = needsRotation(fingerprint, now);
  let active: Active | null = await db.gatewayIdentityKey.findFirst({
    where: { retiredAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (due(active)) {
    const rotated = await rotateIdentityKey(db, agentToken, { now, onlyIf: due });
    active = rotated
      ? await db.gatewayIdentityKey.findUnique({ where: { kid: rotated.kid } })
      : null;
  }
  if (!active || active.sealedFor !== fingerprint) return null;
  const key = { kid: active.kid, sealed: active.sealed };
  checked = { fingerprint, at: now.getTime(), key };
  return key;
}

/** The public key set: the active key and keys retired within the grace period. */
export async function publishedIdentityKeys(
  db: Db,
  now = new Date(),
): Promise<{ keys: IdentityJwk[] }> {
  const rows = await db.gatewayIdentityKey.findMany({
    where: {
      OR: [
        { retiredAt: null },
        { retiredAt: { gt: new Date(now.getTime() - IDENTITY_KEY_GRACE_MS) } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  return { keys: rows.map((row) => row.publicJwk as IdentityJwk) };
}
