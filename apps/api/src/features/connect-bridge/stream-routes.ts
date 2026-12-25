import { gzipSync } from "node:zlib";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { holdPoll, pollStillHeld, releasePoll } from "./credentials.ts";
import {
  bridgeCaller,
  bridgeErrorSchema,
  bridgeRateLimitedSchema,
  bridgeSecurity,
  rateLimited,
  type BridgeDeps,
} from "./context.ts";
import { createDirectoryStream } from "./directory.ts";
import { bridgeLimits, take } from "./rate.ts";

/** How long one P1 request waits for a change. */
export const STREAM_WAIT_MS = 25_000;
export const STREAM_PATH = "/api/v1/connect-bridge/stream";
export const STREAM_KEYS_PATH = "/api/v1/connect-bridge/stream-keys";

const signedDirectorySchema = z
  .object({
    kind: z.literal("snapshot"),
    generation: z.number().int(),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    keyId: z.string(),
    body: z.string().openapi({
      description:
        "Canonical JSON (sorted keys) of {format:1, generation, keyId, users, roles, revokedSessions, machineRoutes, issuedAt}; the signature covers these exact bytes.",
    }),
    signature: z.string().openapi({ description: "Ed25519 over `body`, base64url." }),
  })
  .openapi("ConnectDirectorySnapshot");
const jwkSetSchema = z
  .object({
    keys: z.array(z.record(z.string(), z.string())),
    /** The keys that may sign a member's Passkey into the member's chain, before and after their use too. */
    memberKeys: z.array(z.record(z.string(), z.string())),
  })
  .openapi("ConnectJwkSet");

/**
 * Whether a snapshot answers something the caller asked for. A repeat of the generation it
 * was already sent (in the last minute) without a digest mismatch is unprompted, like a
 * request without a generation: those are limited to one a minute.
 */
export class ServedSnapshots {
  private readonly last = new Map<string, { generation: number; at: number }>();
  repeat(credentialId: string, generation: number, now = Date.now()): boolean {
    const seen = this.last.get(credentialId);
    return Boolean(seen && seen.generation === generation && now - seen.at < 60_000);
  }
  served(credentialId: string, generation: number, now = Date.now()): void {
    if (this.last.size > 32) this.last.clear();
    this.last.set(credentialId, { generation, at: now });
  }
}

