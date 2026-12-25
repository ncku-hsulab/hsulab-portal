import assert from "node:assert/strict";
import test from "node:test";
import { boundPasskeys, passkeyKeyIds } from "../src/features/connect-bridge/bound-passkeys.ts";
import { passkeyKeyId } from "../src/features/connect-bridge/device-link.ts";
import { trustAnchorKeyIds } from "../src/features/connect-bridge/trust-anchors.ts";
import type { Db } from "../src/lib/db.ts";

const hex = (value: string) => new Uint8Array(Buffer.from(value, "hex"));
/** {1: 2 (EC2), 3: -7 (ES256), -1: 1, -2: x, -3: y}: can sign for Connect. */
const signing = (x: string) => hex(`a5010203262001215820${x.repeat(32)}225820${x.repeat(32)}`);
/** {1: 7, 3: -48 (ML-DSA-44)}: signs in, cannot root a chain. */
const notSigning = hex("a2010703382f");

type Retired = { userId: string; publicKey: Uint8Array; revokedBy: string | null };

/**
 * A stand-in for the Prisma queries: it returns the rows the database would return (status,
 * recovery and key filters are applied by the database itself), and the code under test does the
 * rest. `retired`: removed Passkeys that are chain roots, and whose revocation names them.
 */
function fakeDb(
  rows: { id: string; roles: string[]; passkeys: Uint8Array[] }[],
  retired: Retired[] = [],
): Db {
  return {
    connectChainRoot: {
      findMany: async () =>
        retired.map(({ userId, publicKey }) => ({
          userId,
          rootKeyId: passkeyKeyId(publicKey),
          retiredPublicKey: publicKey,
        })),
    },
    connectKeyRevocation: {
      findMany: async () =>
        retired
          .filter((root) => root.revokedBy)
          .map((root) => ({ keyId: passkeyKeyId(root.publicKey), userId: root.revokedBy })),
    },
    user: {
      findMany: async () =>
        rows.map((row) => ({
          id: row.id,
          roles: row.roles.map((key) => ({ role: { key } })),
          passkeys: row.passkeys.map((publicKey) => ({ publicKey: Buffer.from(publicKey) })),
        })),
    },
  } as unknown as Db;
}

const owner = "11111111-1111-4111-8111-111111111111";
const admin = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";
const ownerKey = signing("aa");
const adminKey = signing("bb");
const otherKey = signing("cc");

test("trust anchors: the user's signing passkeys only, without admins", async () => {
  const db = fakeDb([
    { id: owner, roles: ["member"], passkeys: [ownerKey, notSigning] },
    { id: admin, roles: ["admin"], passkeys: [adminKey] },
  ]);
  const ids = await trustAnchorKeyIds(db, owner, false);
  assert.deepEqual(ids, [passkeyKeyId(ownerKey)]);
});

test("trust anchors: admins=1 adds every current administrator, not other members", async () => {
  const db = fakeDb([
    { id: owner, roles: ["member"], passkeys: [ownerKey] },
    { id: admin, roles: ["admin", "member"], passkeys: [adminKey] },
    { id: other, roles: ["member"], passkeys: [otherKey] },
  ]);
  const ids = await trustAnchorKeyIds(db, owner, true);
  assert.deepEqual(ids, [passkeyKeyId(ownerKey), passkeyKeyId(adminKey)].sort());
});

test("trust anchors: an unknown user (no rows) gives an empty list", async () => {
  assert.deepEqual(await trustAnchorKeyIds(fakeDb([]), owner, false), []);
  assert.deepEqual(await trustAnchorKeyIds(fakeDb([]), owner, true), []);
});

test("trust anchors: an owner who is also an administrator is listed once", async () => {
  const db = fakeDb([{ id: owner, roles: ["admin"], passkeys: [ownerKey, ownerKey] }]);
  assert.deepEqual(await trustAnchorKeyIds(db, owner, true), [passkeyKeyId(ownerKey)]);
});

test("a removed chain root binds its member while that member revoked it, and only then", async () => {
  const member = { id: owner, roles: ["member"], passkeys: [ownerKey, notSigning, ownerKey] };
  const removed = signing("dd");
  const anchors = (revokedBy: string | null) =>
    trustAnchorKeyIds(
      fakeDb([member], [{ userId: owner, publicKey: removed, revokedBy }]),
      owner,
      false,
    );
  assert.deepEqual(await anchors(owner), [ownerKey, removed].map(passkeyKeyId).sort());
  assert.deepEqual(await anchors(null), [passkeyKeyId(ownerKey)], "removed, not revoked");
  assert.deepEqual(await anchors(other), [passkeyKeyId(ownerKey)], "revoked by someone else");
});

test("bound passkeys: per member, only those that can sign; their key IDs are unique and sorted", async () => {
  const members = [
    { id: owner, passkeys: [{ publicKey: ownerKey }, { publicKey: notSigning }] },
    { id: admin, passkeys: [] },
  ];
  const bound = await boundPasskeys(fakeDb([]), members);
  assert.deepEqual(bound.get(owner), [ownerKey]);
  assert.deepEqual(bound.get(admin), []);
  assert.deepEqual(
    passkeyKeyIds([adminKey, ownerKey, adminKey]),
    [ownerKey, adminKey].map(passkeyKeyId).sort(),
  );
});
