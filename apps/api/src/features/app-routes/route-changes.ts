import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { currentGeneration } from "../gateway/access-state.ts";
import {
  compileInTx,
  ConfigInvalidError,
  latestVersion,
  type Compiled,
} from "./config-compiler.ts";
import { leaseColumns } from "./leases.ts";
import {
  publicServices,
  serviceKey,
  storedServicePolicy,
  type MachineRouteEvent,
  type MachineServicePolicy,
} from "./machine-target.ts";
import { deleteApplicationRecord } from "./sso-link.ts";
import {
  changedFields,
  mergePatch,
  parseSnapshot,
  revertTo,
  SNAPSHOT_FIELDS,
  snapshotInput,
  snapshotOf,
  snapshotOfInput,
  type RouteSnapshot,
  type SnapshotField,
} from "./route-snapshot.ts";
import {
  applicationData,
  checkRouteInput,
  policyColumns,
  routeInclude,
  ruleRows,
  storedMachine,
  targetColumns,
  policyFromLegacy,
  type InputProblem,
  type LegacyAccess,
  type RouteInput,
  type RouteRecord,
} from "./store.ts";
import { routeHost, routeSuffixes, type RouteSuffixes } from "./suffixes.ts";

/**
 * RouteChangeService: every change to a route (create, patch, revert, delete, lease expiry) is
 * one transaction that validates it, writes the route and its revision, compiles the gateway
 * configuration and audits it. The answer carries a receipt: what the gateways must hold for
 * the change to be in effect.
 */

/** Revisions kept per route (older ones go with the next change; retention removes old ones). */
export const KEPT_REVISIONS = 50;

export type Source = "WEB" | "CLI" | "LEASE" | "REVERT" | "SYSTEM" | "MACHINE" | "API";
export type Actor = { id: string | null; source: Source };
export type Receipt = { revision: number; configVersion: number | null; generation: number };

export type ChangeFailure =
  | { kind: "not_found" }
  | { kind: "invalid"; problem: InputProblem }
  | { kind: "hostname_exists" }
  | {
      kind: "conflict";
      conflictingFields: string[];
      by: { name: string } | null;
      at: string | null;
    }
  | { kind: "revision_not_found" }
  | { kind: "config_invalid"; problem: string; routeId: string | null };
export type ChangeResult =
  | { ok: true; route: RouteRecord; receipt: Receipt }
  | (ChangeFailure & { ok: false });
/**
 * Fields to change; undefined leaves a field as it is (null is a value). `legacyAccess` is an
 * older client's single value, applied over the current policy.
 */
export type RoutePatch = { [K in keyof RouteInput]?: RouteInput[K] | undefined } & {
  legacyAccess?: LegacyAccess | undefined;
};

type Tx = Prisma.TransactionClient;
type Write = { route: RouteRecord; revision: number; compiled: Compiled | null };

const roleLinks = (keys: string[]) => ({
  create: keys.map((key) => ({ role: { connect: { key } } })),
});
const replaceRoleLinks = (keys: string[]) => ({ deleteMany: {}, ...roleLinks(keys) });

/** Thrown inside a transaction to roll it back with an answer. */
class Refused extends Error {
  readonly failure: ChangeFailure;
  constructor(failure: ChangeFailure) {
    super(failure.kind);
    this.failure = failure;
  }
}

