import { createHash } from "node:crypto";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  ADMIN_ROSTER_TYPE,
  currentRosterAnchor,
  reachesWatermark,
  reloadAdminRoster,
} from "../../lib/admin-roster.ts";
import { verifyRosterChain, type RosterVerifier } from "../../lib/admin-roster-chain.ts";
import { ADMIN_ROSTER_GENESIS } from "../../lib/admin-roster-genesis.ts";
import { isTransactionWriteConflict, type Db } from "../../lib/db.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import {
  bridgeCaller,
  bridgeErrorSchema,
  bridgeRateLimitedSchema,
  bridgeSecurity,
  rateLimited,
  type BridgeDeps,
} from "./context.ts";
import { parseStrict, type Json } from "../../../../../packages/connect-jcs.ts";
import { bridgeLimits, take } from "./rate.ts";

/**
 * P9: Connect pushes the signed administrator roster (`hsulab.admin-roster/1`, protocol v0.9.0) to
 * Portal, in ascending order and idempotently: every version Connect has verified, from the genesis
 * on. The roster is self-contained (revokedSigners live in the versions), so the push is only the
 * versions. Portal verifies the whole chain with the protocol's verifier before it stores anything,
 * stores each version exactly as received (the table is append-only in the database), and raises
 * the high watermark in the same transaction. A version that conflicts with what is stored, or a
 * chain that would fall behind the watermark, is refused with 409 and logged in the audit trail.
 */

export const ADMIN_ROSTER_PATH = "/api/v1/connect-bridge/admin-roster";
export const MAX_ROSTER_VERSIONS = 200;
const MAX_PAYLOAD_CHARS = 64 * 1024;
const MAX_SIGNATURES = 16;
const MAX_ADMINS = 64;
const MAX_REVOKED_SIGNERS = 256;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const HASH = /^[A-Za-z0-9_-]{43}$/;

export const rosterEnvelopeSchema = z
  .object({
    payload: z.string().min(1).max(MAX_PAYLOAD_CHARS),
    signatures: z
      .array(
        z
          .object({ type: z.string().min(1).max(40), keyId: z.string().min(1).max(200) })
          .passthrough(),
      )
      .min(1)
      .max(MAX_SIGNATURES),
    chains: z.array(z.unknown()).max(MAX_SIGNATURES).optional(),
  })
  .passthrough()
  .openapi("ConnectAdminRosterEnvelope");

const revokedSignerSchema = z
  .object({
    userId: z.uuid(),
    keyId: z.string().min(1).max(200),
    revokedAtChainSeq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    revokedAtHeadHash: z.string().regex(HASH),
  })
  .strict();

/** The document as protocol v0.9.0 writes it. `revokedSigners` is required, even when empty. */
const rosterDocumentSchema = z
  .object({
    type: z.literal(ADMIN_ROSTER_TYPE),
    version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    prevHash: z.string(),
    admins: z
      .array(z.object({ userId: z.uuid(), chainRootKeyId: z.string().min(1).max(200) }).strict())
      .min(1)
      .max(MAX_ADMINS),
    revokedSigners: z.array(revokedSignerSchema).max(MAX_REVOKED_SIGNERS),
    issuedAt: z.string().regex(TIMESTAMP),
  })
  .strict();

/** The push: the versions only (protocol v0.9.0 needs nothing else). Unknown fields are refused. */
export const adminRosterBodySchema = z
  .object({
    versions: z.array(z.unknown()).min(1).max(MAX_ROSTER_VERSIONS),
  })
  .strict()
  .openapi("ConnectAdminRosterBatch");

/** A signed document as Connect sends it: base64url payload, signatures, optional chain proofs. */
export type RosterEnvelope = {
  payload: string;
  signatures: unknown[];
  chains?: unknown[];
} & Record<string, unknown>;

