import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import {
  candidateProblem as upstreamCandidateProblem,
  parseCidr,
  parseCidrList,
  type CandidateProblem,
} from "../app-routes/gateway-config.ts";
import type { MachineRouteEvent } from "../app-routes/machine-target.ts";
import type { RouteChanges } from "../app-routes/route-changes.ts";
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
 * P5: what Connect learns about machines that routes point at. Each request carries one event.
 * Addresses are validated like any route upstream (`targetProblem` with the approved networks
 * and blocked ranges): a bad one is refused with 422 and its problem code, and nothing
 * changes. Valid events go through RouteChangeService (`source=MACHINE`: audit, compile, the
 * normal delete), batched per machine over 250 ms on top of Connect's own coalescing.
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
      .object({
        type: z.literal("machine.services_changed"),
        machineId: z.uuid(),
        /** The version of the signature-verified policy the set comes from. */
        policyVersion: z.number().int().positive(),
        /**
         * The machine's owner (Portal user UUID). Only they and administrators may attach routes
         * to it; optional until Connect sends it, and without it only administrators may.
         */
        ownerUserId: z.uuid().optional(),
        /** The machine's full current service set (D12: which may carry public routes). */
        services: z
          .array(z.object({ name: serviceName, publicRoute: z.boolean() }).strict())
          .max(64)
          .refine((items) => new Set(items.map((item) => item.name)).size === items.length, {
            message: "duplicate service name",
          }),
      })
      .strict(),
    z
      .object({ type: z.literal("service.removed"), machineId: z.uuid(), service: serviceName })
      .strict(),
  ])
  .openapi("ConnectMachineEvent");
export type MachineEvent = z.infer<typeof machineEventSchema>;

/** Applies a validated event to the routes attached to the machine. */
export interface MachineRouteChanges {
  apply(event: MachineEvent): Promise<{ routes: number } | { ignored: "stale" }>;
}

type RouteEventSource = Exclude<MachineEvent, { type: "machine.services_changed" }>;

/** The route-side meaning of a bridge event. */
export function routeEvent(event: RouteEventSource): MachineRouteEvent {
  switch (event.type) {
    case "machine.addresses_changed":
      return { type: "addresses_changed", services: event.services };
    case "machine.removed":
      return { type: "machine_removed" };
    case "service.removed":
      return { type: "service_removed", service: event.service };
  }
}

/** How long events for one machine are gathered into one change. */
export const MACHINE_EVENT_WINDOW_MS = 250;

/**
 * Adds an event to the machine's pending batch: consecutive address changes merge (the newest
 * candidate per service wins), anything else keeps its order. Pure (unit-tested).
 */
export function mergeInto(batch: MachineRouteEvent[], event: MachineRouteEvent): void {
  const last = batch.at(-1);
  if (event.type === "addresses_changed" && last?.type === "addresses_changed") {
    const services = new Map(last.services.map((item) => [item.service, item]));
    for (const item of event.services) services.set(item.service, item);
    batch[batch.length - 1] = { type: "addresses_changed", services: [...services.values()] };
    return;
  }
  // A machine removal makes everything before it moot.
  if (event.type === "machine_removed") batch.length = 0;
  batch.push(event);
}

/**
 * RouteChangeService behind P5. Events for the same machine that arrive within the window are
 * applied together in one transaction (one compile); every request in the batch gets its
 * outcome. A `machine.services_changed` cuts the window short: the batch before it is applied
 * first, and the machine's changes run one at a time. Per API process; Connect already sends
 * at most one event a minute per machine.
 */
