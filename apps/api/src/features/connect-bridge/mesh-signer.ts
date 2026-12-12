import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { sign, type KeyObject } from "node:crypto";
import { canonicalize } from "../../../../../packages/connect-jcs.ts";
import {
  bridgeCaller,
  bridgeErrorSchema,
  bridgeRateLimitedSchema,
  bridgeSecurity,
  rateLimited,
  type BridgeDeps,
} from "./context.ts";
import { passkeyCanSign, passkeyKeyId, signingPasskeyKeyIds } from "./device-link.ts";
import { verifyMeshChain } from "./mesh-chain.ts";
import { bridgeLimits, take } from "./rate.ts";

const path = "/api/v1/connect-bridge/mesh-signer";
const edgePath = "/api/v1/connect-bridge/mesh-edge";
const edgeRequest = z
  .object({ kind: z.enum(["gateway", "web-terminal"]) })
  .strict()
  .openapi("ConnectMeshEdgeRequest");
const keyId = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const request = z
  .object({ userId: z.uuid(), rootKeyId: keyId, keyId, links: z.array(z.unknown()).max(1024) })
  .strict()
  .openapi("ConnectMeshSignerRequest");
const result = z
  .object({ kid: z.string(), body: z.string(), signature: z.string() })
  .strict()
  .openapi("ConnectMeshSignerProof");
type Input = z.infer<typeof request>;
const seconds = (ms: number) =>
  new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");

// Never copy chain entries, key labels, machine policies or public key bytes
// into the proof. The receiving daemon independently verifies the card.
export function signMeshSigner(input: Input, stream: { key: KeyObject; kid: string }, now: number) {
  return attest(
    {
      type: "hsulab.mesh-signer/1",
      userId: input.userId,
      rootKeyId: input.rootKeyId,
      keyId: input.keyId,
    },
    stream,
    now,
  );
}

type EdgeConfig = Pick<
  BridgeDeps["config"],
  "CONNECT_GATEWAY_PUBLIC_KEY" | "CONNECT_TERMINAL_PUBLIC_KEY"
>;

// The bridge caller selects a service, never the public key to certify.
export function meshEdgeIdentity(config: EdgeConfig, kind: z.infer<typeof edgeRequest>["kind"]) {
  const { CONNECT_GATEWAY_PUBLIC_KEY: gateway, CONNECT_TERMINAL_PUBLIC_KEY: terminal } = config;
  if (gateway === terminal) return null;
  const publicKey = kind === "gateway" ? gateway : kind === "web-terminal" ? terminal : undefined;
  if (!publicKey) return null;
  const raw = Buffer.from(publicKey, "base64url");
  if (raw.length !== 32 || raw.toString("base64url") !== publicKey || raw.every((b) => b === 0))
    return null;
  return { type: "hsulab.mesh-edge/1", kind, publicKey };
}

function attest(
  subject: Record<string, string>,
  stream: { key: KeyObject; kid: string },
  now: number,
) {
  const body = canonicalize({
    ...subject,
    issuedAt: seconds(now),
    expiresAt: seconds(now + 600_000),
  });
  return {
    kid: stream.kid,
    body,
    signature: sign(null, Buffer.from(body), stream.key).toString("base64url"),
  };
}

async function authorized(deps: BridgeDeps, input: Input) {
  const { userId, rootKeyId } = input;
  const [root, user, revocations] = await deps.db.$transaction(
    [
      deps.db.connectChainRoot.findUnique({ where: { userId }, select: { rootKeyId: true } }),
      deps.db.user.findUnique({
        where: { id: userId },
        select: {
          status: true,
          mfaRecoveryRequired: true,
          passkeys: { select: { publicKey: true } },
        },
      }),
      deps.db.connectKeyRevocation.findMany({ where: { userId }, select: { keyId: true } }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  if (
    !user ||
    user.status !== "ACTIVE" ||
    user.mfaRecoveryRequired ||
    root?.rootKeyId !== rootKeyId
  )
    return false;
  const revoked = new Set(revocations.map((r) => r.keyId));
  if (revoked.has(input.keyId) || revoked.has(rootKeyId)) return false;
  const rootKey = user.passkeys.find((p) => passkeyKeyId(p.publicKey) === rootKeyId)?.publicKey;
  if (!rootKey || !passkeyCanSign(rootKey)) return false;
  if (input.keyId === rootKeyId) return input.links.length === 0;
  const active = new Set(signingPasskeyKeyIds(user.passkeys.map((p) => p.publicKey)));
  return verifyMeshChain(input, rootKey, revoked, active);
}

export function registerMeshSignerRoute(app: OpenAPIHono, deps: BridgeDeps) {
  const failure = { content: { "application/json": { schema: bridgeErrorSchema } } };
  for (const [endpoint, schema, description] of [
    [
      path,
      request,
      "Verify a Connect 2 device chain against its current Passkey root and attest only the machine-card signer for ten minutes (roster:write).",
    ],
    [
      edgePath,
      edgeRequest,
      "Attest the configured Connect 2 service key for ten minutes (roster:write).",
    ],
  ] as const) {
    app.openAPIRegistry.registerPath(
      createRoute({
        method: "post",
        path: endpoint,
        tags: ["connect-bridge"],
        security: bridgeSecurity,
        description,
        request: { body: { required: true, content: { "application/json": { schema } } } },
        responses: {
          200: {
            description: "Signed short-lived signer binding",
            content: { "application/json": { schema: result } },
          },
          400: { description: "Invalid request", ...failure },
          401: { description: "Missing bridge credential", ...failure },
          403: { description: "Missing scope or unverified signer", ...failure },
          429: {
            description: "Limit reached",
            content: { "application/json": { schema: bridgeRateLimitedSchema } },
          },
          503: { description: "Bridge not configured", ...failure },
        },
      }),
    );
  }
  app.post(edgePath, async (c) => {
    const auth = await bridgeCaller(deps, c, "roster:write");
    if ("response" in auth) return auth.response;
    const input = edgeRequest.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: "invalid_request" }, 400);
    const budget = await take(deps.db, bridgeLimits.meshEdge);
    if (!budget.ok) return rateLimited(c, budget.retryAfterSeconds);
    const identity = meshEdgeIdentity(deps.config, input.data.kind);
    if (!identity) return c.json({ error: "mesh_edge_unavailable" }, 503);
    return c.json(attest(identity, await auth.keys.signingKey("STREAM"), Date.now()), 200);
  });
  app.post(path, async (c) => {
    const auth = await bridgeCaller(deps, c, "roster:write");
    if ("response" in auth) return auth.response;
    const input = request.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: "invalid_request" }, 400);
    const budget = await take(deps.db, bridgeLimits.meshSigner);
    if (!budget.ok) return rateLimited(c, budget.retryAfterSeconds);
    if (!(await authorized(deps, input.data)))
      return c.json({ error: "unverified_mesh_signer" }, 403);
    return c.json(
      signMeshSigner(input.data, await auth.keys.signingKey("STREAM"), Date.now()),
      200,
    );
  });
}
