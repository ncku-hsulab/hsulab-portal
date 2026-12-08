// Decides whether a release's pending Prisma migrations can run while the previous
// release keeps serving (expand-only), or need the stopped-writer maintenance flow.
// Runs inside the release image (WORKDIR has prisma/migrations) as a short Job the
// receiver starts before any change; it prints one "PLAN online" or "PLAN downtime …"
// line and exits 0. Both images ship Bun, whose SQL client reads _prisma_migrations.
// Portal images also print a "GATEWAY ok" or "GATEWAY hold …" line: whether every online
// gateway agent runs the release this one needs (gatewayGate below).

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
/** Agents before v0.1.85 do not report a release; see apps/api/.../agent-release.ts. */
const SILENT_READING_RELEASE = "v0.1.84";

/** The release an agent runs, reported or inferred; the same rule as agent-release.ts. */
export function agentRelease(report) {
  if (report.agentVersion) return report.agentVersion;
  const reading =
    report.accessGeneration !== null &&
    report.accessGeneration !== undefined &&
    !/\baccess_state_/.test(report.lastError ?? "");
  return reading ? SILENT_READING_RELEASE : null;
}

const parseRelease = (version) => {
  const match = /^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(version);
  return match ? match.slice(1).map(Number) : null;
};

/** Whether the agent runs `minimum` or newer; the same rule as agent-release.ts. */
export function agentCurrent(report, minimum) {
  const release = agentRelease(report);
  const have = release ? parseRelease(release) : null;
  const need = parseRelease(minimum);
  if (!have || !need) return false;
  for (let index = 0; index < 3; index++)
    if (have[index] !== need[index]) return have[index] > need[index];
  return true;
}

/**
 * Whether every online gateway agent runs the release this Portal release needs. Prints one
 * "GATEWAY ok" or "GATEWAY hold …" line; the receiver changes nothing on a hold.
 */
export function gatewayGate(minimum, reports, now = Date.now()) {
  const behind = reports
    .filter((report) => now - new Date(report.lastSeenAt).getTime() < AGENT_ONLINE_MS)
    .filter((report) => !agentCurrent(report, minimum))
    .map((report) => ({ agentId: report.agentId, agentVersion: agentRelease(report) }));
  const line = behind.length
    ? `GATEWAY hold agent ${minimum}: ${behind
        .map((agent) => `${agent.agentId} (${agent.agentVersion ?? "unknown"})`)
        .join("; ")}`
    : "GATEWAY ok";
  return { line, behind };
}

async function gatewayCheck(db) {
  const { readFile } = await import("node:fs/promises");
  let minimum;
  try {
    minimum = JSON.parse(
      await readFile("apps/api/gateway-agent-minimum.json", "utf8"),
    ).agentVersion;
  } catch {
    return; // An image without the file (the website) has no gateway to wait for.
  }
  if (!parseRelease(String(minimum))) return console.log("GATEWAY hold minimum file unreadable");
  const [{ table }] =
    await db`SELECT to_regclass('public."GatewayAgentReport"') IS NOT NULL AS "table"`;
  if (!table) return console.log("GATEWAY ok"); // A fresh database: no agent has reported.
  // Prisma's DateTime is `timestamp(3)` without a time zone, holding UTC; read raw, the client
  // parses it in the process's zone (in +08:00 every agent looks eight hours old). Every such
  // column a script reads goes through AT TIME ZONE 'UTC' (a timestamptz, parsed exactly).
  const reports = await db`SELECT "agentId", ("lastSeenAt" AT TIME ZONE 'UTC') AS "lastSeenAt",
    "accessGeneration", "lastError", "agentVersion" FROM "GatewayAgentReport"`;
  const { line, behind } = gatewayGate(minimum, reports);
  console.log(line);
  const version = process.env.HSULAB_RELEASE ?? "";
  if (!behind.length || !/^v\d+\.\d+\.\d+$/.test(version)) return;
  const agents = JSON.stringify(behind);
  try {
    // Portal tells administrators once (release-holds.ts); a retry adds nothing.
    await db`INSERT INTO "GatewayReleaseHold" ("version", "requiredAgentVersion", "agents")
      VALUES (${version}, ${minimum}, ${agents}::text::jsonb)
      ON CONFLICT ("version") DO NOTHING`;
  } catch {
    try {
      // Before 202612060004 the table names the format instead (the running Portal reads it).
      await db`INSERT INTO "GatewayReleaseHold" ("version", "requiredFormat", "agents")
        VALUES (${version}, 2, ${agents}::text::jsonb)
        ON CONFLICT ("version") DO NOTHING`;
    } catch {
      // No table at all: the receiver's log is the record.
    }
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
