// Decides whether a release's pending Prisma migrations can run while the previous
// release keeps serving (expand-only), or need the stopped-writer maintenance flow.
// Runs inside the release image (WORKDIR has prisma/migrations) as a short Job the
// receiver starts before any change; it prints one "PLAN online" or "PLAN downtime …"
// line and exits 0. Both images ship Bun, whose SQL client reads _prisma_migrations.

/** Statements the running (previous) release may break on. */
const unsafe = [
  [/\bDROP\s+(TABLE|COLUMN|TYPE|SCHEMA|VIEW|FUNCTION)\b/i, "drops something the old release uses"],
  [/\bRENAME\b/i, "renames something the old release uses"],
  [
    /\bALTER\s+COLUMN\b[^;]*\b(SET\s+NOT\s+NULL|TYPE|SET\s+DATA\s+TYPE)\b/i,
    "tightens or retypes a column",
  ],
  [
    /\bADD\s+COLUMN\b[^;,]*\bNOT\s+NULL\b(?![^;,]*\bDEFAULT\b)/i,
    "adds a required column without a default",
  ],
  [/\b(TRUNCATE|DELETE\s+FROM)\b/i, "removes rows"],
];

/** Why this migration needs downtime, or null when it only adds. */
export function classify(sql) {
  if (/--\s*hsulab:requires-downtime\b/i.test(sql)) return "marked requires-downtime";
  if (/--\s*hsulab:online-safe\b/i.test(sql)) return null;
  const code = sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [pattern, reason] of unsafe) if (pattern.test(code)) return reason;
  return null;
}

export function plan(pending) {
  const reasons = pending.flatMap(({ name, sql }) => {
    const reason = classify(sql);
    return reason ? [`${name}: ${reason}`] : [];
  });
  return reasons.length ? `PLAN downtime ${reasons.join("; ")}` : "PLAN online";
}

async function main() {
  const { readdir, readFile } = await import("node:fs/promises");
  const { SQL } = await import("bun");
  const dirs = (await readdir("prisma/migrations", { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const db = new SQL(process.env.DATABASE_URL);
  let applied = new Set();
  try {
    const rows = await db`SELECT migration_name FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    applied = new Set(rows.map((row) => row.migration_name));
  } catch {
    // No history table (a fresh database): everything is pending; stop writers to be safe.
    console.log("PLAN downtime no migration history");
    return;
  } finally {
    await db.close();
  }
  const pending = [];
  for (const name of dirs.filter((dir) => !applied.has(dir)))
    pending.push({ name, sql: await readFile(`prisma/migrations/${name}/migration.sql`, "utf8") });
  console.log(plan(pending));
}

if (process.env.HSULAB_PLAN === "run") await main();
