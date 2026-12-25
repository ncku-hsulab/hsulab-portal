import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, randomUUID, verify } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { LIMITS } from "../src/lib/api-policy.ts";
import { createDb } from "../src/lib/db.ts";
import { forgetKnownLimits } from "../src/lib/rate-limit.ts";
import {
  finalizePasskeyLogin,
  finalizePasskeyRegistration,
} from "../src/features/auth/passkey-flow.ts";
import { DEVICE_LINK_TYPE, passkeyKeyId } from "../src/features/connect-bridge/device-link.ts";
import { canonicalBytes } from "../../../packages/connect-jcs.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.hostname !== "127.0.0.1" && databaseUrl.hostname !== "localhost")
  throw new Error("This integration check runs only against a local database");
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
assert.equal(
  await db.user.count(),
  0,
  "Passkey integration requires an empty isolated user database",
);
const authChallengeIds: string[] = [];
let otherUserId: string | undefined;
const suffix = randomUUID().slice(0, 8);
const user = await db.user.create({
  data: {
    username: `passkey-flow-${suffix}`,
    email: `passkey-flow-${suffix}@hsulab.test`,
    displayName: "Passkey Flow Test",
    status: "ACTIVE",
    emailVerifiedAt: new Date(),
  },
});

try {
  const rawSessionToken = sessionToken();
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(rawSessionToken),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const registration = await db.passkeyChallenge.create({
    data: {
      userId: user.id,
      purpose: "REGISTER",
      challenge: randomUUID(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const credential = {
    id: `passkey-flow-${suffix}`,
    publicKey: new Uint8Array([1, 2, 3]),
    counter: 0,
    transports: ["internal"],
    deviceType: "singleDevice",
    backedUp: false,
    aaguid: null,
  };
  const register = () =>
    finalizePasskeyRegistration(db, {
      challengeId: registration.id,
      sessionId: session.id,
      userId: user.id,
      credential,
    });

  await db.session.update({
    where: { id: session.id },
    data: { verifiedAt: new Date(Date.now() - 660_000) },
  });
  assert.equal(
    await register(),
    "invalid_challenge",
    "stale sessions cannot complete Passkey registration",
  );
  assert.equal(
    (await db.passkeyChallenge.findUniqueOrThrow({ where: { id: registration.id } })).consumedAt,
    null,
  );
  assert.equal(await db.passkeyCredential.count({ where: { userId: user.id } }), 0);
  await db.session.update({ where: { id: session.id }, data: { verifiedAt: new Date() } });

  await db.$executeRaw`ALTER TABLE "PasskeyCredential" ADD CONSTRAINT passkey_flow_test_failure CHECK ("credentialId" NOT LIKE 'passkey-flow-%')`;
  try {
    await assert.rejects(register(), "credential write failure must roll back challenge use");
    assert.equal(
      (await db.passkeyChallenge.findUniqueOrThrow({ where: { id: registration.id } })).consumedAt,
      null,
    );
  } finally {
    await db.$executeRaw`ALTER TABLE "PasskeyCredential" DROP CONSTRAINT IF EXISTS passkey_flow_test_failure`;
  }
  assert.equal(typeof (await register()), "object");
  assert.equal(await register(), "invalid_challenge", "registration challenge is one-use");
  assert.equal(
    await db.auditEvent.count({ where: { actorId: user.id, action: "passkey.register" } }),
    1,
  );
  const saved = await db.passkeyCredential.findUniqueOrThrow({
    where: { credentialId: credential.id },
  });
  const otherUser = await db.user.create({
    data: {
      username: `passkey-other-${suffix}`,
      email: `passkey-other-${suffix}@hsulab.test`,
      displayName: "Other Passkey Test",
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    },
  });
  otherUserId = otherUser.id;
  // A public key belongs to one account: registered there, or kept as its removed chain root.
  {
    const verified = await db.session.create({
      data: {
        userId: otherUser.id,
        tokenHash: sessionDigest(sessionToken()),
        authMethod: "EMAIL",
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    const registerFor = async (id: string, publicKey: number[]) => {
      const challenge = await db.passkeyChallenge.create({
        data: {
          userId: otherUser.id,
          purpose: "REGISTER",
          challenge: randomUUID(),
          expiresAt: new Date(Date.now() + 600_000),
        },
      });
      return finalizePasskeyRegistration(db, {
        challengeId: challenge.id,
        sessionId: verified.id,
        userId: otherUser.id,
        credential: { ...credential, id, publicKey: new Uint8Array(publicKey) },
      });
    };
    const retiredPublicKey = new Uint8Array([7, 7, 7]);
    await db.connectChainRoot.create({
      data: { userId: user.id, rootKeyId: "root", chainGeneration: 0, retiredPublicKey },
    });
    const taken = "passkey_already_registered";
    assert.equal(await registerFor(`copy-${suffix}`, [1, 2, 3]), taken);
    assert.equal(await registerFor(`copy-${suffix}`, [7, 7, 7]), taken);
    assert.equal(await db.passkeyCredential.count({ where: { userId: otherUser.id } }), 0);
    // Two accounts at once: a stand-in for the other registration holds the key's lock.
    const race = db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${passkeyKeyId(new Uint8Array([8]))}, 0))`;
      const second = registerFor(`race-${suffix}`, [8]);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await tx.passkeyCredential.create({
        data: {
          userId: user.id,
          credentialId: `race-first-${suffix}`,
          publicKey: new Uint8Array([8]),
          counter: 0,
          transports: [],
          deviceType: "singleDevice",
          backedUp: false,
        },
      });
      return { second };
    });
    assert.equal(await (await race).second, taken, "the second one sees the first");
    await db.passkeyCredential.delete({ where: { credentialId: `race-first-${suffix}` } });
    await db.session.delete({ where: { id: verified.id } });
  }
  const otherCredential = await db.passkeyCredential.create({
    data: {
      userId: otherUser.id,
      credentialId: `other-${suffix}`,
      publicKey: credential.publicKey,
      counter: 0,
      transports: credential.transports,
      deviceType: credential.deviceType,
      backedUp: credential.backedUp,
    },
  });
  const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
  const list = await app.request("/api/v1/me/passkeys", {
    headers: { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${rawSessionToken}` },
  });
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("cache-control"), "private, no-store");
  const listed: unknown = await list.json();
  // Credentials from before names and AAGUIDs were stored list as unnamed, unknown source.
  assert.deepEqual(listed, [
    {
      id: saved.id,
      nickname: null,
      provider: null,
      deviceType: saved.deviceType,
      backedUp: saved.backedUp,
      createdAt: saved.createdAt.toISOString(),
      lastUsedAt: null,
      // Public values for signing-chain enrolment; the COSE key exactly as stored.
      credentialId: saved.credentialId,
      publicKey: Buffer.from([1, 2, 3]).toString("base64url"),
      // Not a COSE key Connect can verify, so it cannot sign for Connect.
      canSign: false,
    },
  ]);
  assert.equal((await app.request("/api/v1/me/passkeys")).status, 401);

  // A reported AAGUID is shown as its provider; the AAGUID itself is not returned.
  await db.passkeyCredential.update({
    where: { id: saved.id },
    data: { aaguid: "08987058-cadc-4b81-b6e1-30de50dcbe96" },
  });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${rawSessionToken}`;
  const withProvider: unknown = await (
    await app.request("/api/v1/me/passkeys", { headers: { cookie } })
  ).json();
  assert.deepEqual((withProvider as { provider: unknown }[])[0]?.provider, {
    name: "Windows Hello",
    kind: "platform",
  });
  assert.ok(!JSON.stringify(withProvider).includes("08987058"));

  const rename = (id: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`/api/v1/me/passkeys/${id}`, {
      method: "PATCH",
      headers: {
        cookie,
        origin: config.PUBLIC_ORIGIN,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  // Naming needs the owner's session but not a recent sign-in (this session is not recent).
  await db.session.update({
    where: { id: session.id },
    data: { verifiedAt: new Date(Date.now() - 660_000) },
  });
  const renamed = await rename(saved.id, { nickname: "  工作用 Windows  " });
  assert.equal(renamed.status, 200);
  assert.equal(((await renamed.json()) as { nickname: string }).nickname, "工作用 Windows");
  assert.equal((await rename(otherCredential.id, { nickname: "不是我的" })).status, 404);
  assert.equal(
    (await db.passkeyCredential.findUniqueOrThrow({ where: { id: otherCredential.id } })).nickname,
    null,
    "another account's Passkey is never renamed",
  );
  assert.equal((await rename(saved.id, { nickname: "x" }, { cookie: "" })).status, 401);
  assert.equal(
    (await rename(saved.id, { nickname: "x" }, { origin: "https://untrusted.example" })).status,
    403,
  );
  for (const nickname of ["   ", "a".repeat(41), "bad\u0007name", 42])
    assert.equal((await rename(saved.id, { nickname })).status, 400, `rejects ${nickname}`);
  assert.equal((await rename(saved.id, { nickname: "測".repeat(40) })).status, 200);
  const cleared = await rename(saved.id, { nickname: null });
  assert.equal(((await cleared.json()) as { nickname: null }).nickname, null);
  assert.equal(
    await db.auditEvent.count({
      where: { actorId: user.id, action: "passkey.rename", targetId: saved.id },
    }),
    3,
  );
  await db.session.update({ where: { id: session.id }, data: { verifiedAt: new Date() } });

  // Portal adds the member's own Passkey to the member's Connect chain (PROTOCOL.md 12.35).
  {
    const memberKey = generateKeyPairSync("ed25519");
    const signing = createApp({
      db,
      config: readConfig({
        ...process.env,
        DATABASE_URL: databaseUrl.href,
        CONNECT_SEALING_KEY: "s".repeat(32),
        CONNECT_MEMBER_PUBLIC_KEYS: String(memberKey.publicKey.export({ format: "jwk" }).x),
        CONNECT_MEMBER_KEY: memberKey.privateKey
          .export({ format: "der", type: "pkcs8" })
          .toString("base64"),
      }),
      mailer: { async sendCode() {}, async sendNotice() {} },
    });
    const cose = Buffer.from(
      `a5010203262001215820${"11".repeat(32)}225820${"22".repeat(32)}`,
      "hex",
    );
    const create = (userId: string, credentialId: string) =>
      db.passkeyCredential.create({
        data: {
          userId,
          credentialId,
          publicKey: cose,
          counter: 0,
          transports: credential.transports,
          deviceType: credential.deviceType,
          backedUp: credential.backedUp,
        },
      });
    const mine = await create(user.id, `chain-${suffix}`);
    const theirs = await create(otherUser.id, `chain-other-${suffix}`);
    const link = {
      type: DEVICE_LINK_TYPE,
      userId: user.id,
      chainSeq: 2,
      prevHash: "A".repeat(43),
      newKey: {
        keyId: passkeyKeyId(cose),
        type: "webauthn",
        publicKey: cose.toString("base64url"),
        label: "iPhone",
      },
      label: "iPhone",
    };
    const chainLink = async (id: string, doc = link, on = signing, sent = cookie) => {
      const response = await on.request(`/api/v1/me/passkeys/${id}/chain-link`, {
        method: "POST",
        headers: {
          cookie: sent,
          origin: config.PUBLIC_ORIGIN,
          "content-type": "application/json",
        },
        body: JSON.stringify({ payload: Buffer.from(canonicalBytes(doc)).toString("base64url") }),
      });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    const refused = async (expected: [number, string], ...input: Parameters<typeof chainLink>) => {
      const { status, body } = await chainLink(...input);
      assert.deepEqual([status, body.error], expected);
    };
    const signed = await chainLink(mine.id);
    assert.equal(signed.status, 200);
    const signature = signed.body.signature as { type: string; keyId: string; signature: string };
    assert.equal(signature.type, "portal");
    assert.ok(
      verify(
        null,
        canonicalBytes(link),
        createPublicKey(memberKey.privateKey),
        Buffer.from(signature.signature, "base64url"),
      ),
    );
    await refused([400, "invalid_chain_link"], mine.id, { ...link, userId: otherUser.id });
    await refused([404, "not_found"], theirs.id);
    await refused([401, "unauthorized"], mine.id, link, signing, "");
    await refused([503, "member_key_not_configured"], mine.id, link, app);
    // The rule of adding a Passkey: any recent sign-in, and a strong one with two-factor on.
    const verified = (data: { verifiedAt?: Date; factor?: "EMAIL" | "PASSKEY" }) =>
      db.session.update({ where: { id: session.id }, data });
    await verified({ verifiedAt: new Date(Date.now() - 660_000) });
    await refused([403, "recent_login_required"], mine.id);
    await verified({ verifiedAt: new Date(), factor: "EMAIL" });
    assert.equal((await chainLink(mine.id)).status, 200);
    await db.totpCredential.create({
      data: { userId: user.id, secretCiphertext: "sealed", confirmedAt: new Date() },
    });
    await refused([403, "strong_factor_required"], mine.id);
    await db.totpCredential.delete({ where: { userId: user.id } });
    await verified({ factor: "PASSKEY" });
    const audit = await db.auditEvent.findMany({
      where: { actorId: user.id, action: "passkey.chain_link", targetId: mine.id },
    });
    assert.equal(audit.length, 2, "every signature is recorded, and no refusal");
    assert.deepEqual(audit[0]!.detail, {
      keyId: link.newKey.keyId,
      chainSeq: 2,
      memberKeyId: signature.keyId,
    });
    await db.passkeyCredential.deleteMany({ where: { id: { in: [mine.id, theirs.id] } } });
  }

  const login = await db.passkeyChallenge.create({
    data: {
      purpose: "AUTHENTICATE",
      challenge: randomUUID(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  authChallengeIds.push(login.id);
  const tokenHash = sessionDigest(sessionToken());
  const signIn = (challengeId: string, oldCounter = 0) =>
    finalizePasskeyLogin(db, {
      challengeId,
      credentialId: saved.id,
      userId: user.id,
      oldCounter,
      newCounter: 1,
      tokenHash,
      expiresAt: new Date(Date.now() + 600_000),
      userAgent: null,
      ipAddress: null,
    });

  await db.$executeRaw`ALTER TABLE "Session" ADD CONSTRAINT passkey_flow_test_failure CHECK ("authMethod" <> 'PASSKEY')`;
  try {
    await assert.rejects(signIn(login.id), "session failure must roll back challenge and counter");
    assert.equal(
      (await db.passkeyChallenge.findUniqueOrThrow({ where: { id: login.id } })).consumedAt,
      null,
    );
    assert.equal(
      (await db.passkeyCredential.findUniqueOrThrow({ where: { id: saved.id } })).counter,
      0,
    );
  } finally {
    await db.$executeRaw`ALTER TABLE "Session" DROP CONSTRAINT IF EXISTS passkey_flow_test_failure`;
  }
  assert.equal(await signIn(login.id), true);
  assert.equal(await signIn(login.id), false, "authentication challenge is one-use");
  assert.equal(await db.session.count({ where: { userId: user.id, authMethod: "PASSKEY" } }), 1);
  assert.equal(
    await db.session.count({
      where: { userId: user.id, authMethod: "PASSKEY", factor: "PASSKEY" },
    }),
    1,
    "a Passkey sign-in is a strong session",
  );

  const stale = await db.passkeyChallenge.create({
    data: {
      purpose: "AUTHENTICATE",
      challenge: randomUUID(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  authChallengeIds.push(stale.id);
  assert.equal(await signIn(stale.id), false, "stale authenticator counter must not sign in");
  assert.equal(
    (await db.passkeyChallenge.findUniqueOrThrow({ where: { id: stale.id } })).consumedAt,
    null,
  );

  // No global cap: stored challenges well past the old 1000-a-minute cap do not stop a sign-in.
  const fillerIds = Array.from({ length: 1200 }, () => randomUUID());
  authChallengeIds.push(...fillerIds);
  await db.passkeyChallenge.createMany({
    data: fillerIds.map((id) => ({
      id,
      purpose: "AUTHENTICATE",
      challenge: id,
      expiresAt: new Date(Date.now() + 120_000),
    })),
  });
  // The test app has no socket, so every request counts under one address: its per-address budget.
  await db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "passkey-options:" } } });
  forgetKnownLimits(db);
  const options = () =>
    app.request("/api/v1/auth/passkey/options", {
      method: "POST",
      headers: { origin: config.PUBLIC_ORIGIN },
    });
  for (let i = 0; i < LIMITS.passkeyOptions.limit; i++) {
    const response = await options();
    assert.equal(response.status, 200, `request ${i + 1} is within the address budget`);
    const body = (await response.json()) as { challengeId: string };
    authChallengeIds.push(body.challengeId);
  }
  assert.equal((await options()).status, 429, "an address past its budget is refused");
  const revokePath = (id: string) => `/api/v1/me/passkeys/${id}/revoke`;
  const revoke = (id: string, origin = config.PUBLIC_ORIGIN) =>
    app.request(revokePath(id), {
      method: "POST",
      headers: {
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${rawSessionToken}`,
        origin,
      },
    });
  assert.equal((await revoke(saved.id, "https://untrusted.example")).status, 403);
  assert.equal(
    (
      await app.request(revokePath(saved.id), {
        method: "POST",
        headers: { origin: config.PUBLIC_ORIGIN },
      })
    ).status,
    401,
  );
  assert.equal((await revoke(otherCredential.id)).status, 404);
  assert.equal((await revoke(saved.id)).status, 200);
  assert.equal((await revoke(saved.id)).status, 404);
  assert.equal(await db.passkeyCredential.count({ where: { id: saved.id } }), 0);
  assert.equal(await db.passkeyCredential.count({ where: { id: otherCredential.id } }), 1);
  assert.equal(
    await db.auditEvent.count({
      where: { actorId: user.id, action: "passkey.revoke", targetId: saved.id },
    }),
    1,
  );
  assert.equal(
    (
      await app.request("/api/v1/me/passkeys", {
        headers: { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${rawSessionToken}` },
      })
    ).status,
    200,
    "credential removal must not silently revoke existing sessions",
  );
  process.stdout.write(
    "Passkey rollback, replay, counter, issue limit, and owned revocation verified.\n",
  );
} finally {
  await db.passkeyChallenge.deleteMany({ where: { id: { in: authChallengeIds } } });
  await db.auditEvent.deleteMany({ where: { actorId: user.id } });
  if (otherUserId) await db.user.delete({ where: { id: otherUserId } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
