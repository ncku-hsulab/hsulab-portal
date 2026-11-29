import { sign } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { every, type ScheduledJob } from "../../lib/schedule.ts";
import { routeHost, routeSuffixes } from "../app-routes/suffixes.ts";
import { SignedStream } from "../gateway/signed-stream.ts";
import { connectAdmin } from "./admin.ts";
import { ConnectKeys } from "./keys.ts";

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
export type DirectoryContent = {
  format: 1;
  generation: number;
  /** The STREAM key that signs this generation (P2 publishes it). */
  keyId: string;
  users: DirectoryUser[];
  roles: DirectoryRole[];
  revokedSessions: RevokedSession[];
  machineRoutes: MachineRoute[];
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
  config: Pick<Config, "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX">,
  sealedFor: string,
): Promise<DirectoryContent> {
  return db.$transaction((tx) => directoryIn(tx, config, sealedFor), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
}

export async function directoryIn(
  tx: Client,
  config: Pick<Config, "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX">,
  sealedFor: string,
): Promise<DirectoryContent> {
  // The first read fixes the snapshot every later read sees.
  const state = await tx.connectDirectoryState.findUnique({ where: { id: 1 } });
  const generation = Number(state?.generation ?? 0);
  const cutoff = state?.revokedCutoff ?? new Date(0);
  const keys = await tx.connectSigningKey.findMany({
    where: { purpose: "STREAM", retiredAt: null },
    select: { kid: true, sealed: true, sealedFor: true, createdAt: true },
  });
  const key = ConnectKeys.activeOf(keys, sealedFor);
  if (!key) throw new Error("No STREAM key; maintain() runs before reading the directory");
  // People who never activated are not part of the directory.
  const users = await tx.user.findMany({
    where: { status: { in: ["ACTIVE", "DISABLED"] } },
    select: {
      id: true,
      username: true,
      email: true,
      displayName: true,
      status: true,
      mfaRecoveryRequired: true,
      roles: { select: { roleId: true, role: { select: { key: true } } } },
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
      ingress: true,
      machineId: true,
      machineService: true,
      machineMode: true,
      leaseKind: true,
      revision: true,
    },
  });
  const suffixes = routeSuffixes(config);
  return {
    format: 1,
    generation,
    keyId: key.kid,
    users: users
      .map((user) => ({
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.displayName,
        picture: null,
        roles: user.roles.map((row) => row.roleId).sort(),
        admin: connectAdmin(user.roles.map((row) => row.role.key)),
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
    machineRoutes: routes
      .flatMap((route) =>
        route.machineId && route.machineService && route.machineMode
          ? [
              {
                routeId: route.id,
                host: suffixes
                  ? routeHost(suffixes, route.hostnameLabel, route.ingress)
                  : route.hostnameLabel,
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

/**
 * The stream: one build per generation in this process, signed with the STREAM key the
 * content names. `prepare()` runs key maintenance and loads that key; call it before `signed`.
 */
export function createDirectoryStream(db: Db, config: Config, keys: ConnectKeys) {
  const loaded = new Map<string, Parameters<typeof sign>[2]>();
  const stream = new SignedStream<DirectoryContent>({
    readGeneration: () => directoryGeneration(db),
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
export function startConnectHousekeeping(db: Db, config: Config): ScheduledJob | null {
  if (!config.CONNECT_SEALING_KEY) return null;
  return every("Connect bridge housekeeping", 10 * 60_000, async () => {
    const now = new Date();
    await advanceRevokedCutoff(db, now);
    await db.connectNotifyEvent.deleteMany({
      where: { receivedAt: { lt: new Date(now.getTime() - 24 * 3600_000) } },
    });
    await db.notificationForward.deleteMany({ where: { expiresAt: { lt: now } } });
  });
}
