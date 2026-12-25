// The planner for device-key revocations from Connect (features/connect-bridge/revocations.ts): each key
// keeps its lowest chain position, a key never changes user, and nothing is planned when nothing is lower.
// One entry that cannot be stored holds back no other.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  planRevocations,
  revocationItemSchema,
  sortRevocations,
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

/** A signed revocation with a chain of this many links, each as large as a Passkey-signed one. */
const chained = (links: number) => ({
  ...envelope,
  chains: [{ links: Array.from({ length: links }, () => ({ payload: "p".repeat(1_500) })) }],
});

test("one bad entry is refused by itself, with the IDs it has, and the others are stored", () => {
  const long = { ...item(alice, "sha256:long", 50), envelope: chained(50) };
  const good = [item(alice, "sha256:a", 3), long, item(bob, "sha256:b", 1)];
  const { envelope: _unsigned, ...unsigned } = item(bob, "sha256:c", 2);
  const { accepted, refused } = sortRevocations([
    good[0],
    unsigned,
    good[1],
    { ...good[0], userId: "nobody" },
    null,
    { ...good[0], envelope: chained(400) },
    good[2],
  ]);
  assert.deepEqual(accepted, good);
  assert.deepEqual(JSON.parse(JSON.stringify(refused)), [
    { userId: bob, keyId: "sha256:c", code: "invalid_entry" },
    { keyId: "sha256:a", code: "invalid_entry" },
    { code: "invalid_entry" },
    { userId: alice, keyId: "sha256:a", code: "envelope_too_large" },
  ]);
  assert.equal(sortRevocations([{ ...long, envelope: chained(300) }]).refused.length, 0);
});
