import { randomUUID } from "node:crypto";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { every, exclusive, type JobCoordination, type ScheduledJob } from "../../lib/schedule.ts";
import {
  DnsProviderError,
  type DnsProvider,
  type DnsRecord,
  type DnsWrite,
} from "./dns-provider.ts";
import { dnsMarker } from "./personal-prefix.ts";
import { commitRemoval } from "./route-changes.ts";
import { routeSuffixes } from "./suffixes.ts";

/*
 * The DNS side of personal addresses (個人網址). Every prefix P under each route suffix S gets
 * `*.P.S` in Cloudflare, copying the type, content and (never proxied) setting of the parent
 * `*.S`, because a DNS-01 challenge for `_acme-challenge.P.S` would otherwise turn P.S into an
 * empty name and the parent wildcard would stop matching `x.P.S`.
 *
 * - Only records carrying this Portal's marker (`hsulab-portal:prefix:P` in `comment`) are ever
 *   changed or deleted; a record of the same name without it is a conflict (`record_foreign`).
 * - Work is a queue of prefixes (PersonalPrefixDnsTask). A task reads the prefix's current state
 *   when it runs: a row means ensure the records; no row (released) means remove the marked ones.
 *   So retries and duplicate tasks do no harm. Failures back off and are recorded on the prefix.
 * - A reconciler (every 30 minutes) finds drift (missing or stale records, orphaned marked
 *   records, prefixes not READY) and queues it. Reserved prefixes keep their records.
 * - READY means both records exist with the marker. The gateway uses a READY prefix's wildcard
 *   certificate (memberWildcards in the signed configuration); its content drift does not change
 *   that, only the records' existence does.
 * Without CLOUDFLARE_DNS_TOKEN nothing runs: the state stays PENDING and the admin page says so.
 */

/** How often the reconciler lists the zone and queues drift. */
export const RECONCILE_EVERY_MS = 30 * 60_000;
/**
 * Leases: a replica that dies frees its work when the lease runs out. A task's lease covers one
 * prefix's few provider calls; the reconcile's covers the zone listing, so it is longer.
 */
export const TASK_LEASE_MS = 5 * 60_000;
export const RECONCILE_LEASE_MS = 25 * 60_000;
const RECONCILE_LEASE = "personal-prefix-dns-reconcile";
const BACKOFF_MS = [30_000, 120_000, 600_000, 1_800_000, 3_600_000] as const;

/** The wait after the `attempts`-th failure (attempts ≥ 1). */
export function dnsBackoffMs(attempts: number): number {
  return BACKOFF_MS[Math.min(Math.max(attempts, 1), BACKOFF_MS.length) - 1]!;
}

/** The record types a parent wildcard may have (copied as they are). */
const PARENT_TYPES = new Set(["A", "AAAA", "CNAME"]);

export type PrefixTarget = { suffix: string; name: string };

/** `*.<prefix>.<suffix>` for each distinct route suffix. */
export function prefixTargets(prefix: string, suffixes: readonly string[]): PrefixTarget[] {
  return [...new Set(suffixes)].map((suffix) => ({ suffix, name: `*.${prefix}.${suffix}` }));
}

/** What to do with one name, given the records that now carry it. Pure (unit-tested). */
export type EnsurePlan =
  | { kind: "create" }
  | { kind: "noop"; extra: string[] }
  | { kind: "update"; id: string; extra: string[] }
  | { kind: "foreign" };

/**
 * Plans one wildcard name: create it when absent; when only Portal's records (marker) carry the
 * name, correct the first one and delete the extra ones marked as Portal's; any record without
 * the marker makes the name foreign (never touched).
 */
export function planEnsure(existing: readonly DnsRecord[], want: DnsWrite): EnsurePlan {
  if (existing.length === 0) return { kind: "create" };
  if (existing.some((record) => record.comment !== want.comment)) return { kind: "foreign" };
  const [first, ...rest] = existing;
  const extra = rest.map((record) => record.id);
  if (first!.type !== want.type || first!.content !== want.content)
    return { kind: "update", id: first!.id, extra };
  return { kind: "noop", extra };
}

