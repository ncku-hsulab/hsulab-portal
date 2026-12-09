import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  DnsProviderError,
  type DnsProvider,
  type DnsRecord,
  type DnsWrite,
} from "../src/features/app-routes/dns-provider.ts";
import { createPrefixDns } from "../src/features/app-routes/personal-prefix-dns.ts";
import { createRouteChanges } from "../src/features/app-routes/route-changes.ts";
import { ensurePrefix, dnsMarker } from "../src/features/app-routes/personal-prefix.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { env as harnessEnv } from "./app-route-harness.ts";

// The DNS side of personal addresses against the database and a fake provider (no network):
// creation, idempotence, marker-only changes, drift and parent repair, foreign names, provider
// failures with back-off, orphans, and reserved or released prefixes. Run against the dedicated
// local/CI test container only.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host) || !/^\/portal_[a-z0-9_]+_test$/.test(databaseUrl.pathname))
  throw new Error("Use a dedicated local container test database");

const db = createDb(databaseUrl.href);
const config = readConfig({
  ...harnessEnv,
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5173",
  APP_ROUTE_INTERNAL_SUFFIX: "int.hsulab.test",
  CLOUDFLARE_DNS_TOKEN: "t".repeat(24),
} as NodeJS.ProcessEnv);

/** An in-memory zone: records, the calls made, and injected failures. */
class FakeDns implements DnsProvider {
  readonly records = new Map<string, DnsRecord>();
  readonly calls: string[] = [];
  failListingFor: string | null = null;
  readonly zoneId = "zone-test";
  async findZoneId(name: string) {
    return name === "hsulab.test" ? this.zoneId : null;
  }
  async listRecords(_zone: string, name?: string) {
    if (this.failListingFor !== null && name === this.failListingFor)
      throw new DnsProviderError("provider_unavailable");
    return [...this.records.values()]
      .filter((record) => name === undefined || record.name === name)
      .map((record) => ({ ...record }));
  }
  async createRecord(_zone: string, write: DnsWrite) {
    const id = randomUUID();
    this.records.set(id, { id, ...write, name: write.name.toLowerCase() });
    this.calls.push(`create ${write.name}`);
  }
  async updateRecord(_zone: string, id: string, write: DnsWrite) {
    this.records.set(id, { id, ...write, name: write.name.toLowerCase() });
    this.calls.push(`update ${write.name}`);
  }
  async deleteRecord(_zone: string, id: string) {
    const record = this.records.get(id);
    this.records.delete(id);
    this.calls.push(`delete ${record?.name ?? id}`);
  }
  named(name: string) {
    return [...this.records.values()].filter((record) => record.name === name);
  }
  addParent(name: string, type: string, content: string) {
    const id = randomUUID();
    this.records.set(id, { id, type, name, content, comment: null });
  }
}

const fake = new FakeDns();
fake.addParent("*.apps.hsulab.test", "CNAME", "gw.example.test");
fake.addParent("*.int.hsulab.test", "A", "10.70.0.9");
const dns = createPrefixDns({ db, config, provider: fake });
const tag = randomUUID().slice(0, 8);
const made = { users: [] as string[], prefixes: [] as string[] };

async function person(name: string) {
  const user = await db.user.create({
    data: {
      username: `${name}${tag}`,
      email: `${name}${tag}@test.invalid`,
      displayName: name,
      status: "ACTIVE",
    },
    select: { id: true },
  });
  made.users.push(user.id);
  return user.id;
}

async function settle() {
  // Queue what is not READY, then run it: what the job does every tick.
  await dns.reconcileAll();
  await dns.runTasks();
}