export function machineRouteChanges(
  changes: Pick<RouteChanges, "applyMachineEvents" | "applyMachineServices">,
  windowMs = MACHINE_EVENT_WINDOW_MS,
): MachineRouteChanges {
  type Waiter = { resolve: (value: { routes: number }) => void; reject: (error: unknown) => void };
  type Batch = {
    events: MachineRouteEvent[];
    waiters: Waiter[];
    timer: ReturnType<typeof setTimeout>;
  };
  const pending = new Map<string, Batch>();
  // Per machine, changes are applied one after another in arrival order (per API process).
  const tails = new Map<string, Promise<unknown>>();
  function serial<T>(machineId: string, task: () => Promise<T>): Promise<T> {
    const run = (tails.get(machineId) ?? Promise.resolve()).then(task);
    const tail = run.catch(() => undefined);
    tails.set(machineId, tail);
    void tail.then(() => {
      if (tails.get(machineId) === tail) tails.delete(machineId);
    });
    return run;
  }
  /** Queues the machine's pending batch now (its window cut short). */
  function flush(machineId: string): void {
    const batch = pending.get(machineId);
    if (!batch) return;
    pending.delete(machineId);
    clearTimeout(batch.timer);
    void serial(machineId, async () => {
      try {
        const applied = await changes.applyMachineEvents(machineId, batch.events);
        for (const waiter of batch.waiters) waiter.resolve({ routes: applied.routes });
      } catch (error) {
        for (const waiter of batch.waiters) waiter.reject(error);
      }
    });
  }
  return {
    async apply(event) {
      // A service set is a whole state of its own (versioned), applied at once, not batched.
      // Events for the machine that arrived before it are applied first.
      if (event.type === "machine.services_changed") {
        flush(event.machineId);
        const applied = await serial(event.machineId, () =>
          changes.applyMachineServices(
            event.machineId,
            event.policyVersion,
            event.services,
            event.ownerUserId ?? null,
          ),
        );
        return "ignored" in applied ? applied : { routes: applied.routes };
      }
      return new Promise((resolve, reject) => {
        let batch = pending.get(event.machineId);
        if (!batch) {
          batch = {
            events: [],
            waiters: [],
            timer: setTimeout(() => flush(event.machineId), windowMs),
          };
          pending.set(event.machineId, batch);
        }
        mergeInto(batch.events, routeEvent(event));
        batch.waiters.push({ resolve, reject });
      });
    },
  };
}

export type { CandidateProblem };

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
    const problem = upstreamCandidateProblem(
      item.directCandidate!,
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
        "P5. One machine event (scope `routes:write`), 60 per minute in total; `machine.services_changed` has its own 1,000 per minute. Direct candidates are validated like route upstreams; a failure answers 422 with the problem code and changes nothing. A valid event is applied through RouteChangeService (source MACHINE): `machine.addresses_changed` sets the direct candidate of each service's routes, `machine.removed` and `service.removed` delete the attached routes, `machine.services_changed` replaces the machine's service set (D12 `publicRoute`, optional `ownerUserId`; an older `policyVersion`, or a machine already removed, answers `{ignored:\"stale\"}` and is not written). `routes` counts the routes changed or deleted.",
      request: { body: { content: { "application/json": { schema: machineEventSchema } } } },
      responses: {
        200: {
          description: "Applied",
          content: {
            "application/json": {
              schema: z.union([
                z.object({ routes: z.number().int() }),
                z.object({ ignored: z.literal("stale") }),
              ]),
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
        422: {
          description: "A direct candidate failed validation; nothing changed",
          content: { "application/json": { schema: problemSchema } },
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
  app.post(MACHINE_EVENTS_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "routes:write");
    if ("response" in auth) return auth.response;
    const parsed = machineEventSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    // A Connect resync sends a service set for every machine: those have their own budget.
    const allowed = await take(
      deps.db,
      parsed.data.type === "machine.services_changed"
        ? bridgeLimits.machineServiceSets
        : bridgeLimits.machineEvents,
    );
    if (!allowed.ok) return rateLimited(c, allowed.retryAfterSeconds);
    const problem = await candidateProblem(deps.db, deps.config, parsed.data);
    if (problem)
      return c.json(
        { error: "invalid_direct_candidate", code: problem.code, service: problem.service },
        422,
      );
    return c.json(await changes.apply(parsed.data), 200);
  });
}
