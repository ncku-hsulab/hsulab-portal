import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";

/**
 * db-roles.sql against a real PostgreSQL (CI_DATABASE_BASE, a superuser URL without a database):
 * a database whose runtime role owns everything, as production did, is split into a schema owner
 * and a DML-only runtime role. Run by check-receive.mjs, whose migration Job uses the owner.
 *
 * With `connect`, the runtime role has its own name (Connect's is `connect`, set through
 * hsulab.app_role as db-roles.sh connect does) and keeps its role settings, and the guard is a
 * Connect-style TRUNCATE trigger.
 */
export async function checkDbRoles(base, { connect: connectNaming = false } = {}) {
  const suffix = `${process.pid}_${Date.now().toString(36)}${connectNaming ? "_c" : ""}`;
  const db = `hsulab_dbroles_check_${suffix}`;
  const app = connectNaming ? `${db}_connect` : `${db}_app`;
  const owner = `${db}_owner`;
  const other = `${db}_other`;
  const url = (database, user, password) => {
    const value = new URL(`${base}/${database}`);
    if (user) {
      value.username = user;
      value.password = password;
    }
    return value.toString();
  };
  const connect = async (database, user, password) => {
    const client = new pg.Client({ connectionString: url(database, user, password) });
    await client.connect();
    return client;
  };
  const refused = async (client, sql, code) => {
    await assert.rejects(client.query(sql), (error) => error.code === code, sql);
  };
  const admin = await connect("postgres");
  try {
    for (const role of [app, other])
      await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD 'check-only'`);
    if (connectNaming) {
      // As connect-db-bootstrap.sh leaves the role.
      await admin.query(`ALTER ROLE ${app} CONNECTION LIMIT 20`);
      await admin.query(`ALTER ROLE ${app} SET statement_timeout = '5s'`);
    }
    await admin.query(`CREATE DATABASE ${db} OWNER ${app}`);
    // Before: the runtime role owns the tables, a guard trigger and a sequence.
    const before = await connect(db, app, "check-only");
    await before.query(`
      CREATE TABLE audit (id serial PRIMARY KEY, note text NOT NULL);
      CREATE FUNCTION audit_guard() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'audit rows are append-only'; END $$;
      CREATE TRIGGER audit_guard BEFORE UPDATE ON audit FOR EACH ROW EXECUTE FUNCTION audit_guard();
      CREATE TABLE item (id serial PRIMARY KEY, name text NOT NULL);
      CREATE FUNCTION no_truncate() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'truncate is refused'; END $$;
      CREATE TRIGGER item_no_truncate BEFORE TRUNCATE ON item EXECUTE FUNCTION no_truncate();
      INSERT INTO audit (note) VALUES ('before');`);
    await before.end();

    const split = await connect(db);
    if (connectNaming) await split.query(`SET hsulab.app_role = '${app}'`);
    const sql = readFileSync(new URL("./db-roles.sql", import.meta.url), "utf8");
    await split.query(sql);
    await split.query(sql); // idempotent
    await split.query(`ALTER ROLE ${owner} PASSWORD 'check-only'`);
    const owners = await split.query(
      `SELECT DISTINCT pg_get_userbyid(relowner) AS role FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'`,
    );
    assert.deepEqual(
      owners.rows.map((row) => row.role),
      [owner],
    );
    const dba = await split.query(
      "SELECT pg_get_userbyid(datdba) AS role FROM pg_database WHERE datname = current_database()",
    );
    assert.equal(dba.rows[0].role, owner);
    await split.end();

    // The runtime role: data, yes; schema, no.
    const runtime = await connect(db, app, "check-only");
    await runtime.query("INSERT INTO item (name) VALUES ('a')");
    await runtime.query("UPDATE item SET name = 'b'");
    assert.equal((await runtime.query("SELECT count(*)::int AS n FROM item")).rows[0].n, 1);
    await runtime.query("DELETE FROM item");
    await runtime.query("INSERT INTO audit (note) VALUES ('after')");
    await refused(runtime, "UPDATE audit SET note = 'x'", "P0001"); // the trigger still fires
    await refused(runtime, "ALTER TABLE audit DISABLE TRIGGER audit_guard", "42501");
    await refused(runtime, "DROP TRIGGER audit_guard ON audit", "42501");
    await refused(runtime, "DROP TABLE audit", "42501");
    await refused(runtime, "TRUNCATE audit", "42501");
    await refused(runtime, "ALTER TABLE item DISABLE TRIGGER item_no_truncate", "42501");
    await refused(runtime, "DROP FUNCTION no_truncate() CASCADE", "42501");
    await refused(runtime, "CREATE TABLE extra (id int)", "42501");
    await refused(runtime, "CREATE SCHEMA extra", "42501");
    await refused(
      runtime,
      "CREATE OR REPLACE FUNCTION audit_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$",
      "42501",
    );
    await refused(runtime, `SET ROLE ${owner}`, "42501");
    await runtime.query("CREATE TEMP TABLE scratch (id int)");
    if (connectNaming) {
      // The split keeps the runtime role's own limits.
      assert.equal((await runtime.query("SHOW statement_timeout")).rows[0].statement_timeout, "5s");
      const limit = await runtime.query("SELECT rolconnlimit FROM pg_roles WHERE rolname = current_user");
      assert.equal(limit.rows[0].rolconnlimit, 20);
    }
    await runtime.end();

    // The owner migrates; what it creates later is usable, not alterable, by the runtime role.
    const migration = await connect(db, owner, "check-only");
    await migration.query("CREATE TABLE later (id serial PRIMARY KEY, name text)");
    await migration.end();
    const later = await connect(db, app, "check-only");
    await later.query("INSERT INTO later (name) VALUES ('x')");
    await refused(later, "ALTER TABLE later ADD COLUMN y int", "42501");
    await later.end();

    // Any other role (Connect's, Umami's) cannot open this database.
    await assert.rejects(connect(db, other, "check-only"), (error) => error.code === "42501");
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    for (const role of [app, owner, other]) await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.end();
  }
  console.log(
    `Database roles verified${connectNaming ? " (Connect naming)" : ""}: the schema owner migrates, the runtime role has DML only.`,
  );
}

if (import.meta.main) {
  if (!process.env.CI_DATABASE_BASE) throw new Error("Set CI_DATABASE_BASE (a superuser URL)");
  await checkDbRoles(process.env.CI_DATABASE_BASE);
  await checkDbRoles(process.env.CI_DATABASE_BASE, { connect: true });
}
