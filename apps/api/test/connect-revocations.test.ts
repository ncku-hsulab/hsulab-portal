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

test("a new key is written; a higher or equal position for a stored key is not", () => {
  const stored = [{ keyId: "sha256:a", userId: alice, chainSeq: 3 }];
  const plan = planRevocations(stored, [
    item(alice, "sha256:a", 3),
    item(alice, "sha256:a", 5),
    item(bob, "sha256:b", 2),
  ]);
  assert.deepEqual(
    plan.writes.map((w) => [w.keyId, w.chainSeq]),
    [["sha256:b", 2]],
  );
  assert.deepEqual(plan.refused, []);
});

test("a lower position for a stored key is written (the lowest is kept)", () => {
  const stored = [{ keyId: "sha256:a", userId: alice, chainSeq: 5 }];
  const plan = planRevocations(stored, [item(alice, "sha256:a", 2, "lower")]);
  assert.deepEqual(
    plan.writes.map((w) => [w.chainSeq, w.headHash]),
    [[2, "lower"]],
  );
});

test("within one batch the lowest position per key wins", () => {
  const plan = planRevocations([], [item(alice, "sha256:a", 4), item(alice, "sha256:a", 1)]);
  assert.deepEqual(
    plan.writes.map((w) => w.chainSeq),
    [1],
  );
});

test("a key that names another user refuses that entry only, the rest is stored", () => {
  const stored = [{ keyId: "sha256:a", userId: alice, chainSeq: 3 }];
  const plan = planRevocations(stored, [item(bob, "sha256:a", 1), item(bob, "sha256:c", 1)]);
  assert.deepEqual(
    plan.writes.map((w) => w.keyId),
    ["sha256:c"],
  );
  assert.deepEqual(plan.refused, [
    { keyId: "sha256:a", userId: bob, error: "revocation_user_conflict" },
  ]);
  const inBatch = planRevocations([], [item(alice, "sha256:x", 2), item(bob, "sha256:x", 1)]);
  assert.deepEqual(
    inBatch.writes.map((w) => [w.userId, w.chainSeq]),
    [[alice, 2]],
  );
  assert.deepEqual(inBatch.refused, [
    { keyId: "sha256:x", userId: bob, error: "revocation_user_conflict" },
  ]);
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
  assert.deepEqual(planRevocations([], []), { writes: [], refused: [] });
});