try {
  // 1. A new member's prefix gets both wildcards with Portal's marker, copying the parent.
  const userId = await person("dnsa");
  const prefix = await ensurePrefix(db, userId);
  made.prefixes.push(prefix);
  await settle();
  const apps = fake.named(`*.${prefix}.apps.hsulab.test`);
  const ints = fake.named(`*.${prefix}.int.hsulab.test`);
  assert.equal(apps.length, 1);
  assert.equal(ints.length, 1);
  assert.equal(apps[0]!.type, "CNAME");
  assert.equal(apps[0]!.content, "gw.example.test");
  assert.equal(apps[0]!.comment, dnsMarker(prefix));
  assert.equal(ints[0]!.type, "A");
  assert.equal(ints[0]!.content, "10.70.0.9");
  assert.equal(ints[0]!.comment, dnsMarker(prefix));
  let row = await db.personalPrefix.findUniqueOrThrow({ where: { prefix } });
  assert.equal(row.dnsState, "READY");
  // READY puts it in the signed configuration as a member wildcard.
  const version = await db.gatewayConfigVersion.findFirst({ orderBy: { version: "desc" } });
  assert.ok(version?.body.includes(`"${prefix}.apps.hsulab.test"`), "memberWildcards signed");
  const audits = await db.auditEvent.count({
    where: { action: "personal_prefix.dns", targetId: prefix },
  });
  assert.ok(audits >= 1);

  // 2. Running again changes nothing (idempotent).
  const calls = fake.calls.length;
  await settle();
  assert.equal(fake.calls.length, calls);

  // 3. The parent changes: the copies follow, and READY stays (no configuration change).
  fake.records.forEach((record, id) => {
    if (record.name === "*.apps.hsulab.test")
      fake.records.set(id, { ...record, content: "gw2.example.test" });
  });
  const before = await db.gatewayConfigVersion.count();
  await settle();
  assert.equal(fake.named(`*.${prefix}.apps.hsulab.test`)[0]!.content, "gw2.example.test");
  row = await db.personalPrefix.findUniqueOrThrow({ where: { prefix } });
  assert.equal(row.dnsState, "READY");
  assert.equal(await db.gatewayConfigVersion.count(), before);

  // 4. Drift: a copy goes missing and is recreated; an extra copy of our own is removed.
  const copy = fake.named(`*.${prefix}.int.hsulab.test`)[0]!;
  fake.records.delete(copy.id);
  await settle();
  assert.equal(fake.named(`*.${prefix}.int.hsulab.test`).length, 1, "recreated");
  const extraId = randomUUID();
  fake.records.set(extraId, {
    id: extraId,
    type: "A",
    name: `*.${prefix}.int.hsulab.test`,
    content: "10.70.0.9",
    comment: dnsMarker(prefix),
  });
  await settle();
  assert.equal(fake.named(`*.${prefix}.int.hsulab.test`).length, 1, "extra copy removed");

  // 5. A name somebody else owns is never touched, and the prefix shows why.
  const foreignPrefix = `frn${tag}`;
  await db.personalPrefix.create({ data: { prefix: foreignPrefix, userId: null } });
  made.prefixes.push(foreignPrefix);
  fake.addParent(`*.${foreignPrefix}.apps.hsulab.test`, "A", "192.0.2.10");
  await settle();
  const foreign = fake.named(`*.${foreignPrefix}.apps.hsulab.test`);
  assert.equal(foreign.length, 1);
  assert.equal(foreign[0]!.comment, null);
  row = await db.personalPrefix.findUniqueOrThrow({ where: { prefix: foreignPrefix } });
  assert.equal(row.dnsState, "ERROR");
  assert.equal(row.dnsErrorCode, "record_foreign");
  // Its task backs off instead of being retried on every tick.
  const task = await db.personalPrefixDnsTask.findUniqueOrThrow({
    where: { prefix: foreignPrefix },
  });
  assert.equal(task.attempts, 1);
  assert.ok(task.nextAttemptAt.getTime() > Date.now());
  // Reserved prefixes keep their records; nothing was deleted for it.
  assert.equal(fake.named(`*.${foreignPrefix}.apps.hsulab.test`)[0]!.comment, null);

  // 6. A provider failure is recorded with a code, and it recovers once the provider does.
  const failing = `fail${tag}`;
  await db.personalPrefix.create({ data: { prefix: failing, userId: null } });
  made.prefixes.push(failing);
  fake.failListingFor = `*.${failing}.apps.hsulab.test`;
  await settle();
  row = await db.personalPrefix.findUniqueOrThrow({ where: { prefix: failing } });
  assert.equal(row.dnsState, "ERROR");
  assert.equal(row.dnsErrorCode, "provider_unavailable");
  const failed = await db.auditEvent.findFirst({
    where: { action: "personal_prefix.dns", targetId: failing, outcome: "failed" },
  });
  assert.ok(failed, "the failure is audited without the provider's text");
  assert.ok(!JSON.stringify(failed.detail).includes("Bearer"));
  fake.failListingFor = null;
  await db.personalPrefixDnsTask.update({
    where: { prefix: failing },
    data: { nextAttemptAt: new Date() },
  });
  await dns.runTasks();
  row = await db.personalPrefix.findUniqueOrThrow({ where: { prefix: failing } });
  assert.equal(row.dnsState, "READY");
  assert.equal(row.dnsErrorCode, null);

  // 7. Orphans: marked records of a prefix with no row are removed; unmarked ones stay.
  const orphan = `orph${tag}`;
  fake.addParent(`*.${orphan}.apps.hsulab.test`, "A", "192.0.2.20");
  fake.records.forEach((record, id) => {
    if (record.name === `*.${orphan}.apps.hsulab.test`)
      fake.records.set(id, { ...record, comment: dnsMarker(orphan) });
  });
  fake.addParent(`*.${orphan}.int.hsulab.test`, "A", "192.0.2.21");
  await settle();
  assert.equal(fake.named(`*.${orphan}.apps.hsulab.test`).length, 0, "marked orphan removed");
  assert.equal(fake.named(`*.${orphan}.int.hsulab.test`).length, 1, "unmarked one kept");

  // 8. A member's prefix that becomes reserved keeps its records; released, its marked records go.
  await db.personalPrefix.update({ where: { prefix }, data: { userId: null } });
  await settle();
  assert.equal(fake.named(`*.${prefix}.apps.hsulab.test`).length, 1, "reserved keeps records");
  const released = await createRouteChanges(db, config).releaseReserved(
    { id: userId, source: "WEB", admin: true },
    prefix,
  );
  assert.equal(released.ok, true);
  await settle();
  assert.equal(fake.named(`*.${prefix}.apps.hsulab.test`).length, 0, "released records removed");
  assert.equal(fake.named(`*.${prefix}.int.hsulab.test`).length, 0);
  // 9. Two replicas against one database: each prefix is worked once, and the reconcile runs on
  // one replica at a time.
  const replicaB = createPrefixDns({ db, config, provider: fake });
  const twins = [`twoa${tag}`, `twob${tag}`];
  for (const prefix of twins) {
    await db.personalPrefix.create({ data: { prefix, userId: null } });
    made.prefixes.push(prefix);
  }
  await Promise.all([dns.runTasks(), replicaB.runTasks()]);
  for (const prefix of twins) {
    const creates = fake.calls.filter(
      (call) => call.startsWith("create ") && call.includes(`.${prefix}.`),
    );
    assert.equal(creates.length, 2, `${prefix}: one create per copy, from one replica`);
  }

  const lockName = "personal-prefix-dns-reconcile";
  // A live lease held by a replica that is still running: neither replica reconciles.
  await db.jobLease.upsert({
    where: { name: lockName },
    create: { name: lockName, holder: randomUUID(), leaseUntil: new Date(Date.now() + 60_000) },
    update: { holder: randomUUID(), leaseUntil: new Date(Date.now() + 60_000) },
  });
  assert.deepEqual(await Promise.all([dns.reconcileLeased(), replicaB.reconcileLeased()]), [
    null,
    null,
  ]);
  // Expired: exactly one replica takes it.
  await db.jobLease.update({
    where: { name: lockName },
    data: { leaseUntil: new Date(Date.now() - 1000) },
  });
  const won = await Promise.all([dns.reconcileLeased(), replicaB.reconcileLeased()]);
  assert.equal(won.filter((value) => value !== null).length, 1, "one replica reconciles");

  // A task leased by a replica that died waits for its lease to run out, then another takes it.
  const leased = `lease${tag}`;
  await db.personalPrefix.create({ data: { prefix: leased, userId: null } });
  made.prefixes.push(leased);
  await db.personalPrefixDnsTask.create({
    data: { prefix: leased, leaseId: randomUUID(), leaseUntil: new Date(Date.now() + 600_000) },
  });
  await replicaB.runTasks();
  assert.equal(
    fake.calls.filter((call) => call.includes(`.${leased}.`)).length,
    0,
    "live lease respected",
  );
  await db.personalPrefixDnsTask.update({
    where: { prefix: leased },
    data: { leaseUntil: new Date(Date.now() - 1000) },
  });
  await dns.runTasks();
  assert.equal(
    fake.calls.filter((call) => call.includes(`.${leased}.`)).length,
    2,
    "expired lease taken",
  );
  console.log("personal prefix DNS: ok");
} finally {
  await db.jobLease.deleteMany({ where: { name: "personal-prefix-dns-reconcile" } });
  await db.personalPrefixDnsTask.deleteMany({ where: { prefix: { in: made.prefixes } } });
  await db.personalPrefix.deleteMany({ where: { prefix: { in: made.prefixes } } });
  await db.appRoute.deleteMany({ where: { application: { ownerId: { in: made.users } } } });
  await db.application.deleteMany({ where: { ownerId: { in: made.users } } });
  await db.user.deleteMany({ where: { id: { in: made.users } } });
  await db.$disconnect();
}
