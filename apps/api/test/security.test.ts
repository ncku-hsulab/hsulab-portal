import assert from "node:assert/strict";
import test from "node:test";
import { readConfig } from "../src/lib/config.ts";
import { safeReturnTo } from "../../../packages/return-to.ts";
import {
  codeDigest,
  equalHex,
  hasAdminRole,
  isActiveSession,
  normalizedIdentity,
  randomCode,
  removesActiveAdmin,
  sessionDigest,
  sessionToken,
} from "../src/lib/security.ts";

test("email code digest is challenge-bound and uses constant-time comparison", () => {
  const key = "01234567890123456789012345678901";
  const digest = codeDigest(key, "challenge-a", "12345678");
  assert.equal(equalHex(digest, codeDigest(key, "challenge-a", "12345678")), true);
  assert.equal(equalHex(digest, codeDigest(key, "challenge-b", "12345678")), false);
  assert.equal(equalHex(digest, "broken"), false);
  assert.match(randomCode(), /^\d{8}$/);
});

test("sessions use unique opaque tokens and store only digests", () => {
  const first = sessionToken();
  const second = sessionToken();
  assert.notEqual(first, second);
  assert.notEqual(first, sessionDigest(first));
  assert.equal(sessionDigest(first).length, 64);
});

test("recovery access is explicit and cannot bypass expiry, revocation or disabled accounts", () => {
  const session = {
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    recoveryOnly: false,
    user: { status: "ACTIVE", mfaRecoveryRequired: false },
  };
  assert.equal(isActiveSession(session), true);
  for (const restricted of [
    { ...session, recoveryOnly: true },
    { ...session, user: { ...session.user, mfaRecoveryRequired: true } },
  ]) {
    assert.equal(isActiveSession(restricted), false);
    assert.equal(isActiveSession(restricted, true), true);
  }
  for (const invalid of [
    null,
    { ...session, revokedAt: new Date() },
    { ...session, expiresAt: new Date(0) },
    { ...session, user: { ...session.user, status: "DISABLED" } },
  ])
    assert.equal(isActiveSession(invalid, true), false);
});

test("admin authorization depends on an active session's role, not its login method", () => {
  assert.equal(hasAdminRole(null), false);
  assert.equal(hasAdminRole({ roles: ["member"] }), false);
  assert.equal(hasAdminRole({ roles: ["website:admin"] }), false);
  assert.equal(hasAdminRole({ roles: ["admin"] }), true);
});

test("identities normalize and return paths reject external targets", () => {
  assert.equal(normalizedIdentity("  Member@Example.org  "), "member@example.org");
  const origin = "https://portal.example";
  assert.equal(safeReturnTo("/apps/foo", origin, undefined, origin), null);
  for (const candidate of [
    "https://evil.example",
    "//evil.example",
    "/\\evil",
    "/\nLocation: evil",
  ]) {
    assert.equal(safeReturnTo(candidate, origin, undefined, origin), null);
  }
});

test("identity issuer cannot silently lose a host-only dashboard session", () => {
  const base = {
    DATABASE_URL: "postgresql://localhost:5432/portal_test",
    PUBLIC_ORIGIN: "https://login.hsulab.net",
    OTP_SECRET: "01234567890123456789012345678901",
  };
  assert.equal(
    readConfig({ ...base, OIDC_ISSUER: "https://login.hsulab.net" }).PUBLIC_ORIGIN,
    base.PUBLIC_ORIGIN,
  );
  assert.throws(
    () => readConfig({ ...base, OIDC_ISSUER: "https://other.hsulab.net" }),
    /same host/,
  );
  assert.throws(
    () => readConfig({ ...base, SAML_ISSUER: "https://other.hsulab.net" }),
    /same host/,
  );
  assert.throws(
    () => readConfig({ ...base, PUBLIC_ORIGIN: "http://login.hsulab.net" }),
    /requires HTTPS/,
  );
});

test("active admin cannot be removed without another active admin", () => {
  assert.equal(removesActiveAdmin("ACTIVE", ["admin"], "DISABLED", undefined), true);
  assert.equal(removesActiveAdmin("ACTIVE", ["admin"], undefined, ["member"]), true);
  assert.equal(removesActiveAdmin("ACTIVE", ["admin"], undefined, ["admin", "member"]), false);
  assert.equal(removesActiveAdmin("PENDING", ["admin"], "DISABLED", undefined), false);
  assert.equal(removesActiveAdmin("ACTIVE", ["member"], "DISABLED", undefined), false);
});

test("mailbox development channel is confined to a local Portal and loopback HTTP", () => {
  const base = {
    DATABASE_URL: "postgresql://localhost:5432/portal_test",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "01234567890123456789012345678901",
    MAILBOX_WORKER_ORIGIN: "http://127.0.0.1:8788",
    MAILBOX_WORKER_CHANNEL: "development",
    MAILBOX_SIGNING_JWK: "synthetic-private-key",
    MAILBOX_VERIFY_JWK: "synthetic-public-key",
    MAILBOX_STORAGE_TOKEN: "1".repeat(64),
    S3_MAIL_BUCKET: "mail-local-test",
  };
  assert.equal(readConfig(base).MAILBOX_WORKER_CHANNEL, "development");
  assert.equal(
    readConfig({ ...base, MAILBOX_WORKER_ORIGIN: "https://worker.example" }).MAILBOX_WORKER_CHANNEL,
    "development",
  );
  assert.throws(
    () => readConfig({ ...base, MAILBOX_WORKER_ORIGIN: "http://remote.example" }),
    /requires HTTPS/,
  );
  assert.throws(
    () => readConfig({ ...base, PUBLIC_ORIGIN: "https://portal.hsulab.net" }),
    /requires HTTPS/,
  );
  assert.throws(
    () =>
      readConfig({
        ...base,
        PUBLIC_ORIGIN: "https://portal.hsulab.net",
        MAILBOX_WORKER_ORIGIN: "https://worker.example",
      }),
    /local Portal/,
  );
});
