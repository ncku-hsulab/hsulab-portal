// The planner for device-key revocations from Connect (features/connect-bridge/revocations.ts): each key
// keeps its lowest chain position, a key never changes user, and nothing is planned when nothing is lower.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  planRevocations,
  revocationsBodySchema,
  revocationItemSchema,
  type RevocationItem,
} from "../src/features/connect-bridge/revocations.ts";

const alice = randomUUID();
const bob = randomUUID();
const envelope = { payload: "p", signatures: [{ type: "webauthn", keyId: "sha256:k" }] };
const item = (userId: string, keyId: string, chainSeq: number, headHash = "h"): RevocationItem => ({
  userId,
  keyId,
  chainSeq,
  headHash,
  envelope,
});

const written = (...args: Parameters<typeof planRevocations>) =>
  planRevocations(...args).map((row) => [row.userId, row.keyId, row.chainSeq, row.headHash]);

test("each member's key keeps its lowest position, whatever the order", () => {
  const stored = [{ keyId: "sha256:a", userId: alice, chainSeq: 3 }];
  const incoming = [item(alice, "sha256:a", 3), item(alice, "sha256:a", 5)];
  assert.deepEqual(written(stored, incoming), [], "not lower than the stored one");
  const lower = [
    item(alice, "sha256:a", 2, "two"),
    item(alice, "sha256:a", 1, "one"),
    item(alice, "sha256:a", 2, "two"),
  ];
  assert.deepEqual(written(stored, lower), [[alice, "sha256:a", 1, "one"]]);
  assert.deepEqual(written([], [item(bob, "sha256:b", 2)]), [[bob, "sha256:b", 2, "h"]]);
});

test("another member's revocation of the same key never holds a member's own one back", () => {
  const key = "sha256:a";
  const stored = [{ keyId: key, userId: bob, chainSeq: 1 }];
  assert.deepEqual(written(stored, [item(alice, key, 3)]), [[alice, key, 3, "h"]]);
  const both = written([], [item(bob, key, 1), item(alice, key, 3)]);
  assert.deepEqual(
    both.sort(),
    [
      [alice, key, 3, "h"],
      [bob, key, 1, "h"],
    ].sort(),
  );
});

test("the body must name a user, a key, a position of at least 1, a head hash and its envelope", () => {
  const good = { userId: alice, keyId: "sha256:a", chainSeq: 1, headHash: "h", envelope: { p: 1 } };
  assert.ok(revocationItemSchema.safeParse(good).success);
  // H-4 / round 3: an unsigned entry is refused, and so is the dropped `reason` field.
  const { envelope: _unsigned, ...unsigned } = good;
  assert.equal(revocationItemSchema.safeParse(unsigned).success, false, "envelope is required");
  assert.equal(revocationItemSchema.safeParse({ ...good, reason: "x" }).success, false);
  assert.equal(revocationItemSchema.safeParse({ ...good, chainSeq: 0 }).success, false);
  assert.equal(revocationItemSchema.safeParse({ ...good, userId: "not-a-uuid" }).success, false);
  assert.equal(
    revocationItemSchema.safeParse({ ...good, extra: 1 }).success,
    false,
    "unknown fields are refused",
  );
});

test("an empty full set is accepted: Connect sends the chain roots only after this batch", () => {
  assert.equal(revocationsBodySchema.safeParse({ revocations: [] }).success, true);
  assert.equal(revocationsBodySchema.safeParse({}).success, false);
  assert.deepEqual(planRevocations([], []), []);
});
