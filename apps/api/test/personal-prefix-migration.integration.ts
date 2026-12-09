import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";

// The personal-prefix migration (202612090100) on a database that has every earlier migration and
// some legacy members and routes: the backfill keeps every live MEMBER address and reserves the
// namespaces nobody holds. Run against the dedicated local/CI test container only.
const source = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(source.host)) throw new Error("Use a dedicated local container test database");

const scratchName = `portal_pp_backfill_${randomUUID().replace(/-/g, "").slice(0, 12)}_test`;
const maintenance = new URL(source.href);
maintenance.pathname = "/postgres";
const scratch = new URL(source.href);
scratch.pathname = `/${scratchName}`;

const migrations = new URL("../../../prisma/migrations/", import.meta.url);
const folders = readdirSync(migrations, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const mine = "202612090100_personal_prefix";
assert.ok(folders.includes(mine));
const before = folders.filter((name) => name < mine);
const sql = (name: string) => readFileSync(new URL(`${name}/migration.sql`, migrations), "utf8");

const admin = new pg.Client({ connectionString: maintenance.href });
await admin.connect();
await admin.query(`CREATE DATABASE ${scratchName}`);
const client = new pg.Client({ connectionString: scratch.href });
await client.connect();

try {
  for (const name of before) await client.query(sql(name));

  const owner = (username: string) => ({ id: randomUUID(), username });
  const alice = owner("alice");
  const bob = owner("Bob.Smith");
  const carol = owner("carol");
  const dave = owner("carol.x");
  const erin = owner("docs");
  for (const person of [alice, bob, carol, dave, erin])
    await client.query(
      `INSERT INTO "User" ("id", "username", "email", "displayName", "updatedAt")
       VALUES ($1, $2, $3, $2, now())`,
      [person.id, person.username, `${person.username}-${person.id}@test.invalid`],
    );

  const route = async (owner: string, namespace: string, label: string, zone = "MEMBER") => {
    const applicationId = randomUUID();
    await client.query(
      `INSERT INTO "Application" ("id", "slug", "name", "category", "type", "url", "ownerId", "updatedAt")
       VALUES ($1, $2, $3, 'test', 'BOOKMARK', 'https://example.test/', $4, now())`,
      [applicationId, `s-${applicationId.slice(0, 8)}`, label, owner],
    );
    await client.query(
      `INSERT INTO "AppRoute" ("id", "hostnameLabel", "zone", "namespace", "upstreamScheme", "upstreamHost", "upstreamPort", "applicationId", "updatedAt")
       VALUES ($1, $2, $3::"AppRouteZone", $4, 'http', '10.71.0.5', 80, $5, now())`,
      [randomUUID(), label, zone, namespace, applicationId],
    );
  };
  // Bob's routes use `bobby` (his username is `bob.smith`): his prefix is the namespace they use.
  await route(bob.id, "bobby", "wiki");
  await route(bob.id, "bobby", "notes");
  await route(alice.id, "alice", "tools");
  // A namespace no user is named after (Alice's route under `gone`): reserved, not hers.
  await route(alice.id, "gone", "old");
  // LAB label `docs` exists: Erin's default (`docs`) collides and gets `-2`.
  await route(alice.id, "", "docs", "LAB");

  for (const statement of [sql(mine)]) await client.query(statement);

  const rows = (
    await client.query(
      `SELECT p."prefix", p."userId", u."username"
     FROM "PersonalPrefix" p LEFT JOIN "User" u ON u."id" = p."userId"
     ORDER BY p."prefix"`,
    )
  ).rows as { prefix: string; userId: string | null; username: string | null }[];
  const byPrefix = new Map(rows.map((row) => [row.prefix, row]));

  // Alice's username is her namespace: she keeps it.
  assert.equal(byPrefix.get("alice")?.userId, alice.id);
  // Bob's routes use `bobby`, the most used namespace of his routes: he keeps that.
  assert.equal(byPrefix.get("bobby")?.userId, bob.id);
  // Carol: no routes, her username is free.
  assert.equal(byPrefix.get("carol")?.userId, carol.id);
  // Dave's username `carol.x` normalizes to `carol-x`.
  assert.equal(byPrefix.get("carol-x")?.userId, dave.id);
  // Erin's username collides with the LAB label `docs`: `docs-2`.
  assert.equal(byPrefix.get("docs-2")?.userId, erin.id);
  assert.equal(byPrefix.has("docs"), false);
  // No user holds `gone`, so it stays reserved.
  assert.equal(byPrefix.get("gone")?.userId, null);
  // Every existing member namespace is now a prefix.
  for (const namespace of ["alice", "bobby", "gone"]) assert.ok(byPrefix.has(namespace));

  // The helper functions are removed again.
  const leftover = await client.query(
    `SELECT proname FROM pg_proc WHERE proname LIKE '_personal_prefix_%'`,
  );
  assert.equal(leftover.rowCount, 0);
  console.log("personal prefix backfill: ok");
} finally {
  await client.end();
  await admin.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`);
  await admin.end();
}
