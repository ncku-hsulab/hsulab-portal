// Security review H5: every append-only or monotonic table refuses TRUNCATE, as it refuses UPDATE and DELETE.
// A TRUNCATE skips the row triggers, so each table needs its own BEFORE TRUNCATE statement trigger; this check
// reads the catalog for it (a database built some other way would fail here) and then runs a real TRUNCATE.
import assert from "node:assert/strict";
import { createDb } from "../src/lib/db.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const url = new URL(databaseUrl);
if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
  throw new Error("This integration check runs only against a local database");
const db = createDb(databaseUrl);

const guarded = [
  "AdminRosterVersion",
  "AdminRosterWatermark",
  "ConnectKeyRevocation",
  "ConnectChainRoot",
];
// pg_trigger.tgtype: BEFORE is bit 1 (value 2), TRUNCATE is bit 5 (value 32), FOR EACH ROW is bit 0 (value 1, unset here).
const TRUNCATE_BEFORE_STATEMENT = 32 | 2;

try {
  const triggers = await db.$queryRaw<{ table: string; name: string; type: number }[]>`
    SELECT c.relname AS "table", t.tgname AS "name", t.tgtype::int AS "type"
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal`;
  for (const table of guarded) {
    const guard = triggers.find(
      (row) =>
        row.table === table &&
        (row.type & TRUNCATE_BEFORE_STATEMENT) === TRUNCATE_BEFORE_STATEMENT &&
        (row.type & 1) === 0,
    );
    assert.ok(guard, `${table} has a BEFORE TRUNCATE statement trigger (${guard?.name ?? "none"})`);
    await assert.rejects(
      db.$executeRawUnsafe(`TRUNCATE "${table}"`),
      /append-only|is kept|only moves up|only moves down/,
      `TRUNCATE "${table}" is refused`,
    );
  }
  console.log("truncate guards integration: ok");
} finally {
  await db.$disconnect();
}
