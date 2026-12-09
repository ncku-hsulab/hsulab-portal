import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import {
  ADMIN_ROSTER_TYPE,
  AdminRosterNotLoadedError,
  administratorWhere,
  isAdministrator,
  reachesWatermark,
  setAdminRosterState,
  type AdminRosterState,
  type RosterView,
} from "../src/lib/admin-roster.ts";
import { effectiveRoles } from "../src/lib/security.ts";
import {
  parseRosterEnvelope,
  planRosterVersions,
  rosterHashOf,
  type ParsedRosterVersion,
  type StoredRosterVersion,
} from "../src/features/connect-bridge/admin-roster.ts";

// The roster protocol (hsulab-connect-protocol/pkg/policy/roster.go): a payload is base64url of the
// document's bytes, RosterHash is base64url(SHA-256) of those bytes, and a later version names it.

const ids = Array.from({ length: 4 }, () => randomUUID()).sort();
const [alice, bob, carol, dave] = ids as [string, string, string, string];
const at = (value: string) => new Date(value);

function payloadOf(doc: Record<string, unknown>): Buffer {
  return Buffer.from(JSON.stringify(doc), "utf8");
}

function envelopeOf(doc: Record<string, unknown>, bytes = payloadOf(doc)) {
  return {
    payload: bytes.toString("base64url"),
    signatures: [{ type: "webauthn", keyId: `sha256:${"0".repeat(64)}` }],
  };
}

function rosterDoc(
  version: number,
  admins: string[],
  prevHash: string,
  issuedAt = "2026-12-09T10:00:00Z",
) {
  return {
    type: ADMIN_ROSTER_TYPE,
    version,
    prevHash,
    admins: admins.map((userId) => ({ userId, chainRootKeyId: `sha256:${"1".repeat(64)}` })),
    revokedSigners: [],
    issuedAt,
  };
}

/** A valid version as Portal receives it: envelope in, parsed facts out. */
function version(
  n: number,
  admins: string[],
  prev: ParsedRosterVersion | null,
  issuedAt?: string,
): ParsedRosterVersion {
  const doc = rosterDoc(n, admins, prev?.hash ?? "", issuedAt);
  const parsed = parseRosterEnvelope(envelopeOf(doc));
  assert.ok(parsed, `version ${n} should parse`);
  return parsed;
}

const view = (userIds: string[], version = 1): RosterView => ({
  version,
  hash: "h",
  issuedAt: at("2026-12-09T10:00:00Z"),
  admins: userIds.map((userId) => ({ userId, chainRootKeyId: `sha256:${"1".repeat(64)}` })),
  userIds: new Set(userIds),
  revokedSigners: [],
});
const verified = (userIds: string[], version = 1): AdminRosterState => ({
  status: "verified",
  roster: view(userIds, version),
});
const LEGACY: AdminRosterState = { status: "legacy" };
const FAILED: AdminRosterState = { status: "failed", reason: "head_mismatch" };

test("a process that has not loaded the roster refuses to answer who is an administrator", () => {
  const person = { id: alice, kind: "PERSON", status: "ACTIVE" };
  assert.throws(
    () => isAdministrator(person, ["admin"], { status: "unloaded" }),
    AdminRosterNotLoadedError,
  );
  assert.throws(() => administratorWhere({ status: "unloaded" }), AdminRosterNotLoadedError);
});

test("legacy (no genesis set): the admin role decides, never for an automation account", () => {
  const person = { id: alice, kind: "PERSON", status: "ACTIVE" };
  assert.equal(isAdministrator(person, ["admin"], LEGACY), true);
  assert.equal(isAdministrator(person, ["member"], LEGACY), false);
  assert.equal(
    isAdministrator({ id: alice, kind: "AUTOMATION", status: "ACTIVE" }, ["admin"], LEGACY),
    false,
  );
});

test("failed (a stored chain does not verify): nobody is an administrator, not even by role", () => {
  const person = { id: alice, kind: "PERSON", status: "ACTIVE" };
  assert.equal(isAdministrator(person, ["admin"], FAILED), false);
  assert.equal(isAdministrator(person, [], FAILED), false);
});

