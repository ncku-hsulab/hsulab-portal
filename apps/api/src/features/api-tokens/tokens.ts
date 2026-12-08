import { createHash, randomBytes } from "node:crypto";
import { z } from "@hono/zod-openapi";
import type { ApiScope, Prisma } from "../../generated/prisma/client.ts";
import { TOKEN_SCOPES, scopeFromDb, scopeToDb, type TokenScopeName } from "../../lib/api-policy.ts";
import type { Db } from "../../lib/db.ts";

/**
 * Personal API tokens: a script calls the Portal API as its owner, limited to its scopes.
 * Only the SHA-256 of the secret is kept; the secret is shown once. (Route access tokens, which
 * pass the apps gateway, live in features/access-tokens.)
 */

export const API_TOKEN_PREFIX = "hsp_";
export const API_TOKEN_MAX_DAYS = 365;
export const API_TOKEN_DEFAULT_DAYS = 90;
/** Active tokens one person may hold. */
export const API_TOKENS_PER_USER = 20;
/** After 輪替, the old secret keeps working at most this long (立即撤銷舊密鑰 ends it sooner). */
export const ROTATION_OVERLAP_HOURS = 24;
/** `lastUsedAt` is written at most this often per token. */
const LAST_USED_EVERY_MS = 60_000;
const DAY_MS = 86_400_000;

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const newSecret = () => `${API_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
/** Whether a Bearer value is shaped like an API token (and so never a CLI OAuth token). */
export const isApiTokenValue = (value: string) =>
  value.startsWith(API_TOKEN_PREFIX) && value.length <= 128;

export const apiScopeSchema = z.enum(TOKEN_SCOPES);
export const apiTokenSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    prefix: z.string(),
    scopes: z.array(apiScopeSchema),
    owner: z.object({ id: z.uuid(), displayName: z.string(), username: z.string() }),
    expiresAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    lastUsedFrom: z.string().nullable(),
    rotatedAt: z.iso.datetime().nullable(),
    /** After a rotation, the previous secret keeps working until then. */
    previousValidUntil: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("ApiToken");
export const createdApiTokenSchema = z
  .object({ token: z.string(), item: apiTokenSchema })
  .openapi("CreatedApiToken");
export const newApiTokenSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(apiScopeSchema).min(1).max(TOKEN_SCOPES.length),
    /** Days until it stops working: 1–365. */
    expiresInDays: z.number().int().min(1).max(API_TOKEN_MAX_DAYS),
  })
  .strict()
  .openapi("NewApiToken");
export const rotateApiTokenSchema = z
  .object({
    /** How long the old secret keeps working, so scripts can switch over (0–24 h, default 24). */
    overlapHours: z
      .number()
      .int()
      .min(0)
      .max(ROTATION_OVERLAP_HOURS)
      .default(ROTATION_OVERLAP_HOURS),
  })
  .strict()
  .openapi("RotateApiToken");

export const apiTokenInclude = {
  user: { select: { id: true, displayName: true, username: true } },
} as const;
type Record_ = Prisma.ApiTokenGetPayload<{ include: typeof apiTokenInclude }>;

const scopeNames = (scopes: readonly ApiScope[]) =>
  scopes
    .map((scope) => scopeFromDb(scope))
    .filter((scope): scope is TokenScopeName => scope !== null)
    .sort();

export function apiTokenView(record: Record_) {
  return {
    id: record.id,
    name: record.name,
    prefix: record.prefix,
    scopes: scopeNames(record.scopes),
    owner: record.user,
    expiresAt: record.expiresAt.toISOString(),
    lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
    lastUsedFrom: record.lastUsedFrom,
    rotatedAt: record.rotatedAt?.toISOString() ?? null,
    previousValidUntil:
      record.previousHash && record.previousValidUntil
        ? record.previousValidUntil.toISOString()
        : null,
    revokedAt: record.revokedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}

type Audit = { actorId: string; tokenId: string; action: string; detail?: Prisma.InputJsonValue };
const audit = (tx: Prisma.TransactionClient, entry: Audit) =>
  tx.auditEvent.create({
    data: {
      actorId: entry.actorId,
      action: entry.action,
      targetType: "api_token",
      targetId: entry.tokenId,
      outcome: "success",
      ...(entry.detail === undefined ? {} : { detail: entry.detail }),
    },
  });

/** Creates a token for `userId`; null when they already hold the most active tokens. */
export async function createApiToken(
  db: Db,
  userId: string,
  input: z.infer<typeof newApiTokenSchema>,
  now = new Date(),
) {
  const token = newSecret();
  const scopes = [...new Set(input.scopes)].sort();
  const record = await db.$transaction(async (tx) => {
    // Serialises one person's creations, so the cap holds under concurrent requests.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`api-token:${userId}`}))`;
    const active = await tx.apiToken.count({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
    });
    if (active >= API_TOKENS_PER_USER) return null;
    const created = await tx.apiToken.create({
      data: {
        userId,
        name: input.name,
        prefix: token.slice(0, 10),
        tokenHash: digest(token),
        scopes: scopes.map((scope) => scopeToDb(scope) as ApiScope),
        expiresAt: new Date(now.getTime() + input.expiresInDays * DAY_MS),
      },
      include: apiTokenInclude,
    });
    await audit(tx, {
      actorId: userId,
      tokenId: created.id,
      action: "api_token.create",
      detail: { scopes, days: input.expiresInDays },
    });
    return created;
  });
  return record ? { token, item: apiTokenView(record) } : null;
}

