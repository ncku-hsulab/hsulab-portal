// Decides whether a release's pending Prisma migrations can run while the previous
// release keeps serving (expand-only), or need the stopped-writer maintenance flow.
// Runs inside the release image (WORKDIR has prisma/migrations) as a short Job the
// receiver starts before any change; it prints one "PLAN online" or "PLAN downtime …"
// line and exits 0. Both images ship Bun, whose SQL client reads _prisma_migrations.
// Portal images also print a "GATEWAY ok" or "GATEWAY hold …" line: whether every online
// gateway agent reads the access-state format the release needs (gatewayGate below).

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

/** Online: reported within the last two minutes (as on the 應用路由 page). */
const AGENT_ONLINE_MS = 120_000;
/** Every Portal since v0.1.84 sends only format 2 (see apps/api/.../agent-formats.ts). */
const SENT_BEFORE_REPORTING = 2;

/** The access-state formats an agent reads; the same rule as agent-formats.ts. */
export function agentFormats(report) {
  if (report.accessFormats?.length) return [...report.accessFormats];
  const reading =
    report.accessGeneration !== null &&
    report.accessGeneration !== undefined &&
    !/\baccess_state_/.test(report.lastError ?? "");
  return reading ? [SENT_BEFORE_REPORTING] : [1];
}

/**
 * Whether every online gateway agent reads the access format the release needs. Prints one
 * "GATEWAY ok" or "GATEWAY hold …" line; the receiver changes nothing on a hold.
 */
export function gatewayGate(required, reports, now = Date.now()) {
  const behind = reports
    .filter((report) => now - new Date(report.lastSeenAt).getTime() < AGENT_ONLINE_MS)
    .map((report) => ({
      agentId: report.agentId,
      agentVersion: report.agentVersion ?? null,
      formats: agentFormats(report),
    }))
    .filter((agent) => !agent.formats.includes(required));
  const line = behind.length
    ? `GATEWAY hold format ${required}: ${behind
        .map(
          (agent) =>
            `${agent.agentId} (${agent.agentVersion ?? "unknown"}, reads ${agent.formats.join(",")})`,
        )
        .join("; ")}`
    : "GATEWAY ok";
  return { line, behind };
}

async function gatewayCheck(db) {
  const { readFile } = await import("node:fs/promises");
  let required;
  try {
    required = JSON.parse(
      await readFile("apps/api/gateway-access-format.json", "utf8"),
    ).accessFormat;
  } catch {
    return; // An image without the file (the website) has no gateway to wait for.
  }
  if (!Number.isInteger(required)) return console.log("GATEWAY hold format file unreadable");
  const [{ table }] =
    await db`SELECT to_regclass('public."GatewayAgentReport"') IS NOT NULL AS "table"`;
  if (!table) return console.log("GATEWAY ok"); // A fresh database: no agent has reported.
  let reports;
  try {
    reports = await db`SELECT "agentId", "lastSeenAt", "accessGeneration", "lastError",
      "agentVersion", "accessFormats" FROM "GatewayAgentReport"`;
  } catch {
    // Before this release's migration the columns do not exist: no agent has reported yet.
    reports = await db`SELECT "agentId", "lastSeenAt", "accessGeneration", "lastError"
      FROM "GatewayAgentReport"`;
  }
  const { line, behind } = gatewayGate(required, reports);
  console.log(line);
  const version = process.env.HSULAB_RELEASE ?? "";
  if (!behind.length || !/^v\d+\.\d+\.\d+$/.test(version)) return;
  try {
    // Portal tells administrators once (release-holds.ts); a retry adds nothing.
    await db`INSERT INTO "GatewayReleaseHold" ("version", "requiredFormat", "agents")
      VALUES (${version}, ${required}, ${JSON.stringify(behind)}::text::jsonb)
      ON CONFLICT ("version") DO NOTHING`;
  } catch {
    // Before this release's migration there is no table: the receiver's log is the record.
  }
}

async function main() {
  const { readdir, readFile } = await import("node:fs/promises");
  const { SQL } = await import("bun");
  const dirs = (await readdir("prisma/migrations", { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const db = new SQL(process.env.DATABASE_URL);
  try {
    await gatewayCheck(db);
  } catch {
    console.log("GATEWAY hold gateway reports unreadable");
  }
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