test("verified: the latest roster names the administrators; stored role rows are ignored", () => {
  const current = verified([alice, bob]);
  assert.equal(isAdministrator({ id: alice, kind: "PERSON", status: "ACTIVE" }, [], current), true);
  // A stored admin role on someone the roster does not name grants nothing.
  assert.equal(
    isAdministrator({ id: carol, kind: "PERSON", status: "ACTIVE" }, ["admin"], current),
    false,
  );
  // A named administrator who is disabled is not one until re-enabled.
  assert.equal(
    isAdministrator({ id: alice, kind: "PERSON", status: "DISABLED" }, ["admin"], current),
    false,
  );
  // Automation accounts are never administrators, even when named.
  assert.equal(
    isAdministrator({ id: alice, kind: "AUTOMATION", status: "ACTIVE" }, [], current),
    false,
  );
});

test("administratorWhere matches the rule in each state", () => {
  assert.deepEqual(administratorWhere(LEGACY), {
    kind: "PERSON",
    roles: { some: { role: { key: "admin" } } },
  });
  assert.deepEqual(administratorWhere(FAILED), { id: { in: [] } });
  assert.deepEqual(administratorWhere(verified([alice])), {
    kind: "PERSON",
    status: "ACTIVE",
    id: { in: [alice] },
  });
});

test("effectiveRoles: the derived admin key replaces stored rows, other roles stay", () => {
  const person = { id: alice, kind: "PERSON", status: "ACTIVE" };
  const current = verified([alice]);
  assert.deepEqual(effectiveRoles(person, ["member", "admin"], current), ["member", "admin"]);
  assert.deepEqual(effectiveRoles({ ...person, id: bob }, ["member", "admin"], current), [
    "member",
  ]);
  assert.deepEqual(effectiveRoles(person, ["member", "admin"], LEGACY), ["member", "admin"]);
  // The process state is the default source.
  setAdminRosterState(current);
  try {
    assert.deepEqual(effectiveRoles({ ...person, id: bob }, ["admin"]), []);
    assert.deepEqual(effectiveRoles(person, ["admin"]), ["admin"]);
  } finally {
    setAdminRosterState({ status: "legacy" });
  }
});

test("a genesis parses; its hash is base64url(SHA-256) of the payload bytes", () => {
  const bytes = payloadOf(rosterDoc(1, [alice, bob], ""));
  const parsed = parseRosterEnvelope(envelopeOf(rosterDoc(1, [alice, bob], ""), bytes));
  assert.ok(parsed);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.prevHash, "");
  assert.equal(parsed.hash, createHash("sha256").update(bytes).digest("base64url"));
  assert.equal(parsed.hash, rosterHashOf(bytes));
  assert.deepEqual(parsed.admins, [alice, bob]);
  assert.equal(parsed.issuedAt.toISOString(), "2026-12-09T10:00:00.000Z");
});

test("the envelope keeps unknown fields as received (signatures and chains are Connect's to check)", () => {
  const envelope = { ...envelopeOf(rosterDoc(1, [alice], "")), chains: [{ any: 1 }], future: true };
  const parsed = parseRosterEnvelope(envelope);
  assert.ok(parsed);
  assert.deepEqual(parsed.envelope, envelope);
});

test("malformed roster documents are refused", () => {
  const good = rosterDoc(1, [alice, bob], "");
  const refused = (doc: Record<string, unknown>) => parseRosterEnvelope(envelopeOf(doc)) === null;
  assert.equal(refused({ ...good, type: "hsulab.machine-policy/1" }), true, "wrong type");
  assert.equal(refused({ ...good, admins: [bob, alice] }), true, "not sorted");
  assert.equal(refused({ ...good, admins: [alice, alice] }), true, "duplicate");
  assert.equal(refused({ ...good, admins: [] }), true, "no admins");
  assert.equal(refused({ ...good, extra: 1 }), true, "unknown field");
  assert.equal(refused({ ...good, issuedAt: "2026-12-09T10:00:00.5Z" }), true, "sub-second");
  assert.equal(refused({ ...good, version: 0 }), true, "version below 1");
  assert.equal(refused({ ...good, prevHash: "x" }), true, "genesis with prevHash");
  assert.equal(refused(rosterDoc(2, [alice], "")), true, "later version without prevHash");
  assert.equal(refused(rosterDoc(2, [alice], "short")), true, "prevHash of the wrong shape");
  assert.equal(
    parseRosterEnvelope({ payload: "not base64!", signatures: [{ type: "a", keyId: "b" }] }),
    null,
  );
  assert.equal(parseRosterEnvelope({ payload: "AAAA", signatures: [] }), null, "no signatures");
});