/** A new secret; the old one keeps working for `overlapHours` (0 ends it at once). */
export async function rotateApiToken(
  db: Db,
  actorId: string,
  where: Prisma.ApiTokenWhereInput,
  overlapHours: number,
  now = new Date(),
) {
  const token = newSecret();
  const record = await db.$transaction(async (tx) => {
    const current = await tx.apiToken.findFirst({
      where: { ...where, revokedAt: null, expiresAt: { gt: now } },
    });
    if (!current) return null;
    const updated = await tx.apiToken.update({
      where: { id: current.id },
      data: {
        tokenHash: digest(token),
        prefix: token.slice(0, 10),
        previousHash: overlapHours > 0 ? current.tokenHash : null,
        previousValidUntil:
          overlapHours > 0 ? new Date(now.getTime() + overlapHours * 3_600_000) : null,
        rotatedAt: now,
      },
      include: apiTokenInclude,
    });
    await audit(tx, {
      actorId,
      tokenId: current.id,
      action: "api_token.rotate",
      detail: { overlapHours },
    });
    return updated;
  });
  return record ? { token, item: apiTokenView(record) } : null;
}

/**
 * 立即撤銷舊密鑰: ends a rotation overlap now, so only the new secret works. Null when the token
 * is not found or has no old secret still working.
 */
export async function revokePreviousApiToken(
  db: Db,
  actorId: string,
  where: Prisma.ApiTokenWhereInput,
  now = new Date(),
) {
  const record = await db.$transaction(async (tx) => {
    const current = await tx.apiToken.findFirst({
      where: {
        ...where,
        revokedAt: null,
        previousHash: { not: null },
        previousValidUntil: { gt: now },
      },
    });
    if (!current) return null;
    const updated = await tx.apiToken.update({
      where: { id: current.id },
      data: { previousHash: null, previousValidUntil: null },
      include: apiTokenInclude,
    });
    await audit(tx, {
      actorId,
      tokenId: current.id,
      action: "api_token.revoke_previous",
      detail: { validUntil: current.previousValidUntil!.toISOString() },
    });
    return updated;
  });
  return record ? apiTokenView(record) : null;
}

export async function revokeApiToken(
  db: Db,
  actorId: string,
  where: Prisma.ApiTokenWhereInput,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const token = await tx.apiToken.findFirst({ where: { ...where, revokedAt: null } });
    if (!token) return false;
    await tx.apiToken.update({
      where: { id: token.id },
      data: {
        revokedAt: new Date(),
        revokedById: actorId,
        previousHash: null,
        previousValidUntil: null,
      },
    });
    await audit(tx, {
      actorId,
      tokenId: token.id,
      action: "api_token.revoke",
      detail: { by: actorId === token.userId ? "owner" : "admin" },
    });
    return true;
  });
}

/** Who a valid API token speaks for. */
export type ApiTokenGrant = {
  id: string;
  userId: string;
  prefix: string;
  scopes: TokenScopeName[];
};

/**
 * The token a Bearer value names, while it is unrevoked and unexpired (a rotated-out secret
 * only within its overlap). Records the last use at most once a minute.
 */
export async function resolveApiToken(
  db: Db,
  value: string,
  source: string | null,
  now = new Date(),
): Promise<ApiTokenGrant | null> {
  if (!isApiTokenValue(value)) return null;
  const hash = digest(value);
  const record = await db.apiToken.findFirst({
    where: {
      revokedAt: null,
      expiresAt: { gt: now },
      OR: [{ tokenHash: hash }, { previousHash: hash, previousValidUntil: { gt: now } }],
    },
    select: { id: true, userId: true, prefix: true, scopes: true, lastUsedAt: true },
  });
  if (!record) return null;
  if (!record.lastUsedAt || now.getTime() - record.lastUsedAt.getTime() >= LAST_USED_EVERY_MS)
    await db.apiToken.updateMany({
      where: {
        id: record.id,
        OR: [
          { lastUsedAt: null },
          { lastUsedAt: { lte: new Date(now.getTime() - LAST_USED_EVERY_MS) } },
        ],
      },
      data: { lastUsedAt: now, lastUsedFrom: source?.slice(0, 64) ?? null },
    });
  return {
    id: record.id,
    userId: record.userId,
    prefix: record.prefix,
    scopes: scopeNames(record.scopes),
  };
}
