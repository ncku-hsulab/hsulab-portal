import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { canonicalJson } from "../src/features/app-routes/gateway-config.ts";
import {
  issuedRecently,
  parsePublicKey,
  readLoginDocument,
  signatureValid,
} from "../src/features/automation/keys.ts";
import { automationEmail } from "../src/features/automation/routes.ts";
import { undeliverableAddress } from "../src/lib/mail.ts";

const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const encoded = publicKey.export({ format: "jwk" }).x!;
  return { encoded, raw: Buffer.from(encoded, "base64url"), privateKey };
};

test("a public key is 32 raw bytes; its ID is sha256 of them", () => {
  const key = pair();
  const parsed = parsePublicKey(key.encoded);
  assert.ok(parsed);
  assert.equal(parsed.keyId, `sha256:${createHash("sha256").update(key.raw).digest("hex")}`);
  assert.equal(parsePublicKey(key.encoded.slice(1)), null);
  assert.equal(parsePublicKey(`${key.encoded}=`), null);
});

test("the login document must be canonical with exactly the contract's fields", () => {
  const doc = {
    type: "hsulab.automation-login/1",
    origin: "https://portal.hsulab.net",
    username: "e2e-bot",
    keyId: `sha256:${"a".repeat(64)}`,
    challenge: "abc",
    issuedAt: "2026-12-04T06:00:00Z",
  };
  const bytes = Buffer.from(canonicalJson(doc), "utf8");
  assert.deepEqual(readLoginDocument(bytes.toString("base64url"))?.doc, doc);
  const loose = Buffer.from(JSON.stringify(doc, null, 1), "utf8");
  assert.equal(readLoginDocument(loose.toString("base64url")), null, "not canonical");
  const extra = Buffer.from(canonicalJson({ ...doc, admin: true }), "utf8");
  assert.equal(readLoginDocument(extra.toString("base64url")), null, "unknown field");
});

test("the signature is Ed25519 over the document bytes with the stored key", () => {
  const key = pair();
  const bytes = Buffer.from("document");
  const signature = sign(null, bytes, key.privateKey).toString("base64url");
  assert.equal(signatureValid(key.raw, bytes, signature), true);
  assert.equal(signatureValid(key.raw, Buffer.from("other"), signature), false);
  assert.equal(signatureValid(pair().raw, bytes, signature), false);
});

test("issuedAt is a whole second within two minutes", () => {
  const now = new Date("2026-12-04T06:00:00.500Z");
  assert.equal(issuedRecently("2026-12-04T05:59:00Z", now), true);
  assert.equal(issuedRecently("2026-12-04T05:57:00Z", now), false);
  assert.equal(issuedRecently("2026-12-04T06:00:00.000Z", now), false);
});

test("automation addresses are reserved and never mailed", () => {
  assert.equal(automationEmail("e2e-bot"), "e2e-bot@automation.invalid");
  assert.equal(undeliverableAddress(automationEmail("e2e-bot")), true);
  assert.equal(undeliverableAddress("person@hsulab.net"), false);
});
