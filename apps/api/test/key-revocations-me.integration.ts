// POST /api/v1/me/key-revocations (review E-1): the second delivery path for signed device-key revocations.
// A caller stores documents for itself; an administrator of the verified roster also stores another user's
// (the catch-up). Anyone else gets 403; a malformed document is refused whole; a key that names another user
// than the stored row is refused by itself, the rest is stored, and the store keeps the lowest position.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { setAdminRosterState, type AdminRosterState } from "../src/lib/admin-roster.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const url = new URL(databaseUrl);
if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
  throw new Error("This integration check runs only against a local database");
const db = createDb(databaseUrl);
const config = readConfig({
  DATABASE_URL: databaseUrl,
  PUBLIC_ORIGIN: "http://localhost:5173",
  OTP_SECRET: "01234567890123456789012345678901",
  CONNECT_SEALING_KEY: "test-only-connect-sealing-key".padEnd(40, "k"),
});
const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const cookieName = sessionCookieName(config.PUBLIC_ORIGIN);
const hour = 3_600_000;

async function person(name: string) {
  const user = await db.user.create({
    data: {
      username: `${name}-${randomUUID().slice(0, 8)}`,
      email: `${name}-${randomUUID().slice(0, 8)}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * hour),
    },
  });
  return {
    id: user.id,
    headers: { cookie: `${cookieName}=${token}`, origin: config.PUBLIC_ORIGIN },
  };
}

/** The protocol's document, in canonical key order (sorted, no whitespace), as base64url. */
function signedEnvelope(userId: string, keyId: string, chainSeq: number, text?: string) {
  const document =
    text ??
    JSON.stringify({
      issuedAt: "2026-12-09T10:00:00Z",
      keyId,
      revokedAtChainSeq: chainSeq,
      revokedAtHeadHash: "a".repeat(43),
      rosterVersion: 0,
      type: "hsulab.key-revocation/1",
      userId,
    });
  return { payload: Buffer.from(document).toString("base64url"), signatures: [{ keyId }] };
}

const post = (body: unknown, headers: Record<string, string>) =>
  app.request("/api/v1/me/key-revocations", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const stored = (keyId: string) => db.connectKeyRevocation.findUnique({ where: { keyId } });

const alice = await person("kr-alice");
const bob = await person("kr-bob");
const admin = await person("kr-admin");
const keyA = `sha256:kr-a-${randomUUID()}`;
const keyB = `sha256:kr-b-${randomUUID()}`;
const keyC = `sha256:kr-c-${randomUUID()}`;
const keyD = `sha256:kr-d-${randomUUID()}`;
const keyE = `sha256:kr-e-${randomUUID()}`;

try {
  // Not signed in: refused before anything is read.
  assert.equal(
    (
      await post(
        { documents: [signedEnvelope(alice.id, keyA, 4)] },
        { origin: config.PUBLIC_ORIGIN },
      )
    ).status,
    401,
  );

  // A caller's own key is stored.
  const own = await post({ documents: [signedEnvelope(alice.id, keyA, 4)] }, alice.headers);
  assert.equal(own.status, 200);
  assert.deepEqual(await own.json(), { stored: 1, refused: [] });
  assert.equal((await stored(keyA))?.chainSeq, 4);
  assert.equal((await stored(keyA))?.userId, alice.id);

  // Someone else's key, by someone who is not an administrator: forbidden, nothing stored.
  const foreign = await post({ documents: [signedEnvelope(bob.id, keyB, 2)] }, alice.headers);
  assert.equal(foreign.status, 403);
  assert.equal(await stored(keyB), null);

  // A malformed document is refused as a whole (not canonical: spaces after the colon).
  const spaced = signedEnvelope(alice.id, keyC, 2, '{"type": "hsulab.key-revocation/1"}');
  assert.equal((await post({ documents: [spaced] }, alice.headers)).status, 400);
  assert.equal(await stored(keyC), null);

  // A lone surrogate in the document is refused (not Unicode text).
  const lone = signedEnvelope(
    alice.id,
    keyC,
    2,
    `{"issuedAt":"2026-12-09T10:00:00Z","keyId":"\\ud800","revokedAtChainSeq":2,"revokedAtHeadHash":"${"a".repeat(43)}","rosterVersion":0,"type":"hsulab.key-revocation/1","userId":"${alice.id}"}`,
  );
  assert.equal((await post({ documents: [lone] }, alice.headers)).status, 400);

  // A higher position for a stored key changes nothing; a lower one replaces it.
  assert.deepEqual(
    await (await post({ documents: [signedEnvelope(alice.id, keyA, 9)] }, alice.headers)).json(),
    {
      stored: 0,
      refused: [],
    },
  );
  assert.equal((await stored(keyA))?.chainSeq, 4);
  assert.equal(
    (await post({ documents: [signedEnvelope(alice.id, keyA, 2)] }, alice.headers)).status,
    200,
  );
  assert.equal((await stored(keyA))?.chainSeq, 2);

  // A verified administrator may store another user's documents (the catch-up of an administrator's key).
  const roster: AdminRosterState = {
    status: "verified",
    roster: {
      version: 1,
      hash: "h",
      issuedAt: new Date(),
      admins: [],
      userIds: new Set([admin.id]),
      revokedSigners: [],
    },
  };
  setAdminRosterState(roster);
  try {
    const byAdmin = await post(
      { documents: [signedEnvelope(bob.id, keyB, 3), signedEnvelope(bob.id, keyD, 5)] },
      admin.headers,
    );
    assert.equal(byAdmin.status, 200);
    assert.deepEqual(await byAdmin.json(), { stored: 2, refused: [] });
    assert.equal((await stored(keyB))?.userId, bob.id);

    // Alice is not an administrator of that roster, so she still cannot store Bob's.
    assert.equal(
      (await post({ documents: [signedEnvelope(bob.id, keyE, 1)] }, alice.headers)).status,
      403,
    );

    // A key that names another user than the stored row is refused by itself: the rest is stored.
    const conflict = await post(
      { documents: [signedEnvelope(alice.id, keyB, 1), signedEnvelope(alice.id, keyE, 1)] },
      admin.headers,
    );
    assert.equal(conflict.status, 200);
    assert.deepEqual(await conflict.json(), {
      stored: 1,
      refused: [{ keyId: keyB, userId: alice.id, error: "revocation_user_conflict" }],
    });
    assert.equal((await stored(keyB))?.userId, bob.id, "the stored owner is kept");
    assert.equal((await stored(keyE))?.userId, alice.id);
  } finally {
    setAdminRosterState({ status: "legacy" });
  }

  // More than 32 documents is refused by the schema.
  const many = Array.from({ length: 33 }, (_, index) =>
    signedEnvelope(alice.id, `sha256:kr-many-${index}-${randomUUID()}`, 1),
  );
  assert.equal((await post({ documents: many }, alice.headers)).status, 400);

  console.log("key revocations (me) integration: ok");
} finally {
  await db.$disconnect();
}