/** Whether every name of a prefix is present, marked and copies its parent. Pure. */
export function prefixHealthy(
  records: readonly DnsRecord[],
  targets: readonly PrefixTarget[],
  parents: ReadonlyMap<string, DnsRecord>,
  marker: string,
): boolean {
  return targets.every(({ suffix, name }) => {
    const parent = parents.get(suffix);
    const named = records.filter((record) => record.name === name);
    return (
      parent !== undefined &&
      named.length === 1 &&
      named.every((record) => record.comment === marker) &&
      named.every((record) => record.type === parent.type && record.content === parent.content)
    );
  });
}

export type PrefixDnsOutcome = "ready" | "created" | "updated" | "removed" | "absent";

type ZoneRef = { id: string; name: string };

export function createPrefixDns(options: {
  db: Db;
  config: Config;
  provider: DnsProvider;
  now?: () => Date;
}) {
  const { db, config, provider } = options;
  const now = options.now ?? (() => new Date());
  const suffixes = routeSuffixes(config);
  const enabled = Boolean(config.CLOUDFLARE_DNS_TOKEN && suffixes);
  const wanted = suffixes ? [...new Set([suffixes.wan, suffixes.internal])] : [];
  let zoneCache: Promise<ZoneRef> | null = null;

  /** The zone by name: CLOUDFLARE_DNS_ZONE, else the first zone that holds the WAN suffix. */
  function resolveZone(): Promise<ZoneRef> {
    if (!suffixes) throw new DnsProviderError("suffix_unset");
    const labels = suffixes.wan.split(".");
    const candidates = config.CLOUDFLARE_DNS_ZONE
      ? [config.CLOUDFLARE_DNS_ZONE]
      : labels.slice(0, -1).map((_, index) => labels.slice(index).join("."));
    // Longest first: `apps.hsulab.net` before `hsulab.net`.
    return (async () => {
      for (const name of candidates) {
        const id = await provider.findZoneId(name);
        if (id) return { id, name };
      }
      throw new DnsProviderError("zone_not_found");
    })();
  }

  async function zone(): Promise<ZoneRef> {
    if (!zoneCache) {
      zoneCache = resolveZone();
      // A failed lookup is retried by the next task, not remembered.
      zoneCache.catch(() => {
        zoneCache = null;
      });
    }
    return zoneCache;
  }

  /** The parent wildcard `*.<suffix>` of each suffix; a missing one is a `parent_missing` error. */
  async function parentsOf(zoneId: string): Promise<Map<string, DnsRecord>> {
    const parents = new Map<string, DnsRecord>();
    for (const suffix of wanted) {
      const found = (await provider.listRecords(zoneId, `*.${suffix}`)).find((record) =>
        PARENT_TYPES.has(record.type),
      );
      if (!found) throw new DnsProviderError("parent_missing");
      parents.set(suffix, found);
    }
    return parents;
  }

  async function audit(
    prefix: string,
    detail: Record<string, unknown>,
    outcome: "success" | "failed",
  ) {
    await db.auditEvent.create({
      data: {
        actorId: null,
        action: "personal_prefix.dns",
        targetType: "personal_prefix",
        targetId: prefix,
        outcome,
        detail: detail as never,
      },
    });
  }

  /** READY when the prefix has a row and both records; the change is one gateway change. */
  async function markReady(prefix: string) {
    const row = await db.personalPrefix.findUnique({
      where: { prefix },
      select: { dnsState: true },
    });
    if (!row) return;
    if (row.dnsState === "READY") {
      await db.personalPrefix.update({
        where: { prefix },
        data: { dnsErrorCode: null, dnsErrorAt: null },
      });
      return;
    }
    await commitRemoval(db, config, null, async (tx) => {
      await tx.personalPrefix.update({
        where: { prefix },
        data: {
          dnsState: "READY",
          dnsReadyAt: now(),
          dnsErrorCode: null,
          dnsErrorAt: null,
        },
      });
    });
  }

  async function markError(prefix: string, code: string) {
    const at = now();
    await db.personalPrefix.updateMany({
      where: { prefix, dnsState: { not: "READY" } },
      data: { dnsState: "ERROR", dnsErrorCode: code, dnsErrorAt: at },
    });
    // A READY prefix keeps its state (its records exist); the code shows the latest problem.
    await db.personalPrefix.updateMany({
      where: { prefix, dnsState: "READY" },
      data: { dnsErrorCode: code, dnsErrorAt: at },
    });
  }

  /** Brings one prefix's records to its row's state (or removes them when it has no row). */
  async function reconcileOne(prefix: string): Promise<PrefixDnsOutcome> {
    if (!suffixes) throw new DnsProviderError("suffix_unset");
    const { id: zoneId } = await zone();
    const marker = dnsMarker(prefix);
    const targets = prefixTargets(prefix, wanted);
    const row = await db.personalPrefix.findUnique({
      where: { prefix },
      select: { prefix: true },
    });
    if (!row) {
      let removed = 0;
      for (const { name } of targets)
        for (const record of await provider.listRecords(zoneId, name))
          if (record.comment === marker) {
            await provider.deleteRecord(zoneId, record.id);
            removed += 1;
          }
      if (removed)
        await audit(
          prefix,
          { records: targets.map((t) => t.name), outcome: "removed", removed },
          "success",
        );
      return removed ? "removed" : "absent";
    }
    const parents = await parentsOf(zoneId);
    let created = 0;
    let updated = 0;
    for (const { suffix, name } of targets) {
      const parent = parents.get(suffix)!;
      const want: DnsWrite = { type: parent.type, name, content: parent.content, comment: marker };
      const plan = planEnsure(await provider.listRecords(zoneId, name), want);
      if (plan.kind === "foreign") throw new DnsProviderError("record_foreign");
      if (plan.kind === "create") {
        await provider.createRecord(zoneId, want);
        created += 1;
        continue;
      }
      for (const id of plan.extra) await provider.deleteRecord(zoneId, id);
      if (plan.kind === "update") {
        await provider.updateRecord(zoneId, plan.id, want);
        updated += 1;
      }
    }
    await markReady(prefix);
    const outcome: PrefixDnsOutcome = created ? "created" : updated ? "updated" : "ready";
    if (outcome !== "ready")
      await audit(
        prefix,
        { records: targets.map((t) => t.name), outcome, created, updated },
        "success",
      );
    return outcome;
  }

  /** Runs the queued prefixes that are due. A failure backs the task off and is recorded. */
  /**
   * Leases a task for one replica: a single conditional update, so two replicas cannot both win.
   * Returns the lease id, or null when another replica holds a live lease or the task is not due.
   */
  async function claimTask(prefix: string): Promise<string | null> {
    const lease = randomUUID();
    const at = now();
    const { count } = await db.personalPrefixDnsTask.updateMany({
      where: {
        prefix,
        nextAttemptAt: { lte: at },
        OR: [{ leaseUntil: null }, { leaseUntil: { lt: at } }],
      },
      data: { leaseId: lease, leaseUntil: new Date(at.getTime() + TASK_LEASE_MS) },
    });
    return count === 1 ? lease : null;
  }
  async function releaseTask(prefix: string, lease: string): Promise<void> {
    await db.personalPrefixDnsTask.updateMany({
      where: { prefix, leaseId: lease },
      data: { leaseId: null, leaseUntil: null },
    });
  }
  /**
   * A named lease for a job that must run on one replica (the reconcile). It is taken when free
   * or expired, else created; a unique clash means another replica just took it.
   */
  async function claimJob(name: string, ms: number): Promise<string | null> {
    const holder = randomUUID();
    const at = now();
    const until = new Date(at.getTime() + ms);
    const taken = await db.jobLease.updateMany({
      where: { name, leaseUntil: { lt: at } },
      data: { holder, leaseUntil: until },
    });
    if (taken.count === 1) return holder;
    try {
      await db.jobLease.create({ data: { name, holder, leaseUntil: until } });
      return holder;
    } catch (error) {
      if ((error as { code?: unknown }).code === "P2002") return null;
      throw error;
    }
  }
  async function releaseJob(name: string, holder: string): Promise<void> {
    await db.jobLease.updateMany({
      where: { name, holder },
      data: { leaseUntil: now() },
    });
  }
  /** The reconcile, on one replica at a time: null when another replica is doing it. */
  async function reconcileLeased(): Promise<number | null> {
    const holder = await claimJob(RECONCILE_LEASE, RECONCILE_LEASE_MS);
    if (!holder) return null;
    try {
      return await reconcileAll();
    } finally {
      await releaseJob(RECONCILE_LEASE, holder);
    }
  }

  async function runTasks(): Promise<number> {
    if (!enabled) return 0;
    // A prefix created by a first request (or a change) is queued here if nothing else did.
    const unready = await db.personalPrefix.findMany({
      where: { dnsState: { not: "READY" } },
      select: { prefix: true },
      take: 200,
    });
    if (unready.length)
      await db.personalPrefixDnsTask.createMany({
        data: unready.map((row) => ({ prefix: row.prefix })),
        skipDuplicates: true,
      });
    const due = await db.personalPrefixDnsTask.findMany({
      where: { nextAttemptAt: { lte: now() } },
      orderBy: { nextAttemptAt: "asc" },
      take: 25,
    });
    let worked = 0;
    for (const task of due) {
      // Another replica is working this prefix (its lease is live): it does the work.
      const lease = await claimTask(task.prefix);
      if (!lease) continue;
      worked += 1;
      try {
        await reconcileOne(task.prefix);
        // Only if nobody queued it again meanwhile (then the next run reads the newer state).
        const { count } = await db.personalPrefixDnsTask.deleteMany({
          where: { prefix: task.prefix, nextAttemptAt: task.nextAttemptAt, leaseId: lease },
        });
        if (count === 0) await releaseTask(task.prefix, lease);
      } catch (error) {
        const code = error instanceof DnsProviderError ? error.code : "dns_unexpected";
        const attempts = task.attempts + 1;
        await db.personalPrefixDnsTask.updateMany({
          where: { prefix: task.prefix, leaseId: lease },
          data: {
            attempts,
            lastErrorCode: code,
            nextAttemptAt: new Date(now().getTime() + dnsBackoffMs(attempts)),
            leaseId: null,
            leaseUntil: null,
          },
        });
        await markError(task.prefix, code);
        await audit(task.prefix, { outcome: "failed", errorCode: code, attempts }, "failed");
      }
    }
    return worked;
  }

  /** Queues every prefix whose records are missing, stale or unmarked, plus orphaned records. */
  async function reconcileAll(): Promise<number> {
    if (!enabled) return 0;
    const { id: zoneId } = await zone();
    const records = await provider.listRecords(zoneId);
    const rows = await db.personalPrefix.findMany({
      select: { prefix: true, dnsState: true },
    });
    const known = new Set(rows.map((row) => row.prefix));
    let parents: Map<string, DnsRecord> = new Map();
    try {
      parents = await parentsOf(zoneId);
    } catch {
      // A missing parent queues every prefix below, so the task records why.
    }
    const queue = new Set<string>();
    for (const row of rows) {
      const targets = prefixTargets(row.prefix, wanted);
      const healthy = prefixHealthy(records, targets, parents, dnsMarker(row.prefix));
      if (!healthy || row.dnsState !== "READY") queue.add(row.prefix);
    }
    for (const record of records) {
      const marker = record.comment?.startsWith("hsulab-portal:prefix:")
        ? record.comment.slice("hsulab-portal:prefix:".length)
        : null;
      if (marker && !known.has(marker)) queue.add(marker);
    }
    for (const prefix of queue)
      await db.personalPrefixDnsTask.upsert({
        where: { prefix },
        create: { prefix },
        update: { nextAttemptAt: now(), attempts: 0 },
      });
    return queue.size;
  }

  return {
    enabled,
    reconcileOne,
    reconcileAll,
    reconcileLeased,
    runTasks,
  };
}

/** The job: queued prefixes every 30 seconds, and a reconcile every 30 minutes. */
export function startPersonalPrefixDns(
  db: Db,
  config: Config,
  provider: DnsProvider,
  coordination?: JobCoordination,
): ScheduledJob {
  const dns = createPrefixDns({ db, config, provider });
  let lastReconcile = 0;
  return every(
    "Personal prefix DNS",
    30_000,
    async () => {
      if (!dns.enabled) return;
      if (Date.now() - lastReconcile >= RECONCILE_EVERY_MS) {
        // Set before the attempt: a failure waits for the next period, not the next tick.
        lastReconcile = Date.now();
        // Null: another replica holds the reconcile lease and does it this period.
        await dns.reconcileLeased().catch((error: unknown) => {
          const kind = error instanceof Error ? error.name : typeof error;
          process.stderr.write(`Personal prefix DNS reconcile failed (${kind}).\n`);
        });
      }
      await dns.runTasks();
    },
    { initialDelayMs: 45_000, ...exclusive(coordination) },
  );
}