/** One version as Portal stores it: the envelope as received and the facts the chain needs. */
export type ParsedRosterVersion = {
  version: number;
  hash: string;
  prevHash: string;
  issuedAt: Date;
  envelope: Record<string, unknown>;
  admins: string[];
};

/** The one hash the roster defines: base64url(SHA-256(payload bytes)), unpadded. */
export function rosterHashOf(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("base64url");
}

const decodeStrictBase64Url = (value: string): Buffer | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) return null;
  const bytes = Buffer.from(value, "base64url");
  return bytes.toString("base64url") === value ? bytes : null;
};

/**
 * Structure only: decodes the payload, checks it is a roster document of this protocol version and
 * computes its hash. Signatures are not checked here (Connect and the machines do that). Returns
 * null for anything malformed.
 */
export function parseRosterEnvelope(raw: unknown): ParsedRosterVersion | null {
  const envelope = rosterEnvelopeSchema.safeParse(raw);
  if (!envelope.success) return null;
  const bytes = decodeStrictBase64Url(envelope.data.payload);
  if (!bytes) return null;
  let parsed: Json;
  try {
    parsed = parseStrict(bytes.toString("utf8"));
  } catch {
    return null;
  }
  const doc = rosterDocumentSchema.safeParse(parsed);
  if (!doc.success) return null;
  const { version, prevHash, admins } = doc.data;
  // The genesis has no prevHash; every later version names the previous payload's hash.
  if (version === 1 ? prevHash !== "" : !HASH.test(prevHash)) return null;
  const ids = admins.map((admin) => admin.userId);
  if (ids.some((id, index) => index > 0 && id <= ids[index - 1]!)) return null;
  const keyIds = doc.data.revokedSigners.map((signer) => signer.keyId);
  if (keyIds.some((id, index) => index > 0 && id <= keyIds[index - 1]!)) return null;
  return {
    version,
    hash: rosterHashOf(bytes),
    prevHash,
    issuedAt: new Date(doc.data.issuedAt),
    envelope: raw as Record<string, unknown>,
    admins: ids,
  };
}

export type StoredRosterVersion = { version: number; hash: string; issuedAt: Date };

/** Why a batch cannot be stored; each one changes nothing. */
export type RosterRefusal =
  | "roster_version_conflict"
  | "roster_chain_conflict"
  | "roster_version_gap"
  | "roster_issued_before_previous"
  | "roster_rollback";

/**
 * Plans the versions to store. `stored` is what Portal has (ascending, contiguous from 1, or empty
 * before the genesis); `incoming` is the batch in any order. Versions already stored are
 * idempotent when their hash matches. A version with the same number and a different hash, a
 * prevHash that does not continue the chain, a gap, or a date before the previous version refuses
 * the whole batch.
 */
export function planRosterVersions(
  stored: readonly StoredRosterVersion[],
  incoming: readonly ParsedRosterVersion[],
):
  | { ok: true; store: ParsedRosterVersion[] }
  | { ok: false; refusal: RosterRefusal; version: number } {
  const known = new Map(stored.map((row) => [row.version, row]));
  let last: { version: number; hash: string; issuedAt: Date } | null = stored.at(-1) ?? null;
  const store: ParsedRosterVersion[] = [];
  const batch = new Map<number, ParsedRosterVersion>();
  for (const item of [...incoming].sort((a, b) => a.version - b.version)) {
    const seen = batch.get(item.version);
    if (seen) {
      if (seen.hash !== item.hash)
        return { ok: false, refusal: "roster_version_conflict", version: item.version };
      continue;
    }
    batch.set(item.version, item);
    const existing = known.get(item.version);
    if (existing) {
      if (existing.hash !== item.hash)
        return { ok: false, refusal: "roster_version_conflict", version: item.version };
      continue;
    }
    const expected = (last?.version ?? 0) + 1;
    if (item.version > expected)
      return { ok: false, refusal: "roster_version_gap", version: item.version };
    if (item.version < expected)
      return { ok: false, refusal: "roster_version_conflict", version: item.version };
    const continues = last === null ? item.prevHash === "" : item.prevHash === last.hash;
    if (!continues) return { ok: false, refusal: "roster_chain_conflict", version: item.version };
    if (last && item.issuedAt.getTime() < last.issuedAt.getTime())
      return { ok: false, refusal: "roster_issued_before_previous", version: item.version };
    store.push(item);
    last = { version: item.version, hash: item.hash, issuedAt: item.issuedAt };
  }
  return { ok: true, store };
}

