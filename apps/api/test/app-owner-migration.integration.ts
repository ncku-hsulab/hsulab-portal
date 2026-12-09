import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import type { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createDb } from "../src/lib/db.ts";

// Migration 202612080300_app_owner_required on a database as it was before it: a copy of the
// migrated test database, with the owner triggers and constraint put back to the earlier shape,
// some apps seeded, and then the migration file itself run. Run against the dedicated local/CI
// test database, never the application database.
const source = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(source.host) || !/^\/portal_[a-z0-9_]+_test$/.test(source.pathname))
  throw new Error("Use a dedicated local container test database");

const suffix = randomUUID().slice(0, 8);
const scratchName = `portal_owner_migration_${suffix.replace(/-/g, "")}_test`;
const scratch = new URL(source.href);
scratch.pathname = `/${scratchName}`;
const maintenance = new URL(source.href);
maintenance.pathname = "/postgres";
const prefix = `mig-${suffix}`;
const migration = readFileSync(
  new URL(
    "../../../prisma/migrations/202612080300_app_owner_required/migration.sql",
    import.meta.url,
  ),
  "utf8",
);

const admin = new pg.Client({ connectionString: maintenance.href });
await admin.connect();
await admin.query(`CREATE DATABASE ${scratchName} TEMPLATE ${source.pathname.slice(1)}`);
const client = new pg.Client({ connectionString: scratch.href });
await client.connect();
const notices: string[] = [];
// `notice` is emitted by the pg client (an EventEmitter) but not declared in @types/pg.
(client as unknown as EventEmitter).on("notice", (notice: { message?: string }) =>
  notices.push(notice.message ?? ""),
);
const db = createDb(scratch.href);

try {
  // Back to the state before the migration: no owner triggers, and at most one owner per app.
  await client.query(`
    DROP TRIGGER IF EXISTS "app_route_sso_owner" ON "AppRoute";
    DROP TRIGGER IF EXISTS "application_owner_pair" ON "Application";
    DROP TRIGGER IF EXISTS "application_owner_fallback" ON "Application";
    DROP FUNCTION IF EXISTS "app_route_sso_owner"();
    DROP FUNCTION IF EXISTS "application_owner_pair"();
    DROP FUNCTION IF EXISTS "application_owner_fallback"();
    ALTER TABLE "Application" DROP CONSTRAINT "Application_one_owner";
    ALTER TABLE "Application" ADD CONSTRAINT "Application_one_owner"
      CHECK (num_nonnulls("ownerId", "ownerRoleId") <= 1);
  `);

  const person = await db.user.create({
    data: {
      username: `${prefix}-owner`,
      email: `${prefix}-owner@lab.example`,
      displayName: "owner",
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    },
  });
  const team = await db.role.create({ data: { key: `team:${suffix}`, label: prefix, team: true } });
  const app = (slug: string, type: "FORWARD_AUTH" | "OIDC", fields = {}) =>
    db.application.create({
      data: {
        slug: `${prefix}-${slug}`,
        name: slug,
        category: "工具",
        type,
        url: "https://mig.example.org/",
        ...(type === "OIDC" ? { oidcClientId: `${prefix}-${slug}-client` } : {}),
        ...fields,
      },
    });
  const pair = async (route: string, sso: string, label: string) => {
    const routeApp = await app(`${route}-route`, "FORWARD_AUTH", {});
    const ssoApp = await app(`${sso}-sso`, "OIDC", {});
    await db.appRoute.create({
      data: {
        hostnameLabel: `${prefix}-${label}`,
        applicationId: routeApp.id,
        ssoApplicationId: ssoApp.id,
        upstreamScheme: "https",
        upstreamHost: "10.70.1.10",
        upstreamPort: 8006,
      },
    });
    return { routeApp, ssoApp };
  };

  // Route app with no owner, sign-in app owned by a person: the route takes the person.
  const grafana = await pair("grafana", "grafana", "grafana");
  await db.application.update({
    where: { id: grafana.ssoApp.id },
    data: { ownerId: person.id },
  });
  // Both owned, by different owners: left as they are, with a notice.
  const differing = await pair("pbs", "pbs", "pbs");
  await db.application.update({
    where: { id: differing.routeApp.id },
    data: { ownerRoleId: team.id },
  });
  await db.application.update({
    where: { id: differing.ssoApp.id },
    data: { ownerId: person.id },
  });
  // Agreeing pair: nothing changes.
  const agreeing = await pair("pve", "pve", "pve");
  await db.application.update({
    where: { id: agreeing.routeApp.id },
    data: { ownerId: person.id },
  });
  await db.application.update({
    where: { id: agreeing.ssoApp.id },
    data: { ownerId: person.id },
  });
  // An app with no route and no owner: the admin role takes it.
  const plain = await app("plain", "FORWARD_AUTH", {});

  await client.query(migration);

  const owners = async (id: string) =>
    db.application.findUniqueOrThrow({
      where: { id },
      select: { ownerId: true, ownerRoleId: true },
    });
  assert.deepEqual(await owners(grafana.routeApp.id), { ownerId: person.id, ownerRoleId: null });
  assert.deepEqual(await owners(grafana.ssoApp.id), { ownerId: person.id, ownerRoleId: null });
  assert.deepEqual(await owners(differing.routeApp.id), { ownerId: null, ownerRoleId: team.id });
  assert.deepEqual(await owners(differing.ssoApp.id), { ownerId: person.id, ownerRoleId: null });
  assert.ok(
    notices.some(
      (message) =>
        message.includes(`${prefix}-pbs-route`) &&
        message.includes(`${prefix}-pbs-sso`) &&
        message.includes("left unchanged"),
    ),
    `a notice names the differing pair: ${notices.join(" | ")}`,
  );
  assert.ok(
    !notices.some((message) => message.includes(`${prefix}-pve-route`)),
    "agreeing pairs get no notice",
  );
  assert.deepEqual(await owners(agreeing.routeApp.id), { ownerId: person.id, ownerRoleId: null });
  const adminRole = await db.role.findUniqueOrThrow({ where: { key: "admin" } });
  assert.deepEqual(await owners(plain.id), { ownerId: null, ownerRoleId: adminRole.id });

  // The migration restores the exactly-one rule and the owner triggers.
  await assert.rejects(
    client.query(`UPDATE "Application" SET "ownerId" = $1, "ownerRoleId" = $2 WHERE "id" = $3`, [
      person.id,
      team.id,
      plain.id,
    ]),
  );
  await db.application.update({
    where: { id: plain.id },
    data: { ownerRoleId: null, ownerId: null },
  });
  assert.deepEqual(await owners(plain.id), { ownerId: null, ownerRoleId: adminRole.id });
  console.log("app owner migration (route pairs, notices, admin fallback): ok");
} finally {
  await db.$disconnect();
  await client.end();
  await admin.query(`DROP DATABASE IF EXISTS ${scratchName}`);
  await admin.end();
}
