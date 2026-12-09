import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Context } from "hono";
import type { Db } from "../../lib/db.ts";

/**
 * The credential connect-api presents on the bridge (docs/CONNECT-BRIDGE.md). It is its own
 * type: a distinct prefix, its own table and scopes, checked only by `authenticateBridge`. No
 * other Portal check accepts it (session cookies, CLI access tokens, gateway tokens and access
 * tokens all fail on it), and the bridge accepts nothing else.
 */

export const BRIDGE_TOKEN_PREFIX = "hcb_";
const TOKEN_SHAPE = /^hcb_[A-Za-z0-9_-]{43}$/;
export const BRIDGE_SCOPES = [
  "stream:read",
  "notify:write",
  "leases:write",
  "routes:write",
  // Chain roots and device-key revocations are pushed with this scope (chain-roots.ts, revocations.ts).
  "roster:write",
] as const;
export type BridgeScope = (typeof BRIDGE_SCOPES)[number];
/** A rotated credential stays valid this long by default, at most MAX. */
export const DEFAULT_OVERLAP_MINUTES = 60;
export const MAX_OVERLAP_MINUTES = 24 * 60;
/** How long a held long poll counts as held if its process never releases it. */
export const POLL_LEASE_MS = 35_000;

export const AUDIT_TARGET = "connect_bridge_credential";
export const bridgeAudit = {
  create: "connect_bridge.credential_create",
  rotate: "connect_bridge.credential_rotate",
  revoke: "connect_bridge.credential_revoke",
  authFailed: "connect_bridge.auth_failed",
} as const;

