import { isIP } from "node:net";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { parseCidr, parseCidrList, targetProblem } from "../app-routes/gateway-config.ts";
import {
  bridgeCaller,
  bridgeErrorSchema,
  bridgeRateLimitedSchema,
  bridgeSecurity,
  rateLimited,
  type BridgeDeps,
} from "./context.ts";
import { bridgeLimits, take } from "./rate.ts";

/**
 * P5: what Connect learns about machines that routes may point at. Each request carries one
 * event. Addresses are validated like any route upstream (`targetProblem` with the approved
 * networks and blocked ranges): a bad one is refused with 422 and its problem code, and
 * nothing changes. Applying an event to routes goes through RouteChangeService
 * (`source=MACHINE`, revisions and audit), which arrives with gateway v2 G1; until then
 * `pendingRouteChanges` answers 501, which Connect keeps queued and retries.
 */

export const MACHINE_EVENTS_PATH = "/api/v1/connect-bridge/machine-events";

const serviceName = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/);
export const machineEventSchema = z
  .discriminatedUnion("type", [
    z
      .object({
        type: z.literal("machine.addresses_changed"),
        machineId: z.uuid(),
        /** Where each service can be reached directly now; null when it cannot. */
        services: z
          .array(
            z
              .object({ service: serviceName, directCandidate: z.string().max(60).nullable() })
              .strict(),
          )
          .max(64),
      })
      .strict(),
    z.object({ type: z.literal("machine.removed"), machineId: z.uuid() }).strict(),
    z
      .object({ type: z.literal("service.removed"), machineId: z.uuid(), service: serviceName })
      .strict(),
  ])
  .openapi("ConnectMachineEvent");
export type MachineEvent = z.infer<typeof machineEventSchema>;

/** Applies a validated event to the routes attached to the machine. */
export interface MachineRouteChanges {
  apply(
    event: MachineEvent,
  ): Promise<{ status: "applied"; routes: number } | { status: "not_implemented" }>;
}

/**
 * Until G1's RouteChangeService lands. TODO(S2R): replace with an implementation that calls
 * RouteChangeService with `source: "MACHINE"`; wiring it in is the one line in routes.ts.
 */
export const pendingRouteChanges: MachineRouteChanges = {
  async apply() {
    return { status: "not_implemented" };
  },
};

/** `ip:port` or `[ipv6]:port`; null when it is neither. */
export function parseCandidate(value: string): { host: string; port: number } | null {
  const match = /^(?:\[([0-9A-Fa-f:.]+)\]|(\d{1,3}(?:\.\d{1,3}){3})):(\d{1,5})$/.exec(value);
  if (!match) return null;
  const host = match[1] ?? match[2]!;
  const port = Number(match[3]);
  if (port < 1 || port > 65535) return null;
  if ((match[1] && isIP(host) !== 6) || (match[2] && isIP(host) !== 4)) return null;
  return { host, port };
}

export type CandidateProblem =
  | "invalid_candidate"
  | "not_ip"
  | "blocked_target"
  | "network_not_approved";

/** The first problem among the event's direct candidates, with the service it belongs to. */
export async function candidateProblem(
  db: Pick<Db, "upstreamNetwork">,
  config: Pick<Config, "GATEWAY_BLOCKED_CIDRS" | "GATEWAY_ALLOW_ANY_UPSTREAM">,
  event: MachineEvent,
): Promise<{ code: CandidateProblem; service: string } | null> {
  if (event.type !== "machine.addresses_changed") return null;
  const candidates = event.services.filter((item) => item.directCandidate !== null);
  if (!candidates.length) return null;
  const networks = (await db.upstreamNetwork.findMany({ select: { cidr: true } }))
    .map((network) => parseCidr(network.cidr))
    .filter((network) => network !== null);
  const blocked = parseCidrList(config.GATEWAY_BLOCKED_CIDRS);
  for (const item of candidates) {
    const parsed = parseCandidate(item.directCandidate!);
    if (!parsed) return { code: "invalid_candidate", service: item.service };
    const problem = targetProblem(
      parsed.host,
      networks,
      blocked,
      config.GATEWAY_ALLOW_ANY_UPSTREAM,
    );
    if (problem) return { code: problem, service: item.service };
  }
  return null;
}

const problemSchema = z
  .object({
    error: z.string(),
    code: z.string(),
    service: z.string().optional(),
  })
  .openapi("ConnectMachineEventProblem");

export function registerMachineEventRoute(
  app: OpenAPIHono,
  deps: BridgeDeps,
  changes: MachineRouteChanges,
): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: MACHINE_EVENTS_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description:
        "P5. One machine event (scope `routes:write`), 60 per minute in total. Direct candidates are validated like route upstreams; a failure answers 422 with the problem code and changes nothing. Until RouteChangeService (gateway v2 G1) is wired in, a valid event answers 501: keep it queued and retry later.",
      request: { body: { content: { "application/json": { schema: machineEventSchema } } } },
      responses: {
        200: {
          description: "Applied",
          content: { "application/json": { schema: z.object({ routes: z.number().int() }) } },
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
        422: {
          description: "A direct candidate failed validation; nothing changed",
          content: { "application/json": { schema: problemSchema } },
        },
        429: {
          description: "Limit reached",
          content: { "application/json": { schema: bridgeRateLimitedSchema } },
        },
        501: {
          description: "Validated, but route changes are not available yet",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        503: {
          description: "Bridge not configured",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
      },
    }),
  );
  app.post(MACHINE_EVENTS_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "routes:write");
    if ("response" in auth) return auth.response;
    const parsed = machineEventSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const allowed = await take(deps.db, bridgeLimits.machineEvents);
    if (!allowed.ok) return rateLimited(c, allowed.retryAfterSeconds);
    const problem = await candidateProblem(deps.db, deps.config, parsed.data);
    if (problem)
      return c.json(
        { error: "invalid_direct_candidate", code: problem.code, service: problem.service },
        422,
      );
    const applied = await changes.apply(parsed.data);
    if (applied.status === "not_implemented") return c.json({ error: "not_implemented" }, 501);
    return c.json({ routes: applied.routes }, 200);
  });
}
