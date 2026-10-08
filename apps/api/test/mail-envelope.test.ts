import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mailEnvelopeSchema } from "../src/features/mailbox/contracts.ts";

test("mail ingestion accepts bounce and tagged SMTP envelope addresses", () => {
  for (const sender of [
    "bounces+31859940-a91c-ai=hsulab.net@em9672.mail.anthropic.com",
    "sender+tag@example.org",
    "",
  ]) {
    assert.equal(
      mailEnvelopeSchema.safeParse({ id: randomUUID(), sender, recipient: "ai@hsulab.net" })
        .success,
      true,
    );
  }
});

test("mail ingestion rejects malformed envelopes and header injection", () => {
  const envelope = { id: randomUUID(), sender: "sender@example.org", recipient: "ai@hsulab.net" };
  for (const address of [
    "invalid",
    "a@@example.org",
    ".sender@example.org",
    "sender.@example.org",
    "sender..tag@example.org",
    "a".repeat(65) + "@example.org",
    "a@example.org\r\nBcc: victim@example.org",
    "a".repeat(255) + "@example.org",
  ]) {
    for (const field of ["sender", "recipient"]) {
      assert.equal(mailEnvelopeSchema.safeParse({ ...envelope, [field]: address }).success, false);
    }
  }
  assert.equal(mailEnvelopeSchema.safeParse({ ...envelope, recipient: "" }).success, false);
  assert.equal(mailEnvelopeSchema.safeParse({ ...envelope, id: "invalid" }).success, false);
});
