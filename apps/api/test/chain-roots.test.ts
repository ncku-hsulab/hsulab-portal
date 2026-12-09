import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chainRootItemSchema, planChainRoots } from "../src/features/connect-bridge/chain-roots.ts";

const alice = randomUUID();
const bob = randomUUID();
const rootA = `sha256:${"a".repeat(64)}`;
const rootB = `sha256:${"b".repeat(64)}`;
const item = (userId: string, rootKeyId: string, generation: number) => ({
  userId,
  rootKeyId,
  generation,
});

test("chain roots: the body names a user, a sha256 root and a whole generation", () => {
  assert.ok(chainRootItemSchema.safeParse(item(alice, rootA, 0)).success);
  assert.equal(
    chainRootItemSchema.safeParse({ ...item(alice, rootA, 1), generation: -1 }).success,
    false,
  );
  assert.equal(
    chainRootItemSchema.safeParse({ ...item(alice, rootA, 1), rootKeyId: "a" }).success,
    false,
  );
  assert.equal(
    chainRootItemSchema.safeParse({ ...item(alice, rootA, 1), extra: 1 }).success,
    false,
  );
});

test("chain roots: a new user and a higher generation are written", () => {
  assert.deepEqual(planChainRoots([], [item(alice, rootA, 1)]), {
    writes: [item(alice, rootA, 1)],
    refused: [],
  });
  const stored = [{ userId: alice, rootKeyId: rootA, chainGeneration: 1 }];
  assert.deepEqual(planChainRoots(stored, [item(alice, rootB, 2)]), {
    writes: [item(alice, rootB, 2)],
    refused: [],
  });
});

test("chain roots: the same generation with the same root changes nothing", () => {
  const stored = [{ userId: alice, rootKeyId: rootA, chainGeneration: 3 }];
  assert.deepEqual(planChainRoots(stored, [item(alice, rootA, 3)]), { writes: [], refused: [] });
});

test("chain roots: a lower generation, or another root at the same one, refuses that user only", () => {
  const stored = [
    { userId: alice, rootKeyId: rootA, chainGeneration: 3 },
    { userId: bob, rootKeyId: rootA, chainGeneration: 1 },
  ];
  // Bob moves up and is stored; Alice goes back and is refused alone.
  assert.deepEqual(planChainRoots(stored, [item(bob, rootB, 2), item(alice, rootA, 2)]), {
    writes: [item(bob, rootB, 2)],
    refused: [{ userId: alice, error: "chain_root_lower_generation" }],
  });
  assert.deepEqual(planChainRoots(stored, [item(alice, rootB, 3)]), {
    writes: [],
    refused: [{ userId: alice, error: "chain_root_conflict" }],
  });
});

test("chain roots: within a batch the highest generation per user is the one kept", () => {
  assert.deepEqual(planChainRoots([], [item(alice, rootA, 1), item(alice, rootB, 4)]), {
    writes: [item(alice, rootB, 4)],
    refused: [],
  });
  // Two roots at one generation: that user is refused; the other users of the batch are not.
  assert.deepEqual(
    planChainRoots([], [item(alice, rootA, 2), item(alice, rootB, 2), item(bob, rootA, 1)]),
    {
      writes: [item(bob, rootA, 1)],
      refused: [{ userId: alice, error: "chain_root_conflict" }],
    },
  );
});