export type StoreResult =
  | { ok: true; stored: number; current: { version: number; hash: string } | null }
  | {
      ok: false;
      refusal:
        | RosterRefusal
        | "roster_chain_invalid"
        | "roster_verifier_unavailable"
        | "roster_not_pinned";
      version: number;
    };

export type StoreOptions = {
  verify?: RosterVerifier;
  /** The account that asked, for the audit trail of a refusal (null for Connect's push). */
  actorId?: string | null;
  /**
   * The browser's genesis submission before a genesis is pinned (legacy administrators; the release flow
   * checks the genesis by hand before pinning). Only a batch of exactly one version may then anchor on
   * itself; any other pre-pin batch is refused. Never set by the bridge.
   */
  browserGenesis?: boolean;
};

/**
 * Stores a batch in one serializable transaction. The whole chain (stored and new) must verify with
 * the protocol's verifier from the pinned genesis, and must not fall behind the high watermark: a
 * chain shorter than the watermark, or one that disagrees with it at the watermark's version, is
 * refused as a rollback. A store raises the watermark to the new head in the same transaction and
 * bumps the directory generation (the gateway state follows the administrators). This process then
 * reloads its roster. A refusal is written to the audit trail, outside the rolled-back work, so it
 * survives.
 */
export async function storeRosterVersions(
  db: Db,
  incoming: readonly ParsedRosterVersion[],
  options: StoreOptions = {},
): Promise<StoreResult> {
  const verify = options.verify ?? verifyRosterChain;
  const anchor = currentRosterAnchor();
  let result: StoreResult;
  try {
    result = await db.$transaction(
      async (tx) => {
        const rows = await tx.adminRosterVersion.findMany({
          orderBy: { version: "asc" },
          select: { version: true, hash: true, issuedAt: true, envelope: true },
        });
        const plan = planRosterVersions(rows, incoming);
        if (!plan.ok) return plan;
        const chain = [...rows, ...plan.store];
        const head = chain.at(-1);
        if (head) {
          // Only the pinned genesis anchors a chain. Before the pin, the browser's single-version genesis
          // submission verifies against itself; no other batch is anchored on its own first version.
          const genesisHash =
            anchor.genesis || (options.browserGenesis && chain.length === 1 ? chain[0]!.hash : "");
          if (genesisHash === "")
            return {
              ok: false as const,
              refusal: "roster_not_pinned" as const,
              version: head.version,
            };
          let verdict;
          try {
            verdict = await verify({
              genesisHash,
              versions: chain.map((item) => item.envelope),
              rpId: anchor.rpId,
              origins: anchor.origins,
            });
          } catch {
            return {
              ok: false as const,
              refusal: "roster_verifier_unavailable" as const,
              version: head.version,
            };
          }
          if (!verdict.ok || verdict.version !== head.version || verdict.hash !== head.hash) {
            return {
              ok: false as const,
              refusal: "roster_chain_invalid" as const,
              version: head.version,
            };
          }
        }
        const watermark = await tx.adminRosterWatermark.findUnique({ where: { id: 1 } });
        if (head && watermark && watermark.version > 0 && !reachesWatermark(chain, watermark)) {
          return { ok: false as const, refusal: "roster_rollback" as const, version: head.version };
        }
        if (plan.store.length) {
          await tx.adminRosterVersion.createMany({
            data: plan.store.map((item) => ({
              version: item.version,
              hash: item.hash,
              envelope: item.envelope as Prisma.InputJsonValue,
              issuedAt: item.issuedAt,
            })),
          });
          await tx.adminRosterWatermark.update({
            where: { id: 1 },
            data: { version: head!.version, hash: head!.hash },
          });
          await tx.connectDirectoryState.update({
            where: { id: 1 },
            data: { generation: { increment: 1 } },
          });
        }
        return {
          ok: true as const,
          stored: plan.store.length,
          current: head ? { version: head.version, hash: head.hash } : null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    // Two batches raced for the same version: the unique key refuses the loser.
    if (isTransactionWriteConflict(error) || (error as { code?: string }).code === "P2002")
      result = { ok: false, refusal: "roster_version_conflict", version: 0 };
    else throw error;
  }
  if (result.ok) {
    await reloadAdminRoster(db, verify);
  } else {
    console.error("admin roster refused", result.refusal, result.version);
    await db.auditEvent.create({
      data: {
        actorId: options.actorId ?? null,
        action: "admin_roster.refused",
        targetType: "admin_roster",
        targetId: result.version ? String(result.version) : null,
        outcome: "refused",
        detail: { refusal: result.refusal, version: result.version },
      },
    });
  }
  return result;
}

export function registerAdminRosterBridgeRoute(app: OpenAPIHono, deps: BridgeDeps): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: ADMIN_ROSTER_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description: `P9. The signed administrator roster (scope \`roster:write\`): Connect's versions of \`hsulab.admin-roster/1\` (protocol v0.9.0), ascending, from the genesis: the body is \`{versions}\` only. Portal verifies the whole chain (stored and new) with the protocol's verifier before it stores anything: a chain that does not verify, or does not start at the configured genesis, answers 409 \`roster_chain_invalid\`; a chain that falls behind the accepted high watermark answers 409 \`roster_rollback\`. A conflicting batch answers 409 and changes nothing. 503 \`roster_verifier_unavailable\` when the verifier cannot run.`,
      request: { body: { content: { "application/json": { schema: adminRosterBodySchema } } } },
      responses: {
        200: {
          description: "Stored (or already stored)",
          content: {
            "application/json": {
              schema: z.object({
                stored: z.number().int(),
                current: z.object({ version: z.number().int(), hash: z.string() }).nullable(),
              }),
            },
          },
        },
        400: {
          description: "Malformed",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        401: {
          description: "Not a bridge credential",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        403: {
          description: "Missing scope",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        409: {
          description: "Conflicts with the stored chain",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        429: {
          description: "Limit reached",
          content: { "application/json": { schema: bridgeRateLimitedSchema } },
        },
        503: {
          description: "Bridge not configured",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
      },
    }),
  );
  app.post(ADMIN_ROSTER_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "roster:write");
    if ("response" in auth) return auth.response;
    // H-2: before the genesis is pinned, nothing the bridge sends is verified against a root of trust
    // (the chain would vouch for itself). The only pre-pin write is the browser's, on the admin endpoint.
    if (ADMIN_ROSTER_GENESIS === "") return c.json({ error: "roster_not_pinned" }, 409);
    const body = adminRosterBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const parsed: ParsedRosterVersion[] = [];
    for (const raw of body.data.versions) {
      const version = parseRosterEnvelope(raw);
      if (!version) return c.json({ error: "roster_invalid" }, 400);
      parsed.push(version);
    }
    const allowed = await take(deps.db, bridgeLimits.adminRoster);
    if (!allowed.ok) return rateLimited(c, allowed.retryAfterSeconds);
    const result = await storeRosterVersions(deps.db, parsed);
    if (!result.ok) {
      return c.json(
        { error: result.refusal },
        result.refusal === "roster_verifier_unavailable" ? 503 : 409,
      );
    }
    return c.json({ stored: result.stored, current: result.current }, 200);
  });
}
