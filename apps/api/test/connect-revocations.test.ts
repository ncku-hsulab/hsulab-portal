// The planner for device-key revocations from Connect (features/connect-bridge/revocations.ts): each key
// keeps its lowest chain position, a key never changes user, and nothing is planned when nothing is lower.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  planRevocations,
  revocationItemSchema,
  type RevocationItem,
} from "../src/features/connect-bridge/revocations.ts";

const alice = randomUUID();
const bob = randomUUID();
const item = (userId: string, keyId: string, chainSeq: number, headHash = "h"): RevocationItem => ({
  userId,
  keyId,
  chainSeq,
  headHash,
});

test("a new key is written; a higher or equal position for a stored key is not", () => {
  const stored = [{ keyId: "sha256:a", userId: alice, chainSeq: 3 }];
  const plan = planRevocations(stored, [
    item(alice, "sha256:a", 3),
    item(alice, "sha256:a", 5),
    item(bob, "sha256:b", 2),
  ]);
  assert.deepEqual(plan.ok && plan.writes.map((w) => [w.keyId, w.chainSeq]), [["sha256:b", 2]]);
});

test("a lower position for a stored key is written (the lowest is kept)", () => {
  const stored = [{ keyId: "sha256:a", userId: alice, chainSeq: 5 }];
  const plan = planRevocations(stored, [item(alice, "sha256:a", 2, "lower")]);
  assert.ok(plan.ok);
  assert.deepEqual(plan.ok && plan.writes.map((w) => [w.chainSeq, w.headHash]), [[2, "lower"]]);
});

test("within one batch the lowest position per key wins", () => {
  const plan = planRevocations([], [item(alice, "sha256:a", 4), item(alice, "sha256:a", 1)]);
  assert.ok(plan.ok);
  assert.deepEqual(plan.ok && plan.writes.map((w) => w.chainSeq), [1]);
});

test("a key that names another user refuses the whole batch", () => {
  const stored = [{ keyId: "sha256:a", userId: alice, chainSeq: 3 }];
  const plan = planRevocations(stored, [item(bob, "sha256:a", 1), item(bob, "sha256:c", 1)]);
  assert.deepEqual(plan, { ok: false, refusal: "revocation_user_conflict", keyId: "sha256:a" });
  const inBatch = planRevocations([], [item(alice, "sha256:x", 2), item(bob, "sha256:x", 1)]);
  assert.deepEqual(inBatch, { ok: false, refusal: "revocation_user_conflict", keyId: "sha256:x" });
});

test("the body must name a user, a key, a position of at least 1 and a head hash", () => {
  const good = { userId: alice, keyId: "sha256:a", chainSeq: 1, headHash: "h" };
  assert.ok(revocationItemSchema.safeParse(good).success);
  assert.equal(revocationItemSchema.safeParse({ ...good, chainSeq: 0 }).success, false);
  assert.equal(revocationItemSchema.safeParse({ ...good, userId: "not-a-uuid" }).success, false);
  assert.equal(
    revocationItemSchema.safeParse({ ...good, extra: 1 }).success,
    false,
    "unknown fields are refused",
  );
});
