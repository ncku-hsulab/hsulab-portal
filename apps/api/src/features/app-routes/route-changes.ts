import { labInfrastructureAddress } from "./gateway-config.ts";
import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { currentGeneration } from "../gateway/access-state.ts";
import { infraOwnerAllowed, newAppOwner, ownerCandidatesWhere } from "../admin/app-access.ts";
import { checkChange, ConfigInvalidError, latestVersion } from "./config-compiler.ts";
import { recordChange, settleChange, sweepChanges, type Pass } from "./config-changes.ts";
import { leaseColumns } from "./leases.ts";
import {
  machineConfirmations,
  machineWait,
  storedServicePolicy,
  type MachineRouteEvent,
  type MachineWait,
  type MachineServicePolicy,
} from "./machine-target.ts";
import { deleteApplicationRecord } from "./sso-link.ts";
import { reconcileGuestAdmissions } from "../gateway-guests/store.ts";
import {
  enqueuePrefixDns,
  ensurePrefixIn,
  prefixFormatProblem,
  prefixIsFree,
  type PrefixProblem,
} from "./personal-prefix.ts";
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
import {
  inputAddress,
  routeHost,
  routeIdSlug,
  routeSlug,
  routeSuffixes,
  type RouteSuffixes,
  type Zone,
} from "./suffixes.ts";
import {
  checkHostDns,
  labHost,
  publicDnsLookup,
  reservedHosts,
  type HostDnsCheck,
  type HostLookup,
} from "./custom-hosts.ts";
import { effectiveRoles } from "../../lib/security.ts";

/**
 * RouteChangeService: every change to a route (create, patch, revert, delete, lease expiry) is
 * one transaction that validates it, writes the route and its revision, records a
 * GatewayConfigChange and audits it. After the commit the change waits (briefly) for the
 * coalesced compile that contains it (config-changes.ts). The answer carries a receipt: what the
 * gateways must hold for the change to be in effect.
 */

/** Revisions kept per route (older ones go with the next change; retention removes old ones). */
export const KEPT_REVISIONS = 50;

export type Source = "WEB" | "CLI" | "LEASE" | "REVERT" | "SYSTEM" | "MACHINE" | "API";
/** `admin`: a Portal administrator, the only one who may set or change a lab-domain host. */
export type Actor = {
  id: string | null;
  source: Source;
  admin?: boolean;
  /** The person's username: their new MEMBER routes live under it. */
  username?: string | null;
};
export type Receipt = {
  revision: number;
  /** The configuration version that contains the change (null: not configured or still compiling). */
  configVersion: number | null;
  generation: number;
  /** The change's sequence; null when nothing changed. */
  change: number | null;
};

export type ChangeFailure =
  | { kind: "not_found" }
  | { kind: "invalid"; problem: InputProblem }
  | { kind: "hostname_exists" }
  /** The app's Portal slug is taken (another app or route); the route's hostname is not. */
  | { kind: "slug_exists" }
  /** The custom domain's DNS does not point at the public address (yet). */
  | { kind: "custom_host_dns"; check: Extract<HostDnsCheck, { ok: false }> }
  | {
      kind: "conflict";
      conflictingFields: string[];
      by: { name: string } | null;
      at: string | null;
    }
  | { kind: "revision_not_found" }
  | { kind: "config_invalid"; problem: string; routeId: string | null };
export type ChangeResult =
  | { ok: true; route: RouteRecord; receipt: Receipt; wait: MachineWait | null }
  | (ChangeFailure & { ok: false });
/** A personal prefix change (個人網址): the routes that moved, and the change's receipt. */
export type PrefixMoveResult =
  | {
      ok: true;
      from: string;
      to: string;
      moved: { id: string; hostname: string; newHostname: string }[];
      receipt: { change: number | null; configVersion: number | null; generation: number };
    }
  | { ok: false; kind: "invalid"; problem: InputProblem }
  | { ok: false; kind: "not_found" }
  | { ok: false; kind: "config_invalid"; problem: string; routeId: string | null };
/**
 * Fields to change; undefined leaves a field as it is (null is a value). `legacyAccess` is an
 * older client's single value, applied over the current policy.
 */
export type RoutePatch = { [K in keyof RouteInput]?: RouteInput[K] | undefined } & {
  legacyAccess?: LegacyAccess | undefined;
};

