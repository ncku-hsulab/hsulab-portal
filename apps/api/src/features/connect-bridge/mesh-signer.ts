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
import type { TrustedMemberKeys } from "./device-chain.ts";
import {
  activeMeshSigner,
  meshApproval,
  meshApprovalRequest,
  meshSignerRequest,
} from "./mesh-approval.ts";
import { meshGroupApproval, meshGroupApprovalRequest } from "./mesh-group-approval.ts";
import { bridgeLimits, take, type RateWindow } from "./rate.ts";

const path = "/api/v1/connect-bridge/mesh-signer";
const edgePath = "/api/v1/connect-bridge/mesh-edge";
const edgeRequest = z
  .object({ kind: z.enum(["gateway", "web-terminal"]) })
  .strict()
  .openapi("ConnectMeshEdgeRequest");
const request = meshSignerRequest.openapi("ConnectMeshSignerRequest");
const approvalPath = "/api/v1/connect-bridge/mesh-approval";
const groupApprovalPath = "/api/v1/connect-bridge/mesh-group-approval";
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
  subject: Record<string, string | number>,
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

export function registerMeshSignerRoute(app: OpenAPIHono, deps: BridgeDeps) {
  const failure = { content: { "application/json": { schema: bridgeErrorSchema } } };
  for (const [endpoint, schema, description] of [
    [
      groupApprovalPath,
      meshGroupApprovalRequest,
      "Record the next signed LAB group commitment, or omit approval to renew only the latest version for ten minutes (roster:write).",
    ],
    [
      approvalPath,
      meshApprovalRequest,
      "Record a LAB policy commitment signed by a current administrator, or omit approval to renew proof of the exact recorded version for ten minutes (roster:write).",
    ],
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
          ...(endpoint === approvalPath || endpoint === groupApprovalPath
            ? {
                409: {
                  description:
                    endpoint === groupApprovalPath
                      ? "Group version or hash conflicts with the current head"
                      : "A different policy hash already occupies this version",
                  ...failure,
                },
              }
            : {}),
          429: {
            description: "Limit reached",
            content: { "application/json": { schema: bridgeRateLimitedSchema } },
          },
          503: { description: "Bridge not configured", ...failure },
        },
      }),
    );
  }
  function registerApproval<T>(
    endpoint: string,
    schema: z.ZodType<T>,
    limit: RateWindow,
    approve: (
      db: BridgeDeps["db"],
      input: T,
      memberKeys: TrustedMemberKeys,
    ) => Promise<"denied" | "conflict" | Record<string, string | number>>,
  ) {
    app.post(endpoint, async (c) => {
      const auth = await bridgeCaller(deps, c, "roster:write");
      if ("response" in auth) return auth.response;
      const input = schema.safeParse(await c.req.json().catch(() => null));
      if (!input.success) return c.json({ error: "invalid_request" }, 400);
      const budget = await take(deps.db, limit);
      if (!budget.ok) return rateLimited(c, budget.retryAfterSeconds);
      const subject = await approve(deps.db, input.data, deps.memberKeys.trusted);
      if (subject === "denied") return c.json({ error: "unverified_mesh_approval" }, 403);
      if (subject === "conflict") return c.json({ error: "mesh_approval_conflict" }, 409);
      return c.json(attest(subject, await auth.keys.signingKey("STREAM"), Date.now()), 200);
    });
  }
  registerApproval(approvalPath, meshApprovalRequest, bridgeLimits.meshApproval, meshApproval);
  registerApproval(
    groupApprovalPath,
    meshGroupApprovalRequest,
    bridgeLimits.meshGroupApproval,
    meshGroupApproval,
  );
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
    if (
      !(await deps.db.$transaction(
        (tx) => activeMeshSigner(tx, input.data, deps.memberKeys.trusted),
        {
          isolationLevel: "RepeatableRead",
        },
      ))
    )
      return c.json({ error: "unverified_mesh_signer" }, 403);
    return c.json(
      signMeshSigner(input.data, await auth.keys.signingKey("STREAM"), Date.now()),
      200,
    );
  });
}
