import assert from "node:assert/strict";
import { test } from "node:test";
import { linkDigest, maskEmail } from "../src/features/account/email-change.ts";

test("the previous address is told only a masked form of the new one", () => {
  assert.equal(maskEmail("nina@example.com"), "n***@example.com");
  assert.equal(maskEmail("a@b.c"), "a***@b.c");
  assert.equal(maskEmail("weird"), "***");
  assert.equal(maskEmail("@example.com"), "***");
});

test("link tokens are stored only as digests", () => {
  const token = "A".repeat(43);
  assert.match(linkDigest(token), /^[0-9a-f]{64}$/);
  assert.notEqual(linkDigest(token), token);
});
