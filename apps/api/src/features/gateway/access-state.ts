import { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { every, type ScheduledJob } from "../../lib/schedule.ts";
import { accessStateSchema, type AccessState } from "../app-routes/gateway-access.ts";
import { sealFingerprint } from "../app-routes/gateway-identity.ts";
import { signConfig } from "../app-routes/gateway-config.ts";
import { SignedStream } from "./signed-stream.ts";

/**
 * The gateway's access state as Portal builds it: who may use each routed app. The content of a
 * generation depends only on the database at that generation, never on the clock, so every
 * replica builds the same bytes for it. Expiry is checked by the agent; expired rows leave the
 * state when housekeeping deletes them (which bumps the generation).
 */

export type AccessContent = Omit<AccessState, "issuedAt">;
type Client = Db | Prisma.TransactionClient;

export async function currentGeneration(db: Client): Promise<number> {
  const row = await db.gatewayAuthState.findUnique({ where: { id: 1 } });
  return Number(row?.generation ?? 0);
}

const byKey =
  <T>(key: (row: T) => string) =>
  (a: T, b: T) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

/**
 * Reads the content in one REPEATABLE READ transaction: the generation and every row are from
 * the same snapshot, and the triggers bump the generation in the transaction that changed
 * anything here. `identity` (agents that sign `X-HsuLab-Identity`) adds display names and the
 * sealed signing key for the agent token with this fingerprint.
 */
export function readAccessContent(
  db: Db,
  identity: { fingerprint: string } | null,
): Promise<AccessContent> {
  return db.$transaction((tx) => accessContentIn(tx, identity), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
}

export async function accessContentIn(
  tx: Client,
  identity: { fingerprint: string } | null,
): Promise<AccessContent> {
  // The first read fixes the snapshot every later read sees.
  const generation = await currentGeneration(tx);
  const sessions = await tx.gatewaySession.findMany({
    where: {
      session: { revokedAt: null, recoveryOnly: false },
      user: { status: "ACTIVE", mfaRecoveryRequired: false },
    },
    select: {
      tokenHash: true,
      userId: true,
      routeId: true,
      expiresAt: true,
      session: { select: { expiresAt: true } },
    },
  });
  const tokens = await tx.accessToken.findMany({
    where: { revokedAt: null },
    select: {
      id: true,
      tokenHash: true,
      ownerId: true,
      rateLimit: true,
      expiresAt: true,
      routes: { select: { routeId: true } },
    },
  });
  const routes = await tx.appRoute.findMany({
    select: {
      id: true,
      access: true,
      application: { select: { roles: { select: { role: { select: { key: true } } } } } },
    },
  });
  const userIds = [
    ...new Set([
      ...sessions.map((row) => row.userId),
      ...tokens.flatMap((row) => (row.ownerId ? [row.ownerId] : [])),
    ]),
  ];
  const users = await tx.user.findMany({
    where: { id: { in: userIds }, status: "ACTIVE", mfaRecoveryRequired: false },
    select: {
      id: true,
      username: true,
      email: true,
      displayName: true,
      roles: { select: { role: { select: { key: true } } } },
    },
  });
  // The oldest unretired key: a scheduled successor waits until the active key is retired (that
  // update bumps the generation), so the choice never depends on the time of the build.
  const key = identity
    ? await tx.gatewayIdentityKey.findFirst({
        where: { retiredAt: null, sealedFor: identity.fingerprint },
        orderBy: [{ createdAt: "asc" }, { kid: "asc" }],
        select: { kid: true, sealed: true },
      })
    : null;
  return accessContent(
    generation,
    { sessions, tokens, routes, users },
    identity !== null,
    key && { kid: key.kid, sealed: key.sealed },
  );
}

type Rows = {
  sessions: {
    tokenHash: string;
    userId: string;
    routeId: string;
    expiresAt: Date;
    session: { expiresAt: Date };
  }[];
  tokens: {
    id: string;
    tokenHash: string;
    ownerId: string | null;
    rateLimit: number | null;
    expiresAt: Date | null;
    routes: { routeId: string }[];
  }[];
  routes: { id: string; access: string; application: { roles: { role: { key: string } }[] } }[];
  users: {
    id: string;
    username: string;
    email: string;
    displayName: string;
    roles: { role: { key: string } }[];
  }[];
};

/** The content for these rows, in a fixed order whatever order the database returned. */
export function accessContent(
  generation: number,
  rows: Rows,
  withNames: boolean,
  key: { kid: string; sealed: string } | null,
): AccessContent {
  const state = accessStateSchema.omit({ issuedAt: true }).parse({
    format: 1,
    generation,
    sessions: rows.sessions
      .map((row) => ({
        hash: row.tokenHash,
        user: row.userId,
        route: row.routeId,
        expiresAt: Math.min(row.expiresAt.getTime(), row.session.expiresAt.getTime()),
      }))
      .sort(byKey((row) => row.hash)),
    users: rows.users
      .map((user) => ({
        id: user.id,
        username: user.username,
        email: user.email,
        roles: user.roles.map((row) => row.role.key).sort(),
        // Portal has no profile pictures yet, so `picture` is never set.
        ...(withNames && { name: user.displayName }),
      }))
      .sort(byKey((row) => row.id)),
    tokens: rows.tokens
      .map((row) => ({
        id: row.id,
        hash: row.tokenHash,
        owner: row.ownerId,
        routes: row.routes.map((link) => link.routeId).sort(),
        rateLimit: row.rateLimit,
        expiresAt: row.expiresAt?.getTime() ?? null,
      }))
      .sort(byKey((row) => row.id)),
    routes: rows.routes
      .map((route) => ({
        id: route.id,
        roles:
          route.access === "SSO_ROLES"
            ? route.application.roles.map((row) => row.role.key).sort()
            : null,
      }))
      .sort(byKey((row) => row.id)),
    ...(withNames && key && { identityKey: key }),
  });
  return state;
}

/** The access state stream for agents that sign identities, and one for those that do not. */
export function createAccessStreams(db: Db, signingKey: string, agentToken: string) {
  const sign = (body: string) => signConfig(body, signingKey);
  const readGeneration = () => currentGeneration(db);
  const fingerprint = sealFingerprint(agentToken);
  return {
    identity: new SignedStream({
      readGeneration,
      sign,
      project: () => readAccessContent(db, { fingerprint }),
    }),
    plain: new SignedStream({ readGeneration, sign, project: () => readAccessContent(db, null) }),
  };
}

/**
 * Removes gateway sessions past their own or their Portal sign-in's expiry, so they leave the
 * access state. Deletes only when there is something to delete: the table's statement trigger
 * bumps the generation even for an empty DELETE.
 */
export async function pruneExpiredGatewaySessions(db: Db, now = new Date()): Promise<number> {
  const expired = {
    OR: [{ expiresAt: { lte: now } }, { session: { expiresAt: { lte: now } } }],
  };
  if (!(await db.gatewaySession.findFirst({ where: expired, select: { id: true } }))) return 0;
  return (await db.gatewaySession.deleteMany({ where: expired })).count;
}

/** Every minute, so an expired session leaves agents' memory soon after its expiry. */
export function startGatewayHousekeeping(db: Db): ScheduledJob {
  return every("Gateway housekeeping", 60_000, async () => {
    await pruneExpiredGatewaySessions(db);
  });
}
