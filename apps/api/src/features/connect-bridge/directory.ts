import { sign } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { every, exclusive, type JobCoordination, type ScheduledJob } from "../../lib/schedule.ts";
import { routeAddress, routeHost, routeSuffixes } from "../app-routes/suffixes.ts";
import type { ChangeSource } from "../../lib/change-listener.ts";
import { CachedGeneration, SignedStream } from "../gateway/signed-stream.ts";
import { isAdministrator, rosterAnchor, rosterStateFrom } from "../../lib/admin-roster.ts";
import type { RosterEnvelope } from "./admin-roster.ts";
import { signingPasskeyKeyIds } from "./device-link.ts";
import { ConnectKeys, notBeforeOf, STREAM_CHAIN_KEEP } from "./keys.ts";

/**
 * HsuLab Connect's directory (P1): who exists, their roles and status, sessions revoked before
 * they expire, and routes attached to machines. A generation's content depends only on the
 * database at that generation, never on the clock, so every replica builds the same bytes:
 * which revoked sessions still count is fixed by `revokedCutoff`, which housekeeping moves
 * (bumping the generation). It rides on G0's SignedStream, with its own generation, triggers
 * and Ed25519 key.
 */

export type DirectoryUser = {
  id: string;
  username: string;
  email: string;
  name: string;
  picture: null;
  /** Role IDs, sorted. */
  roles: string[];
  /** Administrator to Connect, by the same rule as the P6 `admin` claim (`connectAdmin`). */
  admin: boolean;
  /**
   * Has at least one passkey (a PasskeyCredential row: Portal has no disabled state, removing
   * one deletes it; the same test sign-in and re-verification use). Their signing chain is then
   * rooted in a passkey; without one, the first CLI key is trusted on first use.
   */
  hasPasskey: boolean;
  /**
   * The key IDs (`passkeyKeyId`: `sha256:` + hex SHA-256 of the stored COSE key) of the
   * passkeys that can sign for Connect (`passkeyCanSign`), sorted; [] when none. Connect
   * accepts a chain's `passkeyRoot` only from this list.
   */
  passkeyKeyIds: string[];
  /**
   * An automation test account (signs in only with its key). Connect notifies Portal of every
   * document it signs (P3 connect.automation_signed) and revokes its chain when it stops being ACTIVE.
   */
  automation: boolean;
  status: "ACTIVE" | "DISABLED";
};
export type DirectoryRole = { id: string; name: string };
/** `exp`: the session's expiry, Unix seconds. */
export type RevokedSession = { sid: string; exp: number };
export type MachineRoute = {
  routeId: string;
  host: string;
  machineId: string;
  service: string;
  mode: "AUTO" | "DIRECT" | "TUNNEL";
  lease: "TEMPORARY" | null;
  revision: number;
};
/** A STREAM key and how it is endorsed by the key before it (docs/CONNECT-BRIDGE.md). */
export type StreamKeyEntry = {
  kid: string;
  /** base64url of the raw Ed25519 key. */
  x: string;
  /** ISO 8601 (UTC, milliseconds): when it may start signing. */
  notBefore: string;
  /** When it stopped signing (retired); null while current or upcoming. */
  notAfter: string | null;
  prevKid: string | null;
  /** Ed25519 by `prevKid` over JCS({kid, notBefore, prevKid, x}); null without a predecessor. */
  endorsement: string | null;
};
export type DirectoryContent = {
  format: 1;
  generation: number;
  /** The STREAM key that signs this generation (P2 publishes it). */
  keyId: string;
  /** The signing key, an upcoming one, and its endorsed predecessors (≤ 12). */
  streamKeys: StreamKeyEntry[];
  users: DirectoryUser[];
  roles: DirectoryRole[];
  revokedSessions: RevokedSession[];
  machineRoutes: MachineRoute[];
  /**
   * Every version of the signed administrator roster Portal has, ascending, from the genesis
   * (`hsulab.admin-roster/1`); [] before the genesis. Connect verifies the chain itself: the
   * genesis hash is pinned in its release, and each version is signed by an administrator of the
   * one before (docs/CONNECT-BRIDGE.md, P1).
   */
  adminRoster: RosterEnvelope[];
  /**
   * Device-key revocations Connect reported, ascending by keyId (protocol v0.9.1). Each key carries its
   * lowest chain position and the signed hsulab.key-revocation/1 document that proves it. Unsigned
   * entries are never served (round 3); hsulabd verifies the envelopes itself.
   */
  revocations: DirectoryRevocation[];
  /**
   * Each user's current chain root as Connect reports it (round 3), ascending by userId. `generation`
   * is Connect's per-user counter; it only goes up.
   */
  chainRoots: DirectoryChainRoot[];
};