export function createRouteChanges(
  db: Db,
  config: Config,
  machines: MachineServicePolicy = storedServicePolicy(db),
) {
  const suffixes = routeSuffixes(config);
  const portalHost = new URL(config.PUBLIC_ORIGIN).hostname;
  const checkOptions = (s: RouteSuffixes) => ({
    suffixes: s,
    portalHost,
    blocked: config.GATEWAY_BLOCKED_CIDRS,
    allowAnyUpstream: config.GATEWAY_ALLOW_ANY_UPSTREAM,
  });

  async function receipt(revision: number, compiled: Compiled | null): Promise<Receipt> {
    return {
      revision,
      configVersion: compiled ? compiled.version : await latestVersion(db),
      // Read after the commit, so it is at least the generation the change produced.
      generation: await currentGeneration(db),
    };
  }

  /** Runs a change; refusals and unique-name races become answers. */
  async function run(change: (tx: Tx) => Promise<Write>): Promise<ChangeResult> {
    try {
      const written = await db.$transaction(change, { timeout: 15_000 });
      return {
        ok: true,
        route: written.route,
        receipt: await receipt(written.revision, written.compiled),
      };
    } catch (error) {
      if (error instanceof Refused) return { ok: false, ...error.failure };
      if (error instanceof ConfigInvalidError)
        return {
          ok: false,
          kind: "config_invalid",
          problem: error.problem,
          routeId: error.routeId,
        };
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        return { ok: false, kind: "hostname_exists" };
      throw error;
    }
  }

  /**
   * The direct candidate a route gets when it is attached to `machine`: kept when the machine
   * service stays the same, otherwise the one another route of that service already has
   * (Connect reports addresses per service), or none until Connect reports one.
   */
  async function candidateFor(
    tx: Tx,
    machine: { machineId: string; service: string } | null,
    current: Pick<
      RouteRecord,
      "id" | "machineId" | "machineService" | "machineDirectCandidate"
    > | null,
    actor: Actor,
  ): Promise<string | null> {
    if (!machine) return null;
    if (current?.machineId === machine.machineId && current.machineService === machine.service)
      return current.machineDirectCandidate;
    // D12: only a service whose signed policy allows public routes may be attached, and only
    // by the machine's owner or an administrator.
    const problem = await machines.attachProblem({
      machineId: machine.machineId,
      service: machine.service,
      actorId: actor.id,
    });
    if (problem) throw new Refused({ kind: "invalid", problem });
    const sibling = await tx.appRoute.findFirst({
      where: {
        machineId: machine.machineId,
        machineService: machine.service,
        machineDirectCandidate: { not: null },
        ...(current ? { id: { not: current.id } } : {}),
      },
      select: { machineDirectCandidate: true },
    });
    return sibling?.machineDirectCandidate ?? null;
  }

  const compile = (tx: Tx, actor: Actor, touched: string[]) =>
    compileInTx(tx, config, { actorId: actor.id, touched });

  async function audit(
    tx: Tx,
    actor: Actor,
    action: string,
    routeId: string,
    detail: Prisma.InputJsonValue,
  ) {
    await tx.auditEvent.create({
      data: {
        actorId: actor.id,
        action,
        targetType: "app_route",
        targetId: routeId,
        outcome: "success",
        detail,
      },
    });
  }

  async function recordRevision(
    tx: Tx,
    routeId: string,
    revision: number,
    snapshot: RouteSnapshot,
    changed: readonly string[],
    actor: Actor,
  ) {
    await tx.appRouteRevision.create({
      data: {
        routeId,
        revision,
        data: snapshot as unknown as Prisma.InputJsonValue,
        changed: [...changed],
        source: actor.source,
        actorId: actor.id,
      },
    });
    await tx.appRouteRevision.deleteMany({
      where: { routeId, revision: { lte: revision - KEPT_REVISIONS } },
    });
  }

  /** Locks the route row and loads it; the next change to it waits for this one. */
  async function lockRoute(tx: Tx, id: string): Promise<RouteRecord> {
    await tx.$queryRaw`SELECT "id" FROM "AppRoute" WHERE "id" = ${id}::uuid FOR UPDATE`;
    const route = await tx.appRoute.findUnique({ where: { id }, include: routeInclude });
    if (!route) throw new Refused({ kind: "not_found" });
    return route;
  }

  /** Fields later revisions changed, or every field when some of them are no longer kept. */
  async function changedSince(tx: Tx, route: RouteRecord, after: number) {
    const later = await tx.appRouteRevision.findMany({
      where: { routeId: route.id, revision: { gt: after } },
      orderBy: { revision: "desc" },
      select: { revision: true, changed: true, actorId: true, createdAt: true },
    });
    const complete = later.length === route.revision - after;
    return {
      fields: new Set<string>(complete ? later.flatMap((row) => row.changed) : SNAPSHOT_FIELDS),
      later,
    };
  }

  /** Writes a snapshot over the route and its app, as revision route.revision + 1. */
  async function writeSnapshot(
    tx: Tx,
    route: RouteRecord,
    next: RouteSnapshot,
    changed: readonly SnapshotField[],
    actor: Actor,
  ): Promise<{ record: RouteRecord; revision: number }> {
    if (!suffixes) throw new Refused({ kind: "invalid", problem: "invalid_hostname" });
    const input = snapshotInput(next);
    const checked = await checkRouteInput(tx, input, checkOptions(suffixes));
    if ("problem" in checked) throw new Refused({ kind: "invalid", problem: checked.problem });
    const revision = route.revision + 1;
    const machineDirectCandidate = await candidateFor(tx, input.machine ?? null, route, actor);
    await tx.appRoute.update({
      where: { id: route.id },
      data: {
        hostnameLabel: input.hostnameLabel,
        ingress: input.ingress,
        ...targetColumns(input),
        machineDirectCandidate,
        enabled: input.enabled,
        ...policyColumns(input.access),
        sourceAllowlist: checked.sourceAllowlist,
        tokenHeader: input.tokenHeader ?? null,
        revision,
        ...(changed.includes("rules") ? { rules: ruleRows(input) } : {}),
      },
    });
    await tx.application.update({
      where: { id: route.applicationId },
      data: {
        ...applicationData(input, suffixes),
        slug: `route-${input.hostnameLabel}`,
        ...(changed.includes("accessRoles") ? { roles: replaceRoleLinks(input.accessRoles) } : {}),
        ...(changed.includes("directoryRoles")
          ? { directoryRoles: replaceRoleLinks(input.directoryRoles) }
          : {}),
      },
    });
    const record = await tx.appRoute.findUniqueOrThrow({
      where: { id: route.id },
      include: routeInclude,
    });
    // The stored form (normalized allowlist) is what the revision keeps.
    await recordRevision(tx, route.id, revision, snapshotOf(record), changed, actor);
    return { record, revision };
  }

  async function conflictBy(
    tx: Tx,
    later: { changed: string[]; actorId: string | null; createdAt: Date }[],
    fields: string[],
  ) {
    const newest = later.find((row) => row.changed.some((field) => fields.includes(field)));
    const user = newest?.actorId
      ? await tx.user.findUnique({ where: { id: newest.actorId }, select: { displayName: true } })
      : null;
    return {
      by: user ? { name: user.displayName } : null,
      at: newest?.createdAt.toISOString() ?? null,
    };
  }

  return {
    /** A new route, its Portal app and revision 1. */
    create(
      actor: Actor,
      ownerId: string,
      input: RouteInput & {
        lease?: "temporary" | "service" | undefined;
        leaseDevice?: string | undefined;
      },
    ): Promise<ChangeResult> {
      return run(async (tx) => {
        if (!suffixes) throw new Refused({ kind: "invalid", problem: "invalid_hostname" });
        const checked = await checkRouteInput(tx, input, checkOptions(suffixes));
        if ("problem" in checked) throw new Refused({ kind: "invalid", problem: checked.problem });
        const application = await tx.application.create({
          data: {
            ...applicationData(input, suffixes),
            slug: `route-${input.hostnameLabel}`,
            ownerId,
            roles: roleLinks(input.accessRoles),
            directoryRoles: roleLinks(input.directoryRoles),
          },
        });
        const machineDirectCandidate = await candidateFor(tx, input.machine ?? null, null, actor);
        const route = await tx.appRoute.create({
          data: {
            hostnameLabel: input.hostnameLabel,
            ingress: input.ingress,
            ...targetColumns(input),
            machineDirectCandidate,
            enabled: input.enabled,
            ...policyColumns(input.access),
            sourceAllowlist: checked.sourceAllowlist,
            tokenHeader: input.tokenHeader ?? null,
            rules: { create: ruleRows(input).create },
            applicationId: application.id,
            ...leaseColumns(input.lease, input.leaseDevice),
          },
          include: routeInclude,
        });
        await recordRevision(tx, route.id, 1, snapshotOf(route), [], actor);
        const compiled = await compile(tx, actor, [route.id]);
        await audit(tx, actor, "app_route.create", route.id, {
          hostname: routeHost(suffixes, input.hostnameLabel, input.ingress),
          revision: 1,
          source: actor.source,
          configVersion: compiled.version,
          ...(route.leaseKind ? { lease: route.leaseKind, device: route.leaseDevice } : {}),
          ...(storedMachine(route) ? { machine: storedMachine(route) } : {}),
        });
        return { route, revision: 1, compiled };
      });
    },

    /**
     * Applies the fields in `patch`. A stale `expectedRevision` still saves when nobody else
     * changed the same fields since (field merge); otherwise 409 names who did.
     */
    patch(
      actor: Actor,
      id: string,
      expectedRevision: number,
      patch: RoutePatch,
    ): Promise<ChangeResult> {
      // Choosing one target clears the other (a route has exactly one).
      if (patch.machine && patch.upstream === undefined) patch = { ...patch, upstream: null };
      if (patch.upstream && patch.machine === undefined) patch = { ...patch, machine: null };
      return run(async (tx) => {
        const route = await lockRoute(tx, id);
        const current = snapshotOf(route);
        const { legacyAccess, ...fields } = patch;
        if (legacyAccess && !fields.access)
          patch = { ...fields, access: policyFromLegacy(legacyAccess, current.access) };
        else patch = fields;
        const sent = SNAPSHOT_FIELDS.filter((field) => patch[field] !== undefined);
        const patched = snapshotOfInput({ ...snapshotInput(current), ...definedFields(patch) });
        let next = patched;
        let changed = changedFields(current, patched);
        if (expectedRevision > route.revision)
          throw new Refused({
            kind: "conflict",
            conflictingFields: sent,
            by: null,
            at: null,
          });
        if (expectedRevision < route.revision) {
          const since = await changedSince(tx, route, expectedRevision);
          const baseRow = await tx.appRouteRevision.findUnique({
            where: { routeId_revision: { routeId: id, revision: expectedRevision } },
          });
          const merged = mergePatch(
            baseRow ? parseSnapshot(baseRow.data) : null,
            current,
            patched,
            sent,
            since.fields,
          );
          if (!merged.ok)
            throw new Refused({
              kind: "conflict",
              conflictingFields: merged.conflictingFields,
              ...(await conflictBy(tx, since.later, merged.conflictingFields)),
            });
          next = merged.next;
          changed = merged.changed;
        }
        if (!changed.length) return { route, revision: route.revision, compiled: null };
        const written = await writeSnapshot(tx, route, next, changed, actor);
        const compiled = await compile(tx, actor, [id]);
        await audit(tx, actor, "app_route.update", id, {
          revision: written.revision,
          changed,
          source: actor.source,
          configVersion: compiled.version,
        });
        return { route: written.record, revision: written.revision, compiled };
      });
    },

    /**
     * Undo and rollback: puts back the fields changed after `toRevision` as they were then. A
     * new revision (source REVERT), validated like any change.
     */
    revert(
      actor: Actor,
      id: string,
      toRevision: number,
      expectedRevision: number,
    ): Promise<ChangeResult> {
      return run(async (tx) => {
        const route = await lockRoute(tx, id);
        if (route.revision !== expectedRevision)
          throw new Refused({
            kind: "conflict",
            conflictingFields: [],
            ...(await conflictBy(tx, (await changedSince(tx, route, expectedRevision)).later, [
              ...SNAPSHOT_FIELDS,
            ])),
          });
        if (toRevision >= route.revision)
          return { route, revision: route.revision, compiled: null };
        const targetRow = await tx.appRouteRevision.findUnique({
          where: { routeId_revision: { routeId: id, revision: toRevision } },
        });
        const target = targetRow ? parseSnapshot(targetRow.data) : null;
        if (!target) throw new Refused({ kind: "revision_not_found" });
        const since = await changedSince(tx, route, toRevision);
        const { next, changed } = revertTo(target, snapshotOf(route), since.fields);
        if (!changed.length) return { route, revision: route.revision, compiled: null };
        const written = await writeSnapshot(tx, route, next, changed, {
          ...actor,
          source: "REVERT",
        });
        const compiled = await compile(tx, actor, [id]);
        await audit(tx, actor, "app_route.revert", id, {
          revision: written.revision,
          toRevision,
          changed,
          configVersion: compiled.version,
        });
        return { route: written.record, revision: written.revision, compiled };
      });
    },

    /**
     * Connect's machine events (P5, source MACHINE), applied in one transaction in order:
     * a machine or service removal deletes its routes through the normal delete (audit,
     * compile; deleting is never refused), an address change sets the direct candidate of
     * each service's routes (already validated by the caller). Returns how many routes changed.
     */
    async applyMachineEvents(
      machineId: string,
      events: readonly MachineRouteEvent[],
    ): Promise<{ routes: number; configVersion: number | null; generation: number }> {
      const actor: Actor = { id: null, source: "MACHINE" };
      const removal = await commitRemoval(db, config, null, async (tx) => {
        // The same per-machine lock as applyMachineServices, so a removal and a set never interleave.
        await lockMachine(tx, machineId);
        await tx.$queryRaw`SELECT "id" FROM "AppRoute" WHERE "machineId" = ${machineId}::uuid FOR UPDATE`;
        const touched = new Set<string>();
        for (const event of events) {
          if (event.type === "addresses_changed") {
            for (const item of event.services) {
              const routes = await tx.appRoute.findMany({
                where: { machineId, machineService: item.service },
                select: { id: true, machineDirectCandidate: true },
              });
              for (const route of routes) {
                if (route.machineDirectCandidate === item.directCandidate) continue;
                await tx.appRoute.update({
                  where: { id: route.id },
                  data: { machineDirectCandidate: item.directCandidate },
                });
                await audit(tx, actor, "app_route.machine_address", route.id, {
                  machineId,
                  service: item.service,
                  directCandidate: item.directCandidate,
                  previous: route.machineDirectCandidate,
                  source: "MACHINE",
                });
                touched.add(route.id);
              }
            }
            continue;
          }
          // The stored set goes too: a removed machine or service can never be attached. A
          // removed machine keeps a tombstone (its last policyVersion and removedAt), so a
          // `services_changed` that arrives late cannot bring it back.
          if (event.type === "machine_removed") {
            await tx.connectMachineService.deleteMany({ where: { machineId } });
            const removedAt = new Date();
            await tx.connectMachinePolicy.upsert({
              where: { machineId },
              create: { machineId, policyVersion: 0, removedAt },
              update: { removedAt },
            });
          } else
            await tx.connectMachineService.deleteMany({
              where: { machineId, service: event.service },
            });
          const routes = await tx.appRoute.findMany({
            where: {
              machineId,
              ...(event.type === "service_removed" ? { machineService: event.service } : {}),
            },
            include: { application: { include: { ownerRole: { select: { key: true } } } } },
          });
          for (const route of routes) {
            await tx.appRoute.delete({ where: { id: route.id } });
            await deleteApplicationRecord(tx, route.application);
            // The owner is kept so a later heartbeat from the owner learns why it is gone.
            await audit(tx, actor, "app_route.delete", route.id, {
              hostname: route.hostnameLabel,
              ownerId: route.application.ownerId,
              ownerRoleKey: route.application.ownerRole?.key ?? null,
              revision: route.revision,
              source: "MACHINE",
              reason: event.type,
              machineId,
              service: route.machineService,
              ...(route.ssoApplicationId ? { ssoApplicationId: route.ssoApplicationId } : {}),
              ...(route.leaseKind ? { lease: route.leaseKind } : {}),
            });
            touched.add(route.id);
          }
        }
        return touched.size;
      });
      return {
        routes: removal.result,
        configVersion: removal.configVersion,
        generation: removal.generation,
      };
    },

    /**
     * P5 `machine.services_changed`: replaces the machine's stored service set (D12) with the
     * one from its newest verified policy, in one transaction that also compiles the gateway
     * configuration. A set older than the stored one, or for a removed machine, is ignored; the
     * set records `ownerUserId` (null when Connect did not send it). Routes whose service stops
     * allowing public routes are kept but left out of the signed configuration; they return
     * when a later set allows it again. Returns how many attached routes changed that way.
     */
    async applyMachineServices(
      machineId: string,
      policyVersion: number,
      services: readonly { name: string; publicRoute: boolean }[],
      ownerUserId: string | null = null,
    ): Promise<
      { ignored: "stale" } | { routes: number; configVersion: number | null; generation: number }
    > {
      const actor: Actor = { id: null, source: "MACHINE" };
      const applied = await commitRemoval(db, config, null, async (tx) => {
        // One writer per machine, also before its first row exists.
        await lockMachine(tx, machineId);
        const stored = await tx.connectMachinePolicy.findUnique({ where: { machineId } });
        // Older than the stored set, or for a removed machine (Connect never reuses its ID).
        if (stored && (stored.policyVersion > policyVersion || stored.removedAt)) return null;
        const before = await publicServices(tx, [machineId]);
        await tx.connectMachinePolicy.upsert({
          where: { machineId },
          create: { machineId, policyVersion, ownerUserId },
          update: { policyVersion, ownerUserId },
        });
        await tx.connectMachineService.deleteMany({ where: { machineId } });
        if (services.length)
          await tx.connectMachineService.createMany({
            data: services.map((item) => ({
              machineId,
              service: item.name,
              publicRoute: item.publicRoute,
            })),
          });
        const after = await publicServices(tx, [machineId]);
        const attached = await tx.appRoute.findMany({
          where: { machineId },
          select: { id: true, machineService: true },
        });
        let changed = 0;
        for (const route of attached) {
          const key = serviceKey(machineId, route.machineService ?? "");
          if (before.has(key) === after.has(key)) continue;
          changed += 1;
          await audit(tx, actor, "app_route.machine_service", route.id, {
            machineId,
            service: route.machineService,
            publicRoute: after.has(key),
            policyVersion,
            source: "MACHINE",
          });
        }
        return changed;
      });
      if (applied.result === null) return { ignored: "stale" };
      return {
        routes: applied.result,
        configVersion: applied.configVersion,
        generation: applied.generation,
      };
    },
  };
}

