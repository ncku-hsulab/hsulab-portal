import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRouteChanges } from "../src/features/app-routes/route-changes.ts";
import { ensurePrefix } from "../src/features/app-routes/personal-prefix.ts";
import { normalizeInput, type RawInput } from "../src/features/app-routes/store.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { input as routeInput, env as harnessEnv } from "./app-route-harness.ts";

// Personal prefixes against the database: the first prefix, a change that moves routes, the
// refusals, a reserved prefix kept after the member is deleted, and the route-zone check.
// Run against the dedicated local/CI test container only.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host) || !/^\/portal_[a-z0-9_]+_test$/.test(databaseUrl.pathname))
  throw new Error("Use a dedicated local container test database");

const db = createDb(databaseUrl.href);
const config = readConfig({
  ...harnessEnv,
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5173",
} as NodeJS.ProcessEnv);
const changes = createRouteChanges(db, config);
const tag = randomUUID().slice(0, 8);
const made = { users: [] as string[], prefixes: [] as string[] };

async function person(name: string) {
  const user = await db.user.create({
    data: {
      username: `${name}-${tag}`,
      email: `${name}-${tag}@test.invalid`,
      displayName: name,
      status: "ACTIVE",
    },
    select: { id: true, username: true },
  });
  made.users.push(user.id);
  return user;
}

async function memberRoute(ownerId: string, namespace: string, label: string) {
  const application = await db.application.create({
    data: {
      slug: `pp-${tag}-${label}-${randomUUID().slice(0, 6)}`,
      name: label,
      category: "test",
      type: "BOOKMARK",
      url: "https://example.test/",
      owner: { connect: { id: ownerId } },
    },
  });
  return db.appRoute.create({
    data: {
      hostnameLabel: label,
      zone: "MEMBER",
      namespace,
      ingress: "WAN",
      upstreamScheme: "http",
      upstreamHost: "10.71.0.5",
      upstreamPort: 80,
      applicationId: application.id,
      revision: 1,
    },
  });
}

await db.upstreamNetwork.upsert({
  where: { cidr: "10.71.0.0/16" },
  create: { cidr: "10.71.0.0/16", label: "test" },
  update: {},
});

