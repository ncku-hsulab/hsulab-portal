import type { Prisma } from "../generated/prisma/client.ts";
import type { ChangeSource } from "./change-listener.ts";
import type { Db } from "./db.ts";
import {
  verifyRosterChain,
  type RevokedSigner,
  type RosterVerifier,
} from "./admin-roster-chain.ts";
import { ADMIN_ROSTER_GENESIS } from "./admin-roster-genesis.ts";
import { passkeyCanSign } from "../features/connect-bridge/device-link.ts";

/**
 * Who is an administrator (2026-12-09 approved: the signed roster is the one source of truth).
 *
 * `ADMIN_ROSTER_GENESIS` is the hash of the genesis version Connect signed. While it is empty
 * (before the release that sets it), the roster rows are stored and shown, but a person is an
 * administrator by the `admin` role, as before. Once it is set, administrators come only from the
 * latest version of a chain that verifies from that genesis (the protocol's Go verifier, run as
 * WASI: apps/api/wasm). A stored chain that does not verify gives no administrators, and the
 * stored `admin` role rows are never read. Automation accounts are never administrators.
 *
 * Every process that asks the rule must load the state first (`watchActiveRoster`, before it serves
 * or works). Until then the state is `unloaded`, and the rule throws instead of guessing.
 */

export { ADMIN_ROSTER_GENESIS } from "./admin-roster-genesis.ts";

export const ADMIN_ROSTER_TYPE = "hsulab.admin-roster/1";

export type RosterAdmin = { userId: string; chainRootKeyId: string };

/** The latest verified version, as the rule and the passkey checks read it. */
export type RosterView = {
  version: number;
  hash: string;
  issuedAt: Date;
  admins: RosterAdmin[];
  userIds: ReadonlySet<string>;
  /** Every signer the head version revokes (cumulative, protocol v0.9.0). */
  revokedSigners: RevokedSigner[];
};

export type AdminRosterState =
  | { status: "unloaded" }
  | { status: "legacy" }
  | { status: "verified"; roster: RosterView }
  | { status: "failed"; reason: string };

export class AdminRosterNotLoadedError extends Error {
  constructor() {
    super(
      "admin roster not loaded: the process must load it before it asks who is an administrator",
    );
    this.name = "AdminRosterNotLoadedError";
  }
}

/** The fields of a person the rule reads. `status` is ACTIVE only for a usable account. */
export type RosterPerson = { id: string; kind: string; status: string };

export function isAdministrator(
  person: RosterPerson,
  roleKeys: readonly string[],
  state: AdminRosterState,
): boolean {
  if (state.status === "unloaded") throw new AdminRosterNotLoadedError();
  if (person.kind === "AUTOMATION") return false;
  switch (state.status) {
    case "legacy":
      return roleKeys.includes("admin");
    case "failed":
      return false;
    case "verified":
      return (
        person.kind === "PERSON" &&
        person.status === "ACTIVE" &&
        state.roster.userIds.has(person.id)
      );
  }
}

/**
 * The one database filter for "the administrators", for every query that lists or counts them.
 * It applies the same rule as `isAdministrator` (same state, same person kinds).
 */
export function administratorWhere(state: AdminRosterState): Prisma.UserWhereInput {
  if (state.status === "unloaded") throw new AdminRosterNotLoadedError();
  if (state.status === "legacy") {
    return { kind: "PERSON", roles: { some: { role: { key: "admin" } } } };
  }
  if (state.status === "failed") return { id: { in: [] } };
  return {
    kind: "PERSON",
    status: "ACTIVE",
    id: { in: [...state.roster.userIds] },
  };
}

let snapshot: AdminRosterState = { status: "unloaded" };
let anchorInUse: RosterAnchor | null = null;

/** The state the synchronous callers read. `unloaded` until a process has loaded the roster. */
export function adminRosterState(): AdminRosterState {
  return snapshot;
}

/** For tests only: production code reads the database through `watchActiveRoster`. */
export function setAdminRosterState(state: AdminRosterState): void {
  snapshot = state;
}

/** The anchor the chain is verified against: the genesis, and the Portal origin the signers used. */
export type RosterAnchor = { genesis: string; rpId: string; origins: string[] };

/**
 * Loads the state from the database. Legacy while no genesis is set. Otherwise see
 * `rosterStateFrom`.
 */
export async function loadAdminRosterState(
  db: Pick<Db, "adminRosterVersion" | "adminRosterWatermark">,
  anchor: RosterAnchor,
  verify: RosterVerifier = verifyRosterChain,
): Promise<AdminRosterState> {
  if (anchor.genesis === "") return { status: "legacy" };
  const rows = await db.adminRosterVersion.findMany({
    orderBy: { version: "asc" },
    select: { version: true, hash: true, issuedAt: true, envelope: true },
  });
  const watermark = await db.adminRosterWatermark.findUnique({ where: { id: 1 } });
  return rosterStateFrom(rows, watermark, anchor, verify);
}

/**
 * The roster state of rows and a watermark that were read together (one transaction, or the same
 * snapshot). The stored chain must verify from the genesis, end at the stored head, and reach the high
 * watermark: a chain shorter than the watermark, or one whose hash at the watermark version differs,
 * is a rollback and fails (no administrators). Pure over its inputs apart from the verifier.
 */
