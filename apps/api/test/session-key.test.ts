import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { canonicalJson } from "../src/features/app-routes/gateway-config.ts";
import { checkSessionKey, isP256Point } from "../src/features/auth/session-key.ts";

const nonce = "q1w2e3r4t5y6u7i8o9p0asdfghjklzxc";
const now = new Date("2026-12-03T08:00:30Z");
const sessionExpiresAt = new Date(now.getTime() + 30 * 86_400_000 + 60_000);

function point(): Buffer {
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({
    format: "jwk",
  });
  return Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x!, "base64url"),
    Buffer.from(jwk.y!, "base64url"),
  ]);
}
const keyId = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

function document(overrides: Record<string, unknown> = {}, key = point()) {
  return {
    type: "hsulab.session-key/1",
    publicKey: key.toString("base64url"),
    keyId: keyId(key),
    label: "Safari · MacBook",
    nonce,
    issuedAt: "2026-12-03T08:00:00Z",
    expiresAt: "2027-01-02T08:00:00Z",
    ...overrides,
  };
}
const encode = (value: unknown) => Buffer.from(canonicalJson(value), "utf8").toString("base64url");
const check = (encoded: string) => checkSessionKey(encoded, { nonce, now, sessionExpiresAt });
const reason = (encoded: string) => {
  const result = check(encoded);
  return result.ok ? "ok" : result.reason;
};

test("a valid session-key document gives SHA-256 of its bytes as the challenge", () => {
  const encoded = encode(document());
  const result = check(encoded);
  assert.ok(result.ok);
  assert.equal(
    result.challenge,
    createHash("sha256").update(Buffer.from(encoded, "base64url")).digest("base64url"),
  );
  assert.equal(result.document.label, "Safari · MacBook");
});

test("the nonce must be the challenge Portal issued", () => {
  assert.equal(reason(encode(document({ nonce: "another-challenge" }))), "wrong_nonce");
});

test("issuedAt must be within two minutes of the clock", () => {
  assert.equal(reason(encode(document({ issuedAt: "2026-12-03T07:58:00Z" }))), "not_recent");
  assert.equal(reason(encode(document({ issuedAt: "2026-12-03T08:03:00Z" }))), "not_recent");
  assert.equal(
    reason(
      encode(document({ issuedAt: "2026-12-03T07:58:31Z", expiresAt: "2027-01-02T07:58:31Z" })),
    ),
    "ok",
  );
  // Only the exact form, and only real dates.
  assert.equal(
    reason(encode(document({ issuedAt: "2026-12-03T08:00:00.000Z" }))),
    "invalid_document",
  );
  assert.equal(reason(encode(document({ expiresAt: "2026-12-32T08:00:00Z" }))), "bad_expiry");
});

test("expiresAt is after issuedAt, at most 30 days later and not after the session", () => {
  assert.equal(reason(encode(document({ expiresAt: "2027-01-02T08:00:01Z" }))), "bad_expiry");
  assert.equal(reason(encode(document({ expiresAt: "2026-12-03T08:00:00Z" }))), "bad_expiry");
  assert.equal(
    checkSessionKey(encode(document()), {
      nonce,
      now,
      sessionExpiresAt: new Date("2027-01-01T00:00:00Z"),
    }).ok,
    false,
    "a recovery or shorter session caps the delegation",
  );
});

test("only canonical bytes are accepted", () => {
  const value = document();
  const pretty = Buffer.from(JSON.stringify(value, null, 1), "utf8").toString("base64url");
  assert.equal(reason(pretty), "not_canonical");
  const unsorted = Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  assert.equal(reason(unsorted), "not_canonical");
  assert.equal(reason(`${encode(value)}=`), "malformed");
  assert.equal(reason(encode({ ...value, extra: 1 })), "invalid_document");
});

test("the key must be a P-256 point and keyId its SHA-256", () => {
  const good = point();
  const bad = Buffer.from(good);
  bad[64]! ^= 1;
  assert.equal(isP256Point(good), true);
  assert.equal(isP256Point(bad), false);
  assert.equal(reason(encode(document({ keyId: keyId(bad) }, bad))), "bad_key");
  const compressed = Buffer.concat([Buffer.from([2]), good.subarray(1, 33), good.subarray(1, 33)]);
  assert.equal(reason(encode(document({ keyId: keyId(compressed) }, compressed))), "bad_key");
  assert.equal(reason(encode(document({ keyId: keyId(point()) }, good))), "key_id_mismatch");
});

test("labels follow the device-link rule", () => {
  assert.equal(reason(encode(document({ label: "" }))), "invalid_document");
  assert.equal(reason(encode(document({ label: "a‮b" }))), "invalid_document");
  assert.equal(reason(encode(document({ label: "x".repeat(81) }))), "invalid_document");
});