export type DirectoryChainRoot = {
  userId: string;
  rootKeyId: string;
  generation: number;
};

export type DirectoryRevocation = {
  keyId: string;
  chainSeq: number;
  headHash: string;
  envelope: Record<string, unknown>;
};

type Client = Db | Prisma.TransactionClient;

export async function directoryGeneration(db: Client): Promise<number> {
  const row = await db.connectDirectoryState.findUnique({ where: { id: 1 } });
  return Number(row?.generation ?? 0);
}

const byKey =
  <T>(key: (row: T) => string) =>
  (a: T, b: T) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

/** The content of the current generation, read in one REPEATABLE READ transaction. */
export function readDirectory(
  db: Db,
  config: Pick<Config, "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX" | "PUBLIC_ORIGIN">,
  sealedFor: string,
): Promise<DirectoryContent> {
  return db.$transaction((tx) => directoryIn(tx, config, sealedFor), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
}

export async function directoryIn(
  tx: Client,
  config: Pick<Config, "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX" | "PUBLIC_ORIGIN">,
  sealedFor: string,
): Promise<DirectoryContent> {
  // The first read fixes the snapshot every later read sees.
  const state = await tx.connectDirectoryState.findUnique({ where: { id: 1 } });
  const generation = Number(state?.generation ?? 0);
  const cutoff = state?.revokedCutoff ?? new Date(0);
  const allKeys = await tx.connectSigningKey.findMany({
    where: { purpose: "STREAM" },
    select: {
      kid: true,
      sealed: true,
      sealedFor: true,
      createdAt: true,
      retiredAt: true,
      publicJwk: true,
      prevKid: true,
      endorsement: true,
    },
  });
  const key = ConnectKeys.activeOf(
    allKeys.filter((row) => row.retiredAt === null),
    sealedFor,
  );
  if (!key) throw new Error("No STREAM key; maintain() runs before reading the directory");
  const streamKeys = streamKeyChain(allKeys, key.kid);
  // People who never activated are not part of the directory.
  const users = await tx.user.findMany({
    where: { status: { in: ["ACTIVE", "DISABLED"] } },
    select: {
      id: true,
      username: true,
      email: true,
      displayName: true,
      status: true,
      kind: true,
      mfaRecoveryRequired: true,
      roles: { select: { roleId: true, role: { select: { key: true } } } },
      passkeys: { select: { publicKey: true } },
    },
  });
  const roles = await tx.role.findMany({ select: { id: true, label: true } });
  const revoked = await tx.session.findMany({
    where: { revokedAt: { not: null }, expiresAt: { gt: cutoff } },
    select: { id: true, expiresAt: true },
  });
  const routes = await tx.appRoute.findMany({
    where: { machineId: { not: null }, enabled: true },
    select: {
      id: true,
      hostnameLabel: true,
      zone: true,
      namespace: true,
      customHost: true,
      ingress: true,
      machineId: true,
      machineService: true,
      machineMode: true,
      leaseKind: true,
      revision: true,
    },
  });
  const suffixes = routeSuffixes(config);
  const rosterRows = await tx.adminRosterVersion.findMany({
    orderBy: { version: "asc" },
    select: { version: true, hash: true, issuedAt: true, envelope: true },
  });
  const chainRootRows = await tx.connectChainRoot.findMany({
    orderBy: { userId: "asc" },
    select: { userId: true, rootKeyId: true, chainGeneration: true },
  });
  // M-6: the administrators come from the roster rows and watermark read above, in this same
  // transaction, so the admin flags and the user rows always describe one snapshot.
  const watermark = await tx.adminRosterWatermark.findUnique({ where: { id: 1 } });
  const rosterState = await rosterStateFrom(
    rosterRows,
    watermark,
    rosterAnchor(config.PUBLIC_ORIGIN ?? ""),
  );
  // Only signed positions: an entry without its envelope is never served (round 3).
  const revocationRows = await tx.connectKeyRevocation.findMany({
    where: { envelope: { not: Prisma.DbNull } },
    orderBy: { keyId: "asc" },
    select: { keyId: true, chainSeq: true, headHash: true, envelope: true },
  });
  return {
    // Changing what a snapshot contains (a new field, a new rule) needs a migration that bumps
    // ConnectDirectoryState.generation; otherwise Connect keeps the older snapshot (2026-12-02).
    format: 1,
    generation,
    keyId: key.kid,
    streamKeys,
    users: users
      .map((user) => ({
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.displayName,
        picture: null,
        roles: user.roles.map((row) => row.roleId).sort(),
        // The administrator rule (lib/admin-roster.ts), over the verified roster.
        admin: isAdministrator(
          {
            id: user.id,
            kind: user.kind,
            status: user.status === "ACTIVE" && !user.mfaRecoveryRequired ? "ACTIVE" : "DISABLED",
          },
          user.roles.map((row) => row.role.key),
          rosterState,
        ),
        hasPasskey: user.passkeys.length > 0,
        passkeyKeyIds: signingPasskeyKeyIds(
          user.passkeys.map((row) => new Uint8Array(row.publicKey)),
        ),
        automation: user.kind === "AUTOMATION",
        // An account that must recover its sign-in methods gets no Connect tokens either.
        status:
          user.status === "ACTIVE" && !user.mfaRecoveryRequired
            ? ("ACTIVE" as const)
            : ("DISABLED" as const),
      }))
      .sort(byKey((row) => row.id)),
    roles: roles.map((role) => ({ id: role.id, name: role.label })).sort(byKey((row) => row.id)),
    revokedSessions: revoked
      .map((row) => ({ sid: row.id, exp: Math.floor(row.expiresAt.getTime() / 1000) }))
      .sort(byKey((row) => row.sid)),
    adminRoster: rosterRows.map((row) => row.envelope as RosterEnvelope),
    chainRoots: chainRootRows.map((row) => ({
      userId: row.userId,
      rootKeyId: row.rootKeyId,
      generation: row.chainGeneration,
    })),
    revocations: revocationRows.map((row) => ({
      keyId: row.keyId,
      chainSeq: row.chainSeq,
      headHash: row.headHash,
      envelope: row.envelope as Record<string, unknown>,
    })),
    machineRoutes: routes
      .flatMap((route) =>
        // A route with no address (an INFRA route with no INFRA suffix) is not in the directory.
        route.machineId &&
        route.machineService &&
        route.machineMode &&
        (!suffixes || routeAddress(suffixes, route) !== null)
          ? [
              {
                routeId: route.id,
                host: suffixes ? routeHost(suffixes, route) : route.hostnameLabel,
                machineId: route.machineId,
                service: route.machineService,
                mode: route.machineMode,
                lease: route.leaseKind === "TEMPORARY" ? ("TEMPORARY" as const) : null,
                revision: route.revision,
              },
            ]
          : [],
      )
      .sort(byKey((row) => row.routeId)),
  };
}

type KeyRow = {
  kid: string;
  createdAt: Date;
  retiredAt: Date | null;
  publicJwk: unknown;
  prevKid: string | null;
  endorsement: string | null;
};

/**
 * The keys a verifier needs: the signing key, any upcoming key, and the chain of
 * predecessors back through STREAM_CHAIN_KEEP endorsements (it ends at a key without one).
 * Ordered by notBefore, then kid.
 */
export function streamKeyChain(rows: readonly KeyRow[], activeKid: string): StreamKeyEntry[] {
  const byKid = new Map(rows.map((row) => [row.kid, row]));
  const picked = new Map<string, KeyRow>();
  let cursor = byKid.get(activeKid);
  for (let links = 0; cursor && links <= STREAM_CHAIN_KEEP; links++) {
    picked.set(cursor.kid, cursor);
    cursor = cursor.prevKid ? byKid.get(cursor.prevKid) : undefined;
  }
  // Upcoming: published, not yet signing (the signing key is the oldest unretired one).
  for (const row of rows) if (row.retiredAt === null) picked.set(row.kid, row);
  return [...picked.values()]
    .map((row) => ({
      kid: row.kid,
      x: (row.publicJwk as { x: string }).x,
      notBefore: notBeforeOf(row.createdAt),
      notAfter: row.retiredAt?.toISOString() ?? null,
      prevKid: row.prevKid,
      endorsement: row.endorsement,
    }))
    .sort((a, b) =>
      a.notBefore < b.notBefore ? -1 : a.notBefore > b.notBefore ? 1 : a.kid < b.kid ? -1 : 1,
    );
}

/** Notified on the gateway channel when `ConnectDirectoryState.generation` moves (a trigger). */
export const DIRECTORY_TOPIC = "connect-directory";
/** The safety re-read of the generation while notifications arrive. */
const DIRECTORY_FALLBACK_MS = 30_000;

/**
 * The stream: one build per generation in this process, signed with the STREAM key the
 * content names. `prepare()` runs key maintenance and loads that key; call it before `signed`.
 * With `changes`, the generation is read once per change (and every 30 s as a safety net)
 * however many requests and long polls ask for it; without, every ask reads it.
 */
export function createDirectoryStream(
  db: Db,
  config: Config,
  keys: ConnectKeys,
  changes?: ChangeSource,
) {
  const loaded = new Map<string, Parameters<typeof sign>[2]>();
  const wakeOn = changes && {
    changes,
    topic: DIRECTORY_TOPIC,
    fallbackMs: DIRECTORY_FALLBACK_MS,
  };
  // Before the stream: its watcher must see the cache already dropped when a change wakes it.
  const generation = wakeOn
    ? new CachedGeneration(() => directoryGeneration(db), wakeOn, {
        maxAgeMs: DIRECTORY_FALLBACK_MS,
      })
    : null;
  const stream = new SignedStream<DirectoryContent>({
    readGeneration: generation ? () => generation.get() : () => directoryGeneration(db),
    ...(wakeOn && { wakeOn }),
    project: () => readDirectory(db, config, keys.sealedFor),
    sign: (body) => {
      const keyId = (JSON.parse(body) as { keyId?: unknown }).keyId;
      const key = typeof keyId === "string" ? loaded.get(keyId) : undefined;
      if (!key) throw new Error("STREAM key not loaded");
      return sign(null, Buffer.from(body), key).toString("base64url");
    },
  });
  /** Every unretired STREAM key, so whichever one a build names can sign. */
  async function prepare() {
    await keys.maintain("STREAM");
    const rows = await db.connectSigningKey.findMany({
      where: { purpose: "STREAM", retiredAt: null, sealedFor: keys.sealedFor },
      select: { kid: true },
    });
    if (loaded.size > 8) loaded.clear();
    for (const { kid } of rows) {
      if (loaded.has(kid)) continue;
      const key = await keys.privateKey("STREAM", kid);
      if (key) loaded.set(kid, key);
    }
  }
  return { stream, prepare };
}

/**
 * Moves `revokedCutoff` to now when a revoked session expired since the last cutoff, so it
 * leaves the directory; the same update bumps the generation. Returns whether it moved.
 */
export async function advanceRevokedCutoff(db: Db, now = new Date()): Promise<boolean> {
  const state = await db.connectDirectoryState.findUnique({ where: { id: 1 } });
  if (!state) return false;
  const expired = await db.session.findFirst({
    where: { revokedAt: { not: null }, expiresAt: { gt: state.revokedCutoff, lte: now } },
    select: { id: true },
  });
  if (!expired) return false;
  await db.connectDirectoryState.update({
    where: { id: 1 },
    data: { revokedCutoff: now, generation: { increment: 1 } },
  });
  return true;
}

/** Every 10 minutes: expired revocations leave, old notify event IDs are forgotten. */
export function startConnectHousekeeping(
  db: Db,
  config: Config,
  coordination?: JobCoordination,
): ScheduledJob | null {
  if (!config.CONNECT_SEALING_KEY) return null;
  return every(
    "Connect bridge housekeeping",
    10 * 60_000,
    async () => {
      const now = new Date();
      await advanceRevokedCutoff(db, now);
      await db.connectNotifyEvent.deleteMany({
        where: { receivedAt: { lt: new Date(now.getTime() - 24 * 3600_000) } },
      });
      await db.notificationForward.deleteMany({ where: { expiresAt: { lt: now } } });
    },
    exclusive(coordination),
  );
}