try {
  // 1. First need creates the default from the username; it stays put afterwards.
  const alice = await person(`alice${tag.slice(0, 4)}`);
  const first = await ensurePrefix(db, alice.id);
  assert.equal(first, alice.username.toLowerCase());
  made.prefixes.push(first);
  assert.equal(await ensurePrefix(db, alice.id), first);

  // 2. A member's change moves every MEMBER route under the old prefix, releases it, and records
  // one change; the revisions move; a route handed to someone else moves too.
  const bob = await person(`bob${tag.slice(0, 4)}`);
  const handedOn = await person(`hand${tag.slice(0, 4)}`);
  const home = await ensurePrefix(db, bob.id);
  made.prefixes.push(home);
  const wiki = await memberRoute(bob.id, home, `wiki${tag.slice(0, 4)}`);
  const notes = await memberRoute(handedOn.id, home, `notes${tag.slice(0, 4)}`);
  const target = `new-${tag}`;
  made.prefixes.push(target);
  const moved = await changes.movePrefix({ id: bob.id, source: "WEB" }, bob.id, target);
  assert.equal(moved.ok, true, JSON.stringify(moved));
  if (!moved.ok) throw new Error("unreachable");
  assert.equal(moved.from, home);
  assert.equal(moved.to, target);
  assert.deepEqual(moved.moved.map((item) => item.id).sort(), [wiki.id, notes.id].sort());
  assert.ok(moved.moved.every((item) => item.newHostname.endsWith(`.${target}.apps.hsulab.test`)));
  assert.notEqual(moved.receipt.change, null);
  const after = await db.appRoute.findUniqueOrThrow({ where: { id: wiki.id } });
  assert.equal(after.namespace, target);
  assert.equal(after.revision, 2);
  assert.equal(await db.personalPrefix.findUnique({ where: { prefix: home } }), null);
  const row = await db.personalPrefix.findUniqueOrThrow({ where: { prefix: target } });
  assert.equal(row.userId, bob.id);
  const revision = await db.appRouteRevision.findFirst({
    where: { routeId: wiki.id, revision: 2 },
  });
  assert.deepEqual(revision?.changed, ["namespace"]);
  const audit = await db.auditEvent.findFirst({
    where: {
      action: "personal_prefix.change",
      targetId: bob.id,
      detail: { path: ["to"], equals: target },
    },
  });
  assert.ok(audit, "personal_prefix.change is audited");
  // The old prefix's name is released: nothing carries it now.
  assert.equal(await db.appRoute.count({ where: { zone: "MEMBER", namespace: home } }), 0);

  // 3. Refusals change nothing.
  const refused = async (to: string) => {
    const result = await changes.movePrefix({ id: bob.id, source: "WEB" }, bob.id, to);
    assert.equal(result.ok, false, to);
    return result.ok ? "" : result.kind === "invalid" ? result.problem : result.kind;
  };
  assert.equal(await refused("www"), "prefix_reserved");
  assert.equal(await refused("-bad"), "prefix_invalid");
  assert.equal(await refused(`bad_${tag}`), "prefix_invalid");
  // Someone else's prefix is taken.
  assert.equal(await refused(first), "prefix_taken");
  // A LAB route's label.
  const lab = `lab-${tag}`;
  const labRoute = await memberRoute(alice.id, "", lab);
  await db.appRoute.update({ where: { id: labRoute.id }, data: { zone: "LAB", namespace: "" } });
  assert.equal(await refused(lab), "prefix_is_lab_label");
  // An unchanged prefix is a no-op success.
  const same = await changes.movePrefix({ id: bob.id, source: "WEB" }, bob.id, target);
  assert.equal(same.ok && same.moved.length, 0);

  // 4. A LAB route cannot take a member's prefix as its label.
  const created = await changes.create(
    { id: alice.id, source: "WEB", admin: true },
    normalizeInput({
      ...routeInput,
      access: "PUBLIC",
      zone: "LAB",
      hostnameLabel: target,
      ingress: "WAN",
      category: "test",
    } as RawInput)!,
  );
  assert.equal(created.ok, false);
  if (!created.ok) assert.equal(created.kind === "invalid" && created.problem, "label_is_prefix");

  // 5. A deleted member's prefix stays reserved (userId NULL); only an administrator releases it.
  const gone = await person(`gone${tag.slice(0, 4)}`);
  const gonePrefix = await ensurePrefix(db, gone.id);
  made.prefixes.push(gonePrefix);
  await db.user.delete({ where: { id: gone.id } });
  const reserved = await db.personalPrefix.findUniqueOrThrow({ where: { prefix: gonePrefix } });
  assert.equal(reserved.userId, null);
  const released = await changes.releaseReserved(
    { id: alice.id, source: "WEB", admin: true },
    gonePrefix,
  );
  assert.equal(released.ok, true);
  assert.equal(await db.personalPrefix.findUnique({ where: { prefix: gonePrefix } }), null);
  // The member's own released name is free again, and a reserved one cannot be released by
  // this path while a member holds it.
  const again = await changes.releaseReserved({ id: alice.id, source: "WEB", admin: true }, first);
  assert.equal(again.ok, false);
  console.log("personal prefix service: ok");
} finally {
  // Routes first (an application's owner is one of the test users, and a route blocks its app).
  await db.appRoute.deleteMany({ where: { application: { ownerId: { in: made.users } } } });
  await db.application.deleteMany({ where: { ownerId: { in: made.users } } });
  await db.personalPrefixDnsTask.deleteMany({ where: { prefix: { in: made.prefixes } } });
  await db.personalPrefix.deleteMany({ where: { prefix: { in: made.prefixes } } });
  await db.user.deleteMany({ where: { id: { in: made.users } } });
  await db.$disconnect();
}