export function registerStreamRoutes(app: OpenAPIHono, deps: BridgeDeps): void {
  const directory = deps.keys
    ? createDirectoryStream(deps.db, deps.config, deps.keys, deps.changes)
    : null;
  const served = new ServedSnapshots();

  app.openAPIRegistry.registerPath(
    createRoute({
      method: "get",
      path: STREAM_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description:
        "P1. HsuLab Connect's signed directory (scope `stream:read`). Sends a snapshot when the caller has no generation, an older or newer one, or the same one with another digest; otherwise waits up to 25 s for a change, then 204. One request at a time per credential (409). Snapshots the caller did not need are limited to one a minute (429). gzip when accepted.",
      request: {
        query: z.object({
          generation: z
            .string()
            .regex(/^\d{1,15}$/)
            .optional(),
          digest: z
            .string()
            .regex(/^[0-9a-f]{64}$/)
            .optional(),
        }),
      },
      responses: {
        200: {
          description: "Snapshot",
          content: { "application/json": { schema: signedDirectorySchema } },
        },
        204: { description: "Unchanged after waiting" },
        400: {
          description: "Bad query",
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
          description: "Another long poll holds this credential",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        429: {
          description: "Unprompted snapshot within a minute",
          content: { "application/json": { schema: bridgeRateLimitedSchema } },
        },
        503: {
          description: "Bridge not configured",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
      },
    }),
  );
  app.get(STREAM_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "stream:read");
    if ("response" in auth) return auth.response;
    const rawGeneration = c.req.query("generation");
    // `digest=` (empty) with generation 0 is how a consumer with no state asks; same as none.
    const rawDigest = c.req.query("digest") || undefined;
    if (
      (rawGeneration !== undefined && !/^\d{1,15}$/.test(rawGeneration)) ||
      (rawDigest !== undefined && !/^[0-9a-f]{64}$/.test(rawDigest)) ||
      (rawDigest === undefined && rawGeneration !== undefined && rawGeneration !== "0") ||
      (rawDigest !== undefined && rawGeneration === undefined)
    )
      return c.json({ error: "invalid_request" }, 400);
    const held = rawDigest === undefined ? null : Number(rawGeneration);
    const { stream, prepare } = directory!;
    const credentialId = auth.caller.credentialId;
    const holder = await holdPoll(deps.db, credentialId);
    if (!holder) return c.json({ error: "poll_in_progress" }, 409);
    try {
      await prepare();
      let generation = await stream.generation();
      let prompted: boolean;
      let mismatch = false;
      if (held === null) prompted = false;
      else if (held !== generation) prompted = true;
      else if ((await stream.snapshot(generation)).digest !== rawDigest) prompted = mismatch = true;
      else {
        const woke = await stream.wait(held, STREAM_WAIT_MS, c.req.raw.signal);
        if (woke <= held || c.req.raw.signal.aborted) return c.body(null, 204);
        generation = woke;
        prompted = true;
        await prepare();
      }
      // A credential revoked (or a poll taken over) during the wait gets nothing more.
      const still = await pollStillHeld(deps.db, credentialId, holder);
      if (still === "inactive") return c.json({ error: "invalid_bridge_credential" }, 401);
      if (still === "lost") return c.json({ error: "poll_in_progress" }, 409);
      const signed = await stream.signed(generation);
      if (!prompted || (!mismatch && served.repeat(credentialId, signed.generation))) {
        const allowed = await take(deps.db, bridgeLimits.snapshots);
        if (!allowed.ok) return rateLimited(c, allowed.retryAfterSeconds);
      }
      served.served(credentialId, signed.generation);
      const keyId = (JSON.parse(signed.body) as { keyId: string }).keyId;
      return sendJson(c, {
        kind: "snapshot",
        generation: signed.generation,
        digest: signed.digest,
        keyId,
        body: signed.body,
        signature: signed.signature,
      });
    } finally {
      await releasePoll(deps.db, credentialId, holder).catch(() => undefined);
    }
  });

  app.openAPIRegistry.registerPath(
    createRoute({
      method: "get",
      path: STREAM_KEYS_PATH,
      tags: ["connect-bridge"],
      description:
        "P2. Public Ed25519 keys (JWK set) for P1 signatures: the signing key, an upcoming one and recently retired ones. `memberKeys` are the keys that add a member's Passkey to the member's chain (PROTOCOL.md 12.35), never dropped. Cacheable for an hour; refetch on an unknown key ID.",
      responses: {
        200: {
          description: "Key set",
          content: { "application/jwk-set+json": { schema: jwkSetSchema } },
        },
        503: {
          description: "Bridge not configured",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
      },
    }),
  );
  app.get(STREAM_KEYS_PATH, async (c) => {
    if (!deps.keys) return c.json({ error: "connect_bridge_not_configured" }, 503);
    const { keys } = await deps.keys.published("STREAM");
    c.header("Cache-Control", "public, max-age=3600");
    c.header("Content-Type", "application/jwk-set+json");
    return c.body(JSON.stringify({ keys, memberKeys: deps.memberKeys.published }), 200);
  });
}

/** JSON, gzipped when the caller accepts it. */
function sendJson(c: Context, value: unknown): Response {
  const text = JSON.stringify(value);
  c.header("Content-Type", "application/json");
  c.header("Vary", "Accept-Encoding");
  if (!/\bgzip\b/.test(c.req.header("accept-encoding") ?? "")) return c.body(text, 200);
  c.header("Content-Encoding", "gzip");
  return c.body(gzipSync(text), 200);
}
