import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Db } from "../../lib/db.ts";
import { CONNECT_CHANGE_KINDS, publish, type RealtimeEvent } from "../../lib/realtime/events.ts";
import { adminRosterState } from "../../lib/admin-roster.ts";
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
 * P8: Connect says which machines changed and who may see them; Portal tells those people's open
 * pages through the realtime channel (docs/REALTIME.md, kind `connect`). Connect owns machine
 * authorization, so its audience is used as given (Portal adds its administrators, who read every
 * machine). The event carries only the machine ID and the kinds: pages refetch through the
 * Connect API, which checks access again, so a stale or wrong audience can never show machine data.
 */

export const MACHINE_CHANGES_PATH = "/api/v1/connect-bridge/machine-changes";
export const MAX_CHANGES = 200;
const MAX_USERS = 1000;
const MAX_ROLES = 100;

const changeSchema = z
  .object({
    machineId: z.uuid(),
    kinds: z.array(z.enum(CONNECT_CHANGE_KINDS)).min(1).max(CONNECT_CHANGE_KINDS.length),
    userIds: z.array(z.uuid()).max(MAX_USERS),
    roleIds: z.array(z.uuid()).max(MAX_ROLES),
  })
  .strict()
  .openapi("ConnectMachineChange");
export const machineChangesSchema = z
  .object({ changes: z.array(changeSchema).min(1).max(MAX_CHANGES) })
  .strict()
  .openapi("ConnectMachineChanges");
export type MachineChange = z.infer<typeof changeSchema>;

/**
 * The administrators' audience (lib/admin-roster.ts): the roster's people once a verified roster
 * exists, the `admin` role while there is no genesis, nobody while a stored chain fails to verify.
 */
function administratorAudience(): { roles: string[]; userIds: string[] } {
  const state = adminRosterState();
  switch (state.status) {
    case "verified":
      return { roles: [], userIds: [...state.roster.userIds] };
    case "legacy":
      return { roles: ["admin"], userIds: [] };
    case "failed":
      return { roles: [], userIds: [] };
    case "unloaded":
      throw new Error("admin roster not loaded");
  }
}

/**
 * The realtime events for a batch: one per change, to its people, its roles (Connect sends Portal
 * role IDs; unknown ones are dropped) and the administrators. Same machine and kinds twice in a
 * batch (Connect's second, related audience) stay two events with their own audiences.
 */
export async function machineChangeEvents(
  db: Pick<Db, "role">,
  changes: readonly MachineChange[],
): Promise<RealtimeEvent[]> {
  const roleIds = [...new Set(changes.flatMap((change) => change.roleIds))];
  const roles = roleIds.length
    ? await db.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, key: true } })
    : [];
  const admins = administratorAudience();
  const keyOf = new Map(roles.map((role) => [role.id, role.key]));
  return changes.map((change) => ({
    kind: "connect",
    audience: {
      userIds: [...change.userIds, ...admins.userIds],
      roles: [
        ...admins.roles,
        ...change.roleIds.flatMap((id) => {
          const key = keyOf.get(id);
          return key ? [key] : [];
        }),
      ],
    },
    data: { machineId: change.machineId, kinds: change.kinds },
  }));
}

export function registerMachineChangesRoute(app: OpenAPIHono, deps: BridgeDeps): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: MACHINE_CHANGES_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description: `P8. Which Connect machines changed and who may see each (scope \`notify:write\`): at most ${MAX_CHANGES} changes per request, ${MAX_USERS} user IDs and ${MAX_ROLES} role IDs per change, 120 requests per minute. Each change becomes one realtime event \`connect\` \`{machineId, kinds}\` for those people, those roles and the administrators. Nothing else is stored; the events expire with the realtime table.`,
      request: { body: { content: { "application/json": { schema: machineChangesSchema } } } },
      responses: {
        200: {
          description: "Published",
          content: {
            "application/json": { schema: z.object({ published: z.number().int() }) },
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
  app.post(MACHINE_CHANGES_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "notify:write");
    if ("response" in auth) return auth.response;
    const parsed = machineChangesSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const allowed = await take(deps.db, bridgeLimits.machineChanges);
    if (!allowed.ok) return rateLimited(c, allowed.retryAfterSeconds);
    const events = await machineChangeEvents(deps.db, parsed.data.changes);
    // One insert, one NOTIFY: every API replica reads the batch once.
    await publish(deps.db, ...events);
    return c.json({ published: events.length }, 200);
  });
}
