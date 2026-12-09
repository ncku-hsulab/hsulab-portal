// The last usable administrator (2026-12-09 approved): taking an administrator out (disable, forced MFA
// recovery, deletion) is refused when no other active administrator can sign a roster change.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { noOtherSigningAdmin, setAdminRosterState } from "../src/lib/admin-roster.ts";
import type { Db } from "../src/lib/db.ts";

const target = randomUUID();
const other = randomUUID();
const verified = {
  status: "verified" as const,
  roster: {
    version: 1,
    hash: "h",
    issuedAt: new Date("2026-12-09T10:00:00Z"),
    admins: [target, other].map((userId) => ({ userId, chainRootKeyId: "root" })),
    userIds: new Set([target, other]),
    revokedSigners: [],
  },
};

/** A fake for `db.user.findMany`: the candidates the query would return, with their passkeys. */
function fakeDb(candidates: { passkeys: { publicKey: Buffer }[] }[]) {
  const calls: unknown[] = [];
  return {
    db: {
      user: {
        findMany: async (args: unknown) => {
          calls.push(args);
          return candidates;
        },
      },
    } as unknown as Pick<Db, "user">,
    calls,
  };
}

test("no other administrator who can sign: the change is refused (the person is the last one)", async () => {
  const { db, calls } = fakeDb([]);
  assert.equal(await noOtherSigningAdmin(db, verified, target), true);
  // The candidates are the roster's active administrators, other than the person.
  const where = (calls[0] as { where: { AND: unknown[] } }).where.AND;
  assert.deepEqual(where[2], { id: { not: target } });
});

test("a passkey that cannot sign does not count as another signer", async () => {
  // The other candidate has only a non-signing key, so the change would leave no signer: refused.
  const { db } = fakeDb([{ passkeys: [{ publicKey: Buffer.from([1, 2, 3]) }] }]);
  assert.equal(await noOtherSigningAdmin(db, verified, target), true);
});

test("without a verified roster there is no signer to keep: the guard does not apply here", async () => {
  const { db } = fakeDb([]);
  assert.equal(await noOtherSigningAdmin(db, { status: "legacy" }, target), false);
  assert.equal(
    await noOtherSigningAdmin(db, { status: "failed", reason: "head_mismatch" }, target),
    false,
  );
});

test("the state the guard reads is the process state after a test sets it", async () => {
  setAdminRosterState(verified);
  try {
    const { db } = fakeDb([]);
    assert.equal(await noOtherSigningAdmin(db, verified, target), true);
  } finally {
    setAdminRosterState({ status: "legacy" });
  }
});
