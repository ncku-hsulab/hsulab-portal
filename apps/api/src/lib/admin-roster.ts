import type { ChangeSource } from "./change-listener.ts";
import type { Db } from "./db.ts";

/**
 * Who is an administrator (2026-12-09 approved: the signed roster is the one source of truth).
 *
 * Before the genesis roster exists, a person is an administrator when they hold the `admin` role,
 * as before. Once a roster version is stored, a person is an administrator only when they are
 * named in the latest version, are an ACTIVE PERSON account, and the stored `admin` role rows
 * are ignored. Automation accounts are never administrators.
 *
 * `isAdministrator` is the single rule. Everything that asks "is this person an administrator?"
 * goes through it: the session's effective roles (`effectiveRoles` in lib/security.ts, which the
 * route guards, the P6 `admin` claim and the app access checks read), the Connect directory and
 * the realtime audience. The roster the sync callers see is the in-process snapshot below, which
 * every replica refreshes when the directory generation moves (the roster arrives in the same
 * transaction as a bump of ConnectDirectoryState.generation).
 */

export const ADMIN_ROSTER_TYPE = "hsulab.admin-roster/1";

/** What the rule needs of a roster: the latest version's administrators (user IDs). */
export type RosterView = {
  version: number;
  hash: string;
  issuedAt: Date;
  userIds: ReadonlySet<string>;
};

/** The fields of a person the rule reads. `status` is ACTIVE only for a usable account. */
export type RosterPerson = { id: string; kind: string; status: string };

export function isAdministrator(
  person: RosterPerson,
  roleKeys: readonly string[],
  roster: RosterView | null,
): boolean {
  if (person.kind === "AUTOMATION") return false;
  if (!roster) return roleKeys.includes("admin");
  return person.kind === "PERSON" && person.status === "ACTIVE" && roster.userIds.has(person.id);
}

/** The administrators a roster payload names (base64url of its canonical bytes). */
export function rosterPayloadAdmins(payload: string): string[] {
  const doc = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    admins?: { userId?: unknown }[];
  };
  return (doc.admins ?? []).flatMap((admin) =>
    typeof admin.userId === "string" ? [admin.userId] : [],
  );
}

/** The latest stored version as the rule sees it, or null before the genesis. */
export async function readLatestRoster(
  db: Pick<Db, "adminRosterVersion">,
): Promise<RosterView | null> {
  const row = await db.adminRosterVersion.findFirst({
    orderBy: { version: "desc" },
    select: { version: true, hash: true, issuedAt: true, envelope: true },
  });
  if (!row) return null;
  const envelope = row.envelope as { payload: string };
  return {
    version: row.version,
    hash: row.hash,
    issuedAt: row.issuedAt,
    userIds: new Set(rosterPayloadAdmins(envelope.payload)),
  };
}

let snapshot: RosterView | null = null;

/** The in-process roster the synchronous callers use. Null before the genesis (or before load). */
export function activeRoster(): RosterView | null {
  return snapshot;
}

/** Reads the latest version into the snapshot now (after this process stored one). */
export async function reloadActiveRoster(db: Pick<Db, "adminRosterVersion">): Promise<void> {
  snapshot = await readLatestRoster(db);
}

/** For tests and for the watcher; production code reads the database through the watcher. */
export function setActiveRoster(view: RosterView | null): void {
  snapshot = view;
}

/**
 * Keeps the snapshot current: loads it now (the server waits for this before it listens), then
 * again whenever the directory generation moves on `topic` and every `fallbackMs` as a safety net
 * (a notification can be missed while the LISTEN connection is down). Reads that finish out of
 * order keep the newest. Returns a stop function.
 */
export async function watchActiveRoster(
  db: Pick<Db, "adminRosterVersion">,
  options: { changes?: ChangeSource; topic: string; fallbackMs?: number },
): Promise<() => void> {
  let latest = 0;
  const refresh = async () => {
    const mine = ++latest;
    const view = await readLatestRoster(db);
    if (mine === latest) snapshot = view;
  };
  const report = (error: unknown) => console.error("admin roster refresh failed", error);
  await refresh();
  const unsubscribe = options.changes?.subscribe(options.topic, () => {
    refresh().catch(report);
  });
  const timer = setInterval(() => {
    refresh().catch(report);
  }, options.fallbackMs ?? 30_000);
  timer.unref();
  return () => {
    unsubscribe?.();
    clearInterval(timer);
  };
}