export async function rosterStateFrom(
  rows: readonly {
    version: number;
    hash: string;
    issuedAt: Date;
    envelope: unknown;
  }[],
  watermark: { version: number; hash: string } | null,
  anchor: RosterAnchor,
  verify: RosterVerifier = verifyRosterChain,
): Promise<AdminRosterState> {
  if (anchor.genesis === "") return { status: "legacy" };
  if (rows.length === 0) return { status: "failed", reason: "no_roster" };
  let result;
  try {
    result = await verify({
      genesisHash: anchor.genesis,
      versions: rows.map((row) => row.envelope),
      rpId: anchor.rpId,
      origins: anchor.origins,
    });
  } catch {
    return { status: "failed", reason: "verifier_unavailable" };
  }
  if (!result.ok) return { status: "failed", reason: result.code };
  const head = rows[rows.length - 1]!;
  if (result.version !== head.version || result.hash !== head.hash) {
    return { status: "failed", reason: "head_mismatch" };
  }
  if (watermark && watermark.version > 0 && !reachesWatermark(rows, watermark)) {
    return { status: "failed", reason: "rollback" };
  }
  return {
    status: "verified",
    roster: {
      version: head.version,
      hash: head.hash,
      issuedAt: head.issuedAt,
      admins: result.admins,
      userIds: new Set(result.admins.map((admin) => admin.userId)),
      revokedSigners: result.revokedSigners,
    },
  };
}

/**
 * Whether the stored chain is at least the high watermark and agrees with it at the watermark's
 * version. Rows are contiguous from 1 and the head was verified, so a shorter chain has no row there.
 */
export function reachesWatermark(
  rows: readonly { version: number; hash: string }[],
  watermark: { version: number; hash: string },
): boolean {
  const head = rows.at(-1);
  if (!head || head.version < watermark.version) return false;
  const atWatermark = rows.find((row) => row.version === watermark.version);
  return atWatermark?.hash === watermark.hash;
}

/**
 * Keeps the snapshot current: loads it now (the process waits for this before it serves), then again
 * whenever the directory generation moves on `topic` and every `fallbackMs` as a safety net (a
 * notification can be missed while the LISTEN connection is down). Reads that finish out of order
 * keep the newest. A failed state is logged. Returns a stop function.
 */
export async function watchActiveRoster(
  db: Pick<Db, "adminRosterVersion" | "adminRosterWatermark">,
  options: {
    anchor: RosterAnchor;
    changes?: ChangeSource;
    topic: string;
    fallbackMs?: number;
    verify?: RosterVerifier;
  },
): Promise<() => void> {
  const anchor = options.anchor;
  anchorInUse = anchor;
  let latest = 0;
  const refresh = async () => {
    const mine = ++latest;
    const state = await loadAdminRosterState(db, anchor, options.verify);
    if (mine === latest) setSnapshot(state);
  };
  await refresh();
  const unsubscribe = options.changes?.subscribe(options.topic, () => {
    refresh().catch((error: unknown) => console.error("admin roster refresh failed", error));
  });
  const timer = setInterval(() => {
    refresh().catch((error: unknown) => console.error("admin roster refresh failed", error));
  }, options.fallbackMs ?? 30_000);
  timer.unref();
  return () => {
    unsubscribe?.();
    clearInterval(timer);
  };
}

/** The anchor this process verifies against (set by `watchActiveRoster`). */
export function currentRosterAnchor(): RosterAnchor {
  if (!anchorInUse) throw new AdminRosterNotLoadedError();
  return anchorInUse;
}

/** Re-reads and re-verifies the roster into the snapshot now (after this process stored versions). */
export async function reloadAdminRoster(
  db: Pick<Db, "adminRosterVersion" | "adminRosterWatermark">,
  verify: RosterVerifier = verifyRosterChain,
): Promise<AdminRosterState> {
  setSnapshot(await loadAdminRosterState(db, currentRosterAnchor(), verify));
  return snapshot;
}

/** Every path that changes the snapshot goes through here, so a failed state is always logged. */
function setSnapshot(state: AdminRosterState): void {
  if (state.status === "failed" && state.reason === "rollback") {
    console.error(
      "ERROR admin roster rollback: the stored chain is behind the accepted high watermark or disagrees with it; no administrators until it is repaired",
    );
  } else if (state.status === "failed") {
    console.error(`admin roster failed to verify (${state.reason}): no administrators until fixed`);
  }
  snapshot = state;
}

/** The anchor for this deployment: the code constant, and the Portal origin's hostname as the passkey RP. */
export function rosterAnchor(publicOrigin: string): RosterAnchor {
  // An empty origin is fine while no genesis is set (legacy needs no verification). With a genesis
  // set and no origin, the chain cannot verify, so the state fails closed.
  const url = publicOrigin ? new URL(publicOrigin) : null;
  return {
    genesis: ADMIN_ROSTER_GENESIS,
    rpId: url?.hostname ?? "",
    origins: url ? [url.origin] : [],
  };
}

/**
 * Whether taking `id` out of the administrators (disable, forced MFA recovery, deletion) would leave
 * no other active administrator who can sign a roster change with a Passkey. The caller has checked
 * that `id` is an administrator by the rule. Only a verified roster has signers to keep.
 */
export async function noOtherSigningAdmin(
  db: Pick<Db, "user">,
  state: AdminRosterState,
  id: string,
): Promise<boolean> {
  if (state.status !== "verified") return false;
  const others = await db.user.findMany({
    where: {
      AND: [administratorWhere(state), { mfaRecoveryRequired: false }, { id: { not: id } }],
    },
    select: { passkeys: { select: { publicKey: true } } },
  });
  return !others.some((other) =>
    other.passkeys.some((row) => passkeyCanSign(new Uint8Array(row.publicKey))),
  );
}