export const bridgeTokenDigest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export function newBridgeToken(): string {
  return `${BRIDGE_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

type CredentialRow = {
  id: string;
  scopes: string[];
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
};

export const isActiveCredential = (
  row: Omit<CredentialRow, "id" | "scopes" | "lastUsedAt">,
  now = new Date(),
) => !row.revokedAt && (!row.expiresAt || row.expiresAt > now);

export type BridgeCaller = { credentialId: string };
export type BridgeAuthResult =
  | { ok: true; caller: BridgeCaller }
  | { ok: false; status: 401 | 403; error: "invalid_bridge_credential" | "insufficient_scope" };

/**
 * Failed bridge sign-ins, written to the audit log at most once a minute per process with the
 * count of the ones not written, so a flood cannot fill the log.
 */
export class AuthFailureLog {
  private readonly db: Pick<Db, "auditEvent">;
  private readonly gapMs: number;
  private lastAt = -Infinity;
  private suppressed = 0;
  constructor(db: Pick<Db, "auditEvent">, gapMs = 60_000) {
    this.db = db;
    this.gapMs = gapMs;
  }
  record(reason: string, now = Date.now()): void {
    if (now - this.lastAt < this.gapMs) {
      this.suppressed++;
      return;
    }
    const suppressed = this.suppressed;
    this.lastAt = now;
    this.suppressed = 0;
    void this.db.auditEvent
      .create({
        data: {
          action: bridgeAudit.authFailed,
          targetType: AUDIT_TARGET,
          outcome: "failure",
          detail: { reason, suppressed },
        },
      })
      .catch(() => undefined);
  }
}

/** The bearer value of a bridge request: `Authorization: Bearer hcb_…` only, never a cookie. */
function presentedToken(c: Context): string | null {
  const header = c.req.header("authorization") ?? "";
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match && TOKEN_SHAPE.test(match[1]!) ? match[1]! : null;
}

/**
 * Checks a bridge request: an active BridgeCredential (not revoked, not past its overlap)
 * carrying `scope`. Nothing else is accepted, and cookies are never read.
 */
export async function authenticateBridge(
  db: Pick<Db, "bridgeCredential">,
  c: Context,
  scope: BridgeScope,
  failures?: AuthFailureLog,
  now = new Date(),
): Promise<BridgeAuthResult> {
  const token = presentedToken(c);
  const row = token
    ? await db.bridgeCredential.findUnique({
        where: { tokenHash: bridgeTokenDigest(token) },
        select: { id: true, scopes: true, expiresAt: true, revokedAt: true, lastUsedAt: true },
      })
    : null;
  if (!row || !isActiveCredential(row, now)) {
    failures?.record(token ? "unknown_or_inactive" : "malformed");
    return { ok: false, status: 401, error: "invalid_bridge_credential" };
  }
  if (!row.scopes.includes(scope)) {
    failures?.record("insufficient_scope");
    return { ok: false, status: 403, error: "insufficient_scope" };
  }
  // A usage hint for the admin list, written at most once a minute.
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000)
    void db.bridgeCredential
      .updateMany({ where: { id: row.id }, data: { lastUsedAt: now } })
      .catch(() => undefined);
  return { ok: true, caller: { credentialId: row.id } };
}

/** Takes this credential's one long poll; null when another one holds it. */
export async function holdPoll(
  db: Pick<Db, "bridgeCredential">,
  credentialId: string,
  now = new Date(),
): Promise<string | null> {
  const holder = randomUUID();
  const taken = await db.bridgeCredential.updateMany({
    where: {
      id: credentialId,
      OR: [{ pollUntil: null }, { pollUntil: { lt: now } }],
    },
    data: { pollHolder: holder, pollUntil: new Date(now.getTime() + POLL_LEASE_MS) },
  });
  return taken.count === 1 ? holder : null;
}

/**
 * Whether the poll may still answer: the credential is active (not revoked, not past its
 * overlap) and this request still holds its long poll. Checked after the wait, before signing.
 */
export async function pollStillHeld(
  db: Pick<Db, "bridgeCredential">,
  credentialId: string,
  holder: string,
  now = new Date(),
): Promise<"held" | "inactive" | "lost"> {
  const row = await db.bridgeCredential.findUnique({
    where: { id: credentialId },
    select: { revokedAt: true, expiresAt: true, pollHolder: true },
  });
  if (!row || !isActiveCredential(row, now)) return "inactive";
  return row.pollHolder === holder ? "held" : "lost";
}

export async function releasePoll(
  db: Pick<Db, "bridgeCredential">,
  credentialId: string,
  holder: string,
): Promise<void> {
  await db.bridgeCredential.updateMany({
    where: { id: credentialId, pollHolder: holder },
    data: { pollHolder: null, pollUntil: null },
  });
}

export type CredentialView = {
  id: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  active: boolean;
};

export function credentialView(
  row: CredentialRow & { prefix: string; createdAt: Date },
  now = new Date(),
): CredentialView {
  return {
    id: row.id,
    prefix: row.prefix,
    scopes: row.scopes,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    active: isActiveCredential(row, now),
  };
}

type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

/** Serializes credential changes across replicas. */
const lock = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(7427, 10)`;

const activeWhere = (now: Date) => ({
  revokedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

/** The newest active credential without an end: the current one (a predecessor has `expiresAt`). */
async function current(tx: Tx, now: Date) {
  return tx.bridgeCredential.findFirst({
    where: { ...activeWhere(now), expiresAt: null },
    orderBy: { createdAt: "desc" },
  });
}

async function insert(tx: Tx, actorId: string, now: Date) {
  const token = newBridgeToken();
  const row = await tx.bridgeCredential.create({
    data: {
      tokenHash: bridgeTokenDigest(token),
      prefix: token.slice(0, 12),
      scopes: [...BRIDGE_SCOPES],
      createdById: actorId,
      createdAt: now,
    },
  });
  return { token, row };
}

/** The first credential; null when one is already current (rotate it instead). */
export async function createCredential(db: Db, actorId: string, now = new Date()) {
  return db.$transaction(async (tx) => {
    await lock(tx);
    if (await current(tx, now)) return null;
    const created = await insert(tx, actorId, now);
    await tx.auditEvent.create({
      data: {
        actorId,
        action: bridgeAudit.create,
        targetType: AUDIT_TARGET,
        targetId: created.row.id,
        outcome: "success",
        detail: { scopes: created.row.scopes },
      },
    });
    return created;
  });
}

/**
 * A successor for the current credential. The old one stays valid for `overlapMinutes`
 * (0 ends it now), and any older predecessor still in its overlap ends now, so at most two
 * are ever valid. Null when there is no current credential.
 */
export async function rotateCredential(
  db: Db,
  actorId: string,
  overlapMinutes: number,
  now = new Date(),
) {
  return db.$transaction(async (tx) => {
    await lock(tx);
    const previous = await current(tx, now);
    if (!previous) return null;
    await tx.bridgeCredential.updateMany({
      where: { ...activeWhere(now), NOT: { expiresAt: null } },
      data: { revokedAt: now },
    });
    const until = new Date(now.getTime() + overlapMinutes * 60_000);
    await tx.bridgeCredential.update({
      where: { id: previous.id },
      data: overlapMinutes === 0 ? { expiresAt: now, revokedAt: now } : { expiresAt: until },
    });
    const created = await insert(tx, actorId, now);
    await tx.auditEvent.create({
      data: {
        actorId,
        action: bridgeAudit.rotate,
        targetType: AUDIT_TARGET,
        targetId: created.row.id,
        outcome: "success",
        detail: { previous: previous.id, overlapMinutes },
      },
    });
    return {
      ...created,
      previousId: previous.id,
      previousValidUntil: overlapMinutes ? until : now,
    };
  });
}

/** Revokes a credential at once; false when it was not active. */
export async function revokeCredential(db: Db, actorId: string, id: string, now = new Date()) {
  return db.$transaction(async (tx) => {
    await lock(tx);
    const ended = await tx.bridgeCredential.updateMany({
      where: { id, ...activeWhere(now) },
      data: { revokedAt: now, pollHolder: null, pollUntil: null },
    });
    if (ended.count !== 1) return false;
    await tx.auditEvent.create({
      data: {
        actorId,
        action: bridgeAudit.revoke,
        targetType: AUDIT_TARGET,
        targetId: id,
        outcome: "success",
      },
    });
    return true;
  });
}