type Tx = Prisma.TransactionClient;
/** `change`: the recorded GatewayConfigChange, null when nothing changed. */
type Write = { route: RouteRecord; revision: number; change: number | null };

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

/**
 * The name a route's unique clash names, from the P2002's `meta.target` (the field names, or the
 * index name such as `Application_slug_key`): the app's slug, else the route's own hostname.
 */
export function uniqueViolationKind(
  error: Prisma.PrismaClientKnownRequestError,
): "slug_exists" | "hostname_exists" {
  const target = error.meta?.target;
  const names = Array.isArray(target)
    ? target.map(String)
    : typeof target === "string"
      ? [target]
      : [];
  return names.some((name) => name === "slug" || /(^|_)slug(_|$)/.test(name))
    ? "slug_exists"
    : "hostname_exists";
}

/** Fields an administrator alone changes on a LAB or INFRA route: its name and its address. */
const SHARED_NAME_FIELDS: readonly SnapshotField[] = ["hostnameLabel", "ingress", "customHost"];

/**
 * Whether an app's owner may hold an INFRA route: the owner rule of app-access (an administrator
 * person, or the `admin` role), and for a person also ACTIVE: an inactive administrator owns no
 * infrastructure.
 */
export async function routeInfraOwnerAllowed(
  tx: Tx,
  owner: { personId: string | null; roleKey: string | null },
): Promise<boolean> {
  if (owner.roleKey !== null) return infraOwnerAllowed({ roleKey: owner.roleKey });
  if (owner.personId === null) return false;
  const person = await tx.user.findUnique({
    where: { id: owner.personId },
    select: {
      id: true,
      kind: true,
      status: true,
      roles: { select: { role: { select: { key: true } } } },
    },
  });
  return (
    person?.status === "ACTIVE" &&
    infraOwnerAllowed({
      roles: effectiveRoles(
        person,
        person.roles.map((row) => row.role.key),
      ),
    })
  );
}

/**
 * The Portal slug a route's app gets: LAB keeps `route-<label>` while no other app holds it;
 * when one does (say, a renamed LAB route still holds it), the route's id slug. The slug is
 * stable on rename, so a LAB name is not necessarily its slug.
 */
async function freeSlug(
  tx: Tx,
  route: { id: string; hostnameLabel: string; zone: Zone },
): Promise<string> {
  const natural = routeSlug(route);
  if (route.zone !== "LAB") return natural;
  const taken = await tx.application.findUnique({ where: { slug: natural }, select: { id: true } });
  return taken ? routeIdSlug(route.id) : natural;
}