test("the chain plan: genesis, then contiguous versions, idempotent resends", () => {
  const g = version(1, [alice, bob], null);
  const v2 = version(2, [alice, bob, carol], g, "2026-12-09T11:00:00Z");
  const plan = planRosterVersions([], [v2, g]);
  assert.ok(plan.ok);
  assert.deepEqual(
    plan.store.map((item) => item.version),
    [1, 2],
    "the batch is taken in version order",
  );
  const stored: StoredRosterVersion[] = [g].map((item) => ({
    version: item.version,
    hash: item.hash,
    issuedAt: item.issuedAt,
  }));
  const again = planRosterVersions(stored, [g]);
  assert.ok(again.ok);
  assert.equal(again.store.length, 0, "a version already stored is accepted and not stored twice");
});

test("the chain plan refuses a conflicting version, a broken chain, a gap or an earlier date", () => {
  const g = version(1, [alice], null);
  const stored: StoredRosterVersion[] = [
    { version: g.version, hash: g.hash, issuedAt: g.issuedAt },
  ];
  // The same number with other content.
  const other = version(1, [bob], null);
  assert.deepEqual(planRosterVersions(stored, [other]), {
    ok: false,
    refusal: "roster_version_conflict",
    version: 1,
  });
  // A version that does not continue from the stored one.
  const forked = version(2, [alice], version(1, [alice, bob], null));
  assert.deepEqual(planRosterVersions(stored, [forked]), {
    ok: false,
    refusal: "roster_chain_conflict",
    version: 2,
  });
  // A version after a gap.
  const v2 = version(2, [alice, bob], g);
  const v3 = version(3, [alice, bob], v2);
  assert.deepEqual(planRosterVersions(stored, [v3]), {
    ok: false,
    refusal: "roster_version_gap",
    version: 3,
  });
  // A version dated before the previous one.
  const early = version(2, [alice, bob], g, "2026-12-08T09:00:00Z");
  const dated: StoredRosterVersion[] = [
    { version: g.version, hash: g.hash, issuedAt: at("2026-12-09T10:00:00Z") },
  ];
  assert.deepEqual(planRosterVersions(dated, [early]), {
    ok: false,
    refusal: "roster_issued_before_previous",
    version: 2,
  });
});

test("the chain plan refuses a batch that names one version twice with different content", () => {
  const g = version(1, [alice], null);
  const other = version(1, [bob], null);
  assert.deepEqual(planRosterVersions([], [g, other]), {
    ok: false,
    refusal: "roster_version_conflict",
    version: 1,
  });
});

test("v0.9.0: revokedSigners is required (it may be empty) and sorted by keyId, unique", () => {
  const withoutField = rosterDoc(1, [alice], "");
  delete (withoutField as { revokedSigners?: unknown }).revokedSigners;
  assert.equal(parseRosterEnvelope(envelopeOf(withoutField)), null);

  const signer = (keyId: string) => ({
    userId: alice,
    keyId,
    revokedAtChainSeq: 2,
    revokedAtHeadHash: "A".repeat(43),
  });
  const sorted = {
    ...rosterDoc(2, [alice], "A".repeat(43)),
    revokedSigners: [signer("sha256:aa"), signer("sha256:bb")],
  };
  assert.ok(parseRosterEnvelope(envelopeOf(sorted)), "sorted entries parse");
  const unsorted = { ...sorted, revokedSigners: [signer("sha256:bb"), signer("sha256:aa")] };
  assert.equal(parseRosterEnvelope(envelopeOf(unsorted)), null);
  const duplicate = { ...sorted, revokedSigners: [signer("sha256:aa"), signer("sha256:aa")] };
  assert.equal(parseRosterEnvelope(envelopeOf(duplicate)), null);
});

test("the watermark: a chain must reach the watermark and agree with it at its version", () => {
  const rows = [
    { version: 1, hash: "h1" },
    { version: 2, hash: "h2" },
    { version: 3, hash: "h3" },
  ];
  assert.equal(
    reachesWatermark(rows, { version: 3, hash: "h3" }),
    true,
    "the head is the watermark",
  );
  assert.equal(
    reachesWatermark(rows, { version: 2, hash: "h2" }),
    true,
    "a longer chain reaches it",
  );
  assert.equal(
    reachesWatermark(rows, { version: 4, hash: "h4" }),
    false,
    "a shorter chain is a rollback",
  );
  assert.equal(
    reachesWatermark(rows, { version: 2, hash: "other" }),
    false,
    "a different hash is a rollback",
  );
  assert.equal(
    reachesWatermark([], { version: 1, hash: "h1" }),
    false,
    "an empty chain is a rollback",
  );
});