export type RouteChanges = ReturnType<typeof createRouteChanges>;

/** Serializes P5 writes for one machine, also before its first row exists. */
const lockMachine = (tx: Tx, machineId: string) =>
  tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`connect_machine:${machineId}`}))::text`;

/** The patch's fields that are set (undefined means "leave as is"; null is a value). */
function definedFields(patch: RoutePatch): Partial<RouteInput> {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<RouteInput>;
}

/**
 * A deletion (or several, e.g. expired leases): `remove` deletes inside the transaction and
 * returns what it removed, then the configuration is compiled in the same transaction.
 * Deleting is never refused: when the remaining configuration cannot be compiled, the deletion
 * commits alone and the next lease pass compiles (`removalPending`).
 */
export async function commitRemoval<T>(
  db: Db,
  config: Config,
  actorId: string | null,
  remove: (tx: Tx) => Promise<T>,
): Promise<{
  result: T;
  configVersion: number | null;
  removalPending: boolean;
  generation: number;
}> {
  const finish = async (result: T, configVersion: number | null, removalPending: boolean) => ({
    result,
    configVersion,
    removalPending,
    generation: await currentGeneration(db),
  });
  try {
    const { result, compiled } = await db.$transaction(
      async (tx) => {
        const result = await remove(tx);
        return { result, compiled: await compileInTx(tx, config, { actorId, touched: [] }) };
      },
      { timeout: 15_000 },
    );
    return finish(result, compiled.version, false);
  } catch (error) {
    if (!(error instanceof ConfigInvalidError)) throw error;
    const result = await db.$transaction(remove, { timeout: 15_000 });
    return finish(result, await latestVersion(db), true);
  }
}

/**
 * Compiles without a change: applies deployment settings (suffix, upstream policy) and finishes
 * removals whose compile failed. Null when nothing could be compiled.
 */
export async function reconcileConfig(db: Db, config: Config): Promise<Compiled | null> {
  try {
    return await db.$transaction((tx) => compileInTx(tx, config, { actorId: null, touched: [] }), {
      timeout: 15_000,
    });
  } catch (error) {
    if (error instanceof ConfigInvalidError) return null;
    throw error;
  }
}