export function createRouteChanges(
  db: Db,
  config: Config,
  machines: MachineServicePolicy = storedServicePolicy(db),
  lookup: HostLookup = publicDnsLookup,
) {
  const suffixes = routeSuffixes(config);
  // Whether the DNS job runs (its wildcard records need the Cloudflare token).
  const dnsEnabled = Boolean(config.CLOUDFLARE_DNS_TOKEN);
  const portalHost = new URL(config.PUBLIC_ORIGIN).hostname;
  const reserved = reservedHosts(config);
  const checkOptions = (s: RouteSuffixes) => ({
    suffixes: s,
    portalHost,
    reservedHosts: reserved,
    blocked: config.GATEWAY_BLOCKED_CIDRS,
    allowAnyUpstream: config.GATEWAY_ALLOW_ANY_UPSTREAM,
  });

  async function receipt(written: Write, actor: Actor): Promise<Receipt> {
    const settled =
      written.change === null
        ? { configVersion: await latestVersion(db) }
        : await settleChange(db, config, written.change, { actorId: actor.id });
    return {
      revision: written.revision,
      configVersion: settled.configVersion,
      // Read after the commit, so it is at least the generation the change produced.
      generation: await currentGeneration(db),
      change: written.change,
    };
  }

  /** Runs a change; refusals and unique-name races become answers. */
  async function run(actor: Actor, change: (tx: Tx) => Promise<Write>): Promise<ChangeResult> {
    try {
      const written = await db.$transaction(change, { timeout: 15_000 });
      const [answer, confirmed] = await Promise.all([
        receipt(written, actor),
        machineConfirmations(db, written.route.machineId ? [written.route.machineId] : []),
      ]);
      return {
        ok: true,
        route: written.route,
        receipt: answer,
        wait: machineWait(written.route, confirmed),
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
        return { ok: false, kind: uniqueViolationKind(error) };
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
      "id" | "machineId" | "machineService" | "machineDirectCandidate" | "machineClaimedBy"
    > | null,
    actor: Actor,
  ): Promise<{ machineDirectCandidate: string | null; machineClaimedBy: string | null }> {
    if (!machine) return { machineDirectCandidate: null, machineClaimedBy: null };
    if (current?.machineId === machine.machineId && current.machineService === machine.service)
      return {
        machineDirectCandidate: current.machineDirectCandidate,
        machineClaimedBy: current.machineClaimedBy,
      };
    // D12: only the machine's owner or an administrator may attach. Whether the signed policy
    // allows public routes for the service is not waited for: the route is saved and served
    // once the stored set says so (machineWait). A machine Portal has not heard of yet waits for
    // Connect to name this member its owner too.
    const problem = await machines.attachProblem({
      machineId: machine.machineId,
      service: machine.service,
      actorId: actor.id,
    });
    if (problem === "machine_owner_required")
      throw new Refused({ kind: "invalid", problem: "machine_owner_required" });
    if (problem === "machine_removed")
      throw new Refused({ kind: "invalid", problem: "service_not_public" });
    const machineClaimedBy = problem === "machine_unknown" ? actor.id : null;
    const sibling = await tx.appRoute.findFirst({
      where: {
        machineId: machine.machineId,
        machineService: machine.service,
        machineDirectCandidate: { not: null },
        ...(current ? { id: { not: current.id } } : {}),
      },
      select: { machineDirectCandidate: true },
    });
    return { machineDirectCandidate: sibling?.machineDirectCandidate ?? null, machineClaimedBy };
  }

  /**
   * Puts the input in its zone: only administrators choose LAB or INFRA (or move a route between
   * zones); INFRA is always WAN; a MEMBER route lives under its app owner's personal prefix
   * (個人網址), fixed when it enters the zone (`ownerPrefix`: null for no person owner).
   */
  async function placeInZone<T extends RouteInput>(
    input: T,
    previous: Zone | null,
    ownerPrefix: () => Promise<string | null>,
    actor: Actor,
  ): Promise<T> {
    const zone = input.zone ?? "LAB";
    if (zone !== previous && !actor.admin && (zone !== "MEMBER" || previous !== null))
      throw new Refused({ kind: "invalid", problem: "zone_admin_only" });
    if (zone === "INFRA") return { ...input, zone, ingress: "WAN", namespace: "" };
    if (zone === "MEMBER" && input.upstream && labInfrastructureAddress(input.upstream.host))
      throw new Refused({ kind: "invalid", problem: "member_upstream_refused" });
    if (zone !== "MEMBER") return { ...input, zone, namespace: "" };
    if (zone === previous && input.namespace) return input;
    const prefix = await ownerPrefix();
    if (!prefix) throw new Refused({ kind: "invalid", problem: "zone_needs_owner" });
    return { ...input, zone, namespace: prefix };
  }

  /**
   * A LAB label may not equal a member's personal prefix: its name would sit under the member's
   * wildcard (label_is_prefix).
   */
  async function refuseLabelIsPrefix(tx: Tx, zone: Zone, label: string) {
    if (zone !== "LAB") return;
    const held = await tx.personalPrefix.findUnique({
      where: { prefix: label },
      select: { prefix: true },
    });
    if (held) throw new Refused({ kind: "invalid", problem: "label_is_prefix" });
  }

  /** A name under the lab's domains is an administrator's to give or take (either side). */
  function requireAdminFor(host: string | null, previous: string | null, actor: Actor) {
    const domains = config.APP_ROUTE_LAB_DOMAINS;
    if ((labHost(host, domains) || labHost(previous, domains)) && !actor.admin)
      throw new Refused({ kind: "invalid", problem: "custom_host_admin_only" });
  }

  /**
   * A route's new custom domain goes live only when it is free and its DNS already points at
   * the public address (checked against public resolvers, a few seconds at most).
   */
  async function admitCustomHost(tx: Tx, host: string | null, routeId: string | null) {
    if (host === null) return;
    const expected = config.GATEWAY_WAN_ADDRESS;
    if (!expected) throw new Refused({ kind: "invalid", problem: "custom_host_unavailable" });
    const taken = await tx.appRoute.findFirst({
      where: { customHost: host, ...(routeId ? { id: { not: routeId } } : {}) },
      select: { id: true },
    });
    if (taken) throw new Refused({ kind: "hostname_exists" });
    const check = await checkHostDns(host, expected, lookup);
    if (!check.ok) throw new Refused({ kind: "custom_host_dns", check });
  }

  /** Checks the touched routes against the gateway rules and records the change to compile. */
  async function compileLater(tx: Tx, touched: string[]): Promise<number> {
    await checkChange(tx, config, touched);
    return recordChange(tx);
  }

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

  async function checkMembers(
    tx: Tx,
    input: RouteInput,
    required: string | null,
    previous: string[] = [],
  ) {
    const { userIds, rolesOnly } = input.access.members;
    if (!userIds) return;
    const added = userIds.filter((id) => !previous.includes(id));
    if (
      !rolesOnly ||
      !required ||
      !userIds.includes(required) ||
      (added.length &&
        (await tx.user.count({ where: { ...ownerCandidatesWhere(), id: { in: added } } })) !==
          added.length)
    )
      throw new Refused({ kind: "invalid", problem: "invalid_members" });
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
    // A route entering MEMBER lives under its app owner's username (a person, not a role).
    const ownerPrefix = async () => {
      const app = await tx.application.findUnique({
        where: { id: route.applicationId },
        select: { ownerId: true },
      });
      return app?.ownerId ? ensurePrefixIn(tx, app.ownerId) : null;
    };
    const input = await placeInZone(snapshotInput(next), route.zone, ownerPrefix, actor);
    // A LAB or INFRA route's name and address are the lab's: only an administrator changes them.
    if (
      !actor.admin &&
      route.zone !== "MEMBER" &&
      changed.some((field) => SHARED_NAME_FIELDS.includes(field))
    )
      throw new Refused({ kind: "invalid", problem: "zone_admin_only" });
    if (changed.includes("access"))
      await checkMembers(tx, input, route.application.ownerId ?? actor.id, route.memberIds);
    const hostChanged = changed.includes("customHost");
    if (hostChanged) requireAdminFor(input.customHost ?? null, route.customHost, actor);
    if (changed.includes("hostnameLabel") || changed.includes("zone"))
      await refuseLabelIsPrefix(tx, input.zone ?? "LAB", input.hostnameLabel);
    const checked = await checkRouteInput(tx, input, checkOptions(suffixes));
    if ("problem" in checked) throw new Refused({ kind: "invalid", problem: checked.problem });
    if (input.zone === "INFRA" && route.zone !== "INFRA") {
      const app = await tx.application.findUnique({
        where: { id: route.applicationId },
        select: { ownerId: true, ownerRole: { select: { key: true } } },
      });
      if (
        !(await routeInfraOwnerAllowed(tx, {
          personId: app?.ownerId ?? null,
          roleKey: app?.ownerRole?.key ?? null,
        }))
      )
        throw new Refused({ kind: "invalid", problem: "infra_owner_admin_only" });
    }
    if (hostChanged) await admitCustomHost(tx, input.customHost ?? null, route.id);
    const revision = route.revision + 1;
    const zone = input.zone ?? "LAB";
    // The slug changes only with the zone (it is the app's identity, e.g. a SAML SP's).
    const slugChange =
      zone !== route.zone
        ? { slug: await freeSlug(tx, { id: route.id, hostnameLabel: input.hostnameLabel, zone }) }
        : {};
    const attached = await candidateFor(tx, input.machine ?? null, route, actor);
    await tx.appRoute.update({
      where: { id: route.id },
      data: {
        hostnameLabel: input.hostnameLabel,
        ingress: input.ingress,
        customHost: input.customHost ?? null,
        zone: input.zone ?? "LAB",
        namespace: input.namespace ?? "",
        ...targetColumns(input),
        ...attached,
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
        ...slugChange,
        ...(changed.includes("accessRoles") ? { roles: replaceRoleLinks(input.accessRoles) } : {}),
        ...(changed.includes("directoryRoles")
          ? { directoryRoles: replaceRoleLinks(input.directoryRoles) }
          : {}),
      },
    });
    // 外部人員 turned off: the guests' sessions end now and the grants the rules made go with them.
    if (route.externalsEnabled && !input.access.externals.enabled)
      await reconcileGuestAdmissions(tx, route.id, { externalsEnabled: false });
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
      actor: Actor & { id: string },
      sent: RouteInput & {
        lease?: "temporary" | "service" | undefined;
        leaseDevice?: string | undefined;
      },
    ): Promise<ChangeResult> {
      return run(actor, async (tx) => {
        if (!suffixes) throw new Refused({ kind: "invalid", problem: "invalid_hostname" });
        // Everyone's route starts as their own (MEMBER), administrators' too; an administrator
        // picks LAB or INFRA explicitly (2026-12-08).
        const zone: Zone = sent.zone ?? "MEMBER";
        // The route's id is chosen here: the app's slug is derived from it (routeSlug).
        const routeId = randomUUID();
        // Whoever creates it owns it, in any zone; an administrator may hand it on later.
        const owner = newAppOwner(actor.id);
        const input = await placeInZone(
          { ...sent, zone },
          null,
          () => ensurePrefixIn(tx, actor.id),
          actor,
        );
        await refuseLabelIsPrefix(tx, zone, input.hostnameLabel);
        requireAdminFor(input.customHost ?? null, null, actor);
        await checkMembers(tx, input, actor.id);
        const checked = await checkRouteInput(tx, input, checkOptions(suffixes));
        if ("problem" in checked) throw new Refused({ kind: "invalid", problem: checked.problem });
        await admitCustomHost(tx, input.customHost ?? null, null);
        if (
          zone === "INFRA" &&
          !(await routeInfraOwnerAllowed(tx, { personId: actor.id, roleKey: null }))
        )
          throw new Refused({ kind: "invalid", problem: "infra_owner_admin_only" });
        const application = await tx.application.create({
          data: {
            ...applicationData(input, suffixes),
            slug: await freeSlug(tx, { id: routeId, hostnameLabel: input.hostnameLabel, zone }),
            ...owner,
            roles: roleLinks(input.accessRoles),
            directoryRoles: roleLinks(input.directoryRoles),
          },
        });
        const attached = await candidateFor(tx, input.machine ?? null, null, actor);
        const route = await tx.appRoute.create({
          data: {
            id: routeId,
            hostnameLabel: input.hostnameLabel,
            ingress: input.ingress,
            customHost: input.customHost ?? null,
            zone,
            namespace: input.namespace ?? "",
            ...targetColumns(input),
            ...attached,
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
        const change = await compileLater(tx, [route.id]);
        await audit(tx, actor, "app_route.create", route.id, {
          hostname: routeHost(suffixes, inputAddress(input)),
          revision: 1,
          source: actor.source,
          change,
          ...(machineWait(
            route,
            await machineConfirmations(tx, route.machineId ? [route.machineId] : []),
          )
            ? { waiting: "machine" }
            : {}),
          ...(route.leaseKind ? { lease: route.leaseKind, device: route.leaseDevice } : {}),
          ...(storedMachine(route) ? { machine: storedMachine(route) } : {}),
        });
        return { route, revision: 1, change };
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
      return run(actor, async (tx) => {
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
        if (!changed.length) return { route, revision: route.revision, change: null };
        const written = await writeSnapshot(tx, route, next, changed, actor);
        const change = await compileLater(tx, [id]);
        await audit(tx, actor, "app_route.update", id, {
          revision: written.revision,
          changed,
          ...(changed.includes("customHost")
            ? { customHost: written.record.customHost, previousCustomHost: route.customHost }
            : {}),
          source: actor.source,
          change,
        });
        return { route: written.record, revision: written.revision, change };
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
      return run(actor, async (tx) => {
        const route = await lockRoute(tx, id);
        if (route.revision !== expectedRevision)
          throw new Refused({
            kind: "conflict",
            conflictingFields: [],
            ...(await conflictBy(tx, (await changedSince(tx, route, expectedRevision)).later, [
              ...SNAPSHOT_FIELDS,
            ])),
          });
        if (toRevision >= route.revision) return { route, revision: route.revision, change: null };
        const targetRow = await tx.appRouteRevision.findUnique({
          where: { routeId_revision: { routeId: id, revision: toRevision } },
        });
        const target = targetRow ? parseSnapshot(targetRow.data) : null;
        if (!target) throw new Refused({ kind: "revision_not_found" });
        const since = await changedSince(tx, route, toRevision);
        const { next, changed } = revertTo(target, snapshotOf(route), since.fields);
        if (!changed.length) return { route, revision: route.revision, change: null };
        const written = await writeSnapshot(tx, route, next, changed, {
          ...actor,
          source: "REVERT",
        });
        const change = await compileLater(tx, [id]);
        await audit(tx, actor, "app_route.revert", id, {
          revision: written.revision,
          toRevision,
          changed,
          change,
        });
        return { route: written.record, revision: written.revision, change };
      });
    },

    /**
     * Changes a member's personal prefix (個人網址) in one transaction: their prefix moves to `to`,
     * the old one is released (not reserved), and every MEMBER route under the old prefix moves with
     * it, including routes handed to someone else (the name is the member's, and a released name
     * must not stay in use). Each route gets a revision; the change is one GatewayConfigChange,
     * and the DNS job reconciles both prefixes afterwards.
     */
    async movePrefix(
      actor: Actor & { id: string },
      userId: string,
      to: string,
    ): Promise<PrefixMoveResult> {
      try {
        const outcome = await db.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('personal_prefix'))::text`;
            const from = await ensurePrefixIn(tx, userId);
            if (from === to) return { from, moved: [] as RouteRecord[], change: null };
            const formatProblem: PrefixProblem | null = prefixFormatProblem(to);
            if (formatProblem) throw new Refused({ kind: "invalid", problem: formatProblem });
            const [held, lab, member] = await Promise.all([
              tx.personalPrefix.findUnique({ where: { prefix: to }, select: { prefix: true } }),
              tx.appRoute.findFirst({
                where: { zone: "LAB", hostnameLabel: to },
                select: { id: true },
              }),
              tx.appRoute.findFirst({
                where: { zone: "MEMBER", namespace: to },
                select: { id: true },
              }),
            ]);
            if (lab) throw new Refused({ kind: "invalid", problem: "prefix_is_lab_label" });
            if (held || member) throw new Refused({ kind: "invalid", problem: "prefix_taken" });
            if (!(await prefixIsFree(tx, to)))
              throw new Refused({ kind: "invalid", problem: "prefix_taken" });
            await tx.personalPrefix.delete({ where: { prefix: from } });
            await tx.personalPrefix.create({ data: { prefix: to, userId } });
            const routes = await tx.appRoute.findMany({
              where: { zone: "MEMBER", namespace: from },
              orderBy: { hostnameLabel: "asc" },
              include: routeInclude,
            });
            const moved: RouteRecord[] = [];
            for (const route of routes) {
              const revision = route.revision + 1;
              const record = await tx.appRoute.update({
                where: { id: route.id },
                data: { namespace: to, revision },
                include: routeInclude,
              });
              await recordRevision(
                tx,
                route.id,
                revision,
                snapshotOf(record),
                ["namespace"],
                actor,
              );
              moved.push(record);
            }
            const change = await compileLater(
              tx,
              moved.map((route) => route.id),
            );
            await enqueuePrefixDns(tx, from, dnsEnabled);
            await enqueuePrefixDns(tx, to, dnsEnabled);
            const hostOf = (record: RouteRecord, namespace: string) =>
              suffixes
                ? routeHost(suffixes, {
                    hostnameLabel: record.hostnameLabel,
                    ingress: record.ingress,
                    customHost: record.customHost,
                    zone: "MEMBER",
                    namespace,
                  })
                : "";
            for (const record of moved)
              await audit(tx, actor, "app_route.update", record.id, {
                revision: record.revision,
                changed: ["namespace"],
                reason: "personal_prefix",
                from,
                to,
                source: actor.source,
                change,
              });
            await tx.auditEvent.create({
              data: {
                actorId: actor.id,
                action: "personal_prefix.change",
                targetType: "user",
                targetId: userId,
                outcome: "success",
                detail: {
                  from,
                  to,
                  routes: moved.length,
                  hostnames: moved.map((record) => ({
                    from: hostOf(record, from),
                    to: hostOf(record, to),
                  })),
                  change,
                  source: actor.source,
                },
              },
            });
            return { from, moved, change };
          },
          { timeout: 15_000 },
        );
        const settled =
          outcome.change === null
            ? { configVersion: await latestVersion(db) }
            : await settleChange(db, config, outcome.change, { actorId: actor.id });
        return {
          ok: true,
          from: outcome.from,
          to,
          moved: outcome.moved.map((record) => ({
            id: record.id,
            hostname: suffixes ? routeHost(suffixes, record) : "",
            newHostname: suffixes ? routeHost(suffixes, { ...record, namespace: to }) : "",
          })),
          receipt: {
            change: outcome.change,
            configVersion: settled.configVersion,
            generation: await currentGeneration(db),
          },
        };
      } catch (error) {
        if (error instanceof Refused)
          return {
            ok: false,
            kind: "invalid",
            problem: error.failure.kind === "invalid" ? error.failure.problem : "prefix_taken",
          };
        if (error instanceof ConfigInvalidError)
          return {
            ok: false,
            kind: "config_invalid",
            problem: error.problem,
            routeId: error.routeId,
          };
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return { ok: false, kind: "invalid", problem: "prefix_taken" };
        throw error;
      }
    },

    /**
     * Releases a reserved prefix (a deleted member's, kept so nobody else takes it): its row goes
     * and the DNS job removes its records. A prefix with a member is not released here.
     */
    async releaseReserved(
      actor: Actor & { id: string },
      prefix: string,
    ): Promise<
      | { ok: true; configVersion: number | null; generation: number }
      | { ok: false; kind: "not_found" | "prefix_taken" }
    > {
      try {
        const { configVersion, generation } = await commitRemoval(
          db,
          config,
          actor.id,
          async (tx) => {
            const row = await tx.personalPrefix.findUnique({
              where: { prefix },
              select: { userId: true },
            });
            if (!row) throw new Refused({ kind: "not_found" });
            if (row.userId) throw new Refused({ kind: "invalid", problem: "prefix_taken" });
            await tx.personalPrefix.delete({ where: { prefix } });
            await enqueuePrefixDns(tx, prefix, dnsEnabled);
            await tx.auditEvent.create({
              data: {
                actorId: actor.id,
                action: "personal_prefix.release",
                targetType: "personal_prefix",
                targetId: prefix,
                outcome: "success",
                detail: { prefix, source: actor.source },
              },
            });
          },
        );
        return { ok: true, configVersion, generation };
      } catch (error) {
        if (error instanceof Refused)
          return {
            ok: false,
            kind: error.failure.kind === "not_found" ? "not_found" : "prefix_taken",
          };
        throw error;
      }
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
     * one from its newest verified policy, in one transaction; the compile that follows it signs
     * the result. A set older than the stored one, or for a removed machine, is ignored; the
     * set records `ownerUserId` (null when Connect did not send it). Routes that waited for the
     * service (or their owner) go live; routes whose service stops allowing public routes wait
     * again, kept but left out of the signed configuration. Returns how many attached routes
     * changed either way.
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
        const attached = await tx.appRoute.findMany({
          where: { machineId },
          select: { id: true, machineId: true, machineService: true, machineClaimedBy: true },
        });
        const before = await machineConfirmations(tx, [machineId]);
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
        const after = await machineConfirmations(tx, [machineId]);
        let changed = 0;
        for (const route of attached) {
          const waitedBefore = machineWait(route, before);
          const waits = machineWait(route, after);
          if (waitedBefore === waits) continue;
          changed += 1;
          // live: the next compile serves it; otherwise it waits again (no traffic) and why.
          await audit(tx, actor, "app_route.machine_service", route.id, {
            machineId,
            service: route.machineService,
            publicRoute: waits !== "service_not_public",
            live: waits === null,
            ...(waits ? { waiting: waits } : {}),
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
 * A deletion (or several, e.g. expired leases) and other changes that are never refused:
 * `remove` writes inside the transaction and returns what it did; a GatewayConfigChange is
 * recorded with it, and after the commit the change waits for the compile that contains it.
 * When the configuration cannot be compiled yet, the change stays committed and the sweep
 * compiles it later (`removalPending`).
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
  const { result, change } = await db.$transaction(
    async (tx) => ({ result: await remove(tx), change: await recordChange(tx) }),
    { timeout: 15_000 },
  );
  const settled = await settleChange(db, config, change, { actorId });
  return {
    result,
    configVersion: settled.pending ? await latestVersion(db) : settled.configVersion,
    removalPending: settled.pending,
    generation: await currentGeneration(db),
  };
}

/**
 * Compiles without a change of its own: whatever is left uncompiled, deployment settings
 * (suffix, upstream policy) and removals whose compile failed. Null when nothing could be
 * compiled now (another compile holds the lock, or a gateway-wide problem).
 */
export async function reconcileConfig(db: Db, config: Config): Promise<Pass | null> {
  return sweepChanges(db, config);
}
