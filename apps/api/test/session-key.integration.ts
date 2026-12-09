import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from "node:crypto";
import { createApp } from "../src/app.ts";
import { canonicalJson } from "../src/features/app-routes/gateway-config.ts";
import { promptLoginApproval } from "../src/features/cli-access/login-request.ts";
import { intakeEvents } from "../src/features/connect-bridge/notify.ts";
import type { Channels, Recipient } from "../src/features/notifications/channels.ts";
import { deliverNotifications } from "../src/features/notifications/delivery.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Login-bound browser signing (hsulab-connect PROTOCOL §12.3.2) and the prompts of §12.3.6.
// Run against its own empty database:
//   DATABASE_URL=…/portal_signing_p2_test (on 127.0.0.1:<port>) OTP_SECRET=… \
//   PUBLIC_ORIGIN=http://localhost:5174 node apps/api/test/session-key.integration.ts
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_signing_p2_test";
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "Session-key checks need an empty isolated user database");

const origin = new URL(config.PUBLIC_ORIGIN).origin;
const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
const b64url = (value: Buffer | Uint8Array) => Buffer.from(value).toString("base64url");
const app = createApp({
  db,
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
});

/** A software authenticator; ES256 signs Connect documents, RS256 only signs in. */
function authenticator(kind: "es256" | "rs256" = "es256") {
  if (kind === "rs256") {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = publicKey.export({ format: "jwk" });
    const n = Buffer.from(jwk.n!, "base64url");
    const e = Buffer.from(jwk.e!, "base64url");
    // {1: 3 (RSA), 3: -257 (RS256), -1: n, -2: e}
    const cose = Buffer.concat([
      Buffer.from([0xa4, 0x01, 0x03, 0x03, 0x39, 0x01, 0x00, 0x20, 0x59, 0x01, 0x00]),
      n,
      Buffer.from([0x21, 0x43]),
      e,
    ]);
    return { id: b64url(Buffer.from(randomUUID())), cose, privateKey };
  }
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  // {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    Buffer.from(jwk.x!, "base64url"),
    Buffer.from([0x22, 0x58, 0x20]),
    Buffer.from(jwk.y!, "base64url"),
  ]);
  return { id: b64url(Buffer.from(randomUUID())), cose, privateKey };
}

function assertion(key: { id: string; privateKey: KeyObject }, challenge: string, counter: number) {
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }),
  );
  const count = Buffer.alloc(4);
  count.writeUInt32BE(counter);
  const authenticatorData = Buffer.concat([
    createHash("sha256").update(rpID).digest(),
    Buffer.from([0x05]),
    count,
  ]);
  const signature = sign(
    "sha256",
    Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]),
    key.privateKey,
  );
  return {
    id: key.id,
    rawId: key.id,
    type: "public-key",
    response: {
      clientDataJSON: b64url(clientDataJSON),
      authenticatorData: b64url(authenticatorData),
      signature: b64url(signature),
    },
    clientExtensionResults: {},
  };
}

/** The browser's session key and its document for `nonce`, as the dashboard builds them. */
function sessionKey(nonce: string, overrides: Record<string, unknown> = {}) {
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({
    format: "jwk",
  });
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x!, "base64url"),
    Buffer.from(jwk.y!, "base64url"),
  ]);
  const second = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const now = Date.now();
  const bytes = Buffer.from(
    canonicalJson({
      type: "hsulab.session-key/1",
      publicKey: b64url(point),
      keyId: `sha256:${createHash("sha256").update(point).digest("hex")}`,
      label: "Safari · MacBook",
      nonce,
      issuedAt: second(now),
      expiresAt: second(now + 29 * 86_400_000),
      ...overrides,
    }),
    "utf8",
  );
  return {
    encoded: b64url(bytes),
    challenge: createHash("sha256").update(bytes).digest("base64url"),
  };
}

const post = (path: string, body: unknown, cookie?: string) =>
  app.request(`/api/v1${path}`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
type Options = { challengeId: string; options: { challenge: string } };
const signInOptions = async () =>
  (await (await post("/auth/passkey/options", {})).json()) as Options;

const suffix = randomUUID().slice(0, 8);
const newUser = (name: string) =>
  db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    },
  });
const user = await newUser("session-key");
const rsaUser = await newUser("session-key-rsa");

try {
  const signer = authenticator();
  const rsa = authenticator("rs256");
  for (const [owner, key] of [
    [user.id, signer],
    [rsaUser.id, rsa],
  ] as const)
    await db.passkeyCredential.create({
      data: {
        userId: owner,
        credentialId: key.id,
        publicKey: key.cose,
        counter: 0,
        transports: ["internal"],
        deviceType: "multiDevice",
        backedUp: true,
      },
    });
  let counter = 0;

  // ── sign-in: the assertion signs SHA-256 of the session-key document ──
  {
    const issued = await signInOptions();
    const key = sessionKey(issued.options.challenge);
    // Signing the plain challenge while sending a document is not a binding.
    const plain = await post("/auth/passkey/verify", {
      challengeId: issued.challengeId,
      credential: assertion(signer, issued.options.challenge, ++counter),
      sessionKey: key.encoded,
    });
    assert.equal(plain.status, 401);
    const wrongNonce = sessionKey("not-the-issued-challenge");
    const refused = await post("/auth/passkey/verify", {
      challengeId: issued.challengeId,
      credential: assertion(signer, wrongNonce.challenge, ++counter),
      sessionKey: wrongNonce.encoded,
    });
    assert.equal(refused.status, 400);
    assert.deepEqual(await refused.json(), { error: "invalid_session_key" });
    const stale = sessionKey(issued.options.challenge, { issuedAt: "2026-01-01T00:00:00Z" });
    assert.equal(
      (
        await post("/auth/passkey/verify", {
          challengeId: issued.challengeId,
          credential: assertion(signer, stale.challenge, ++counter),
          sessionKey: stale.encoded,
        })
      ).status,
      400,
    );
    assert.equal(await db.session.count({ where: { userId: user.id } }), 0);

    const bound = await post("/auth/passkey/verify", {
      challengeId: issued.challengeId,
      credential: assertion(signer, key.challenge, ++counter),
      sessionKey: key.encoded,
    });
    assert.equal(bound.status, 200, await bound.clone().text());
    const body = (await bound.json()) as Record<string, unknown>;
    assert.equal(body.id, user.id);
    assert.deepEqual(
      Object.keys(body).sort(),
      ["displayName", "email", "id", "recoveryRequired", "roles", "status", "username"],
      "nothing new is returned",
    );
    assert.equal(await db.session.count({ where: { userId: user.id } }), 1);
    // Still single use.
    const again = await post("/auth/passkey/verify", {
      challengeId: issued.challengeId,
      credential: assertion(signer, key.challenge, ++counter),
      sessionKey: key.encoded,
    });
    assert.equal(again.status, 401);
  }

  // ── without the field, sign-in is unchanged ──
  {
    const issued = await signInOptions();
    const response = await post("/auth/passkey/verify", {
      challengeId: issued.challengeId,
      credential: assertion(signer, issued.options.challenge, ++counter),
    });
    assert.equal(response.status, 200);
  }

  // ── a Passkey that cannot sign Connect documents signs in, but carries no session key ──
  {
    const issued = await signInOptions();
    const key = sessionKey(issued.options.challenge);
    const response = await post("/auth/passkey/verify", {
      challengeId: issued.challengeId,
      credential: assertion(rsa, key.challenge, 1),
      sessionKey: key.encoded,
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "passkey_cannot_sign" });
    assert.equal(await db.session.count({ where: { userId: rsaUser.id } }), 0);
    const plain = await post("/auth/passkey/verify", {
      challengeId: issued.challengeId,
      credential: assertion(rsa, issued.options.challenge, 2),
    });
    assert.equal(plain.status, 200);
  }

  // ── re-bind: 確認是你本人 with a Passkey and a new document ──
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(Date.now() - 3_600_000),
      expiresAt: new Date(Date.now() + 20 * 86_400_000),
    },
  });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  type ReauthOptions = Options & { sessionExpiresAt: string };
  const reauthOptions = async (with_: string) =>
    (await (await post("/me/reauth/passkey/options", {}, with_)).json()) as ReauthOptions;
  const verifiedRecently = async (id: string) =>
    (await db.session.findUniqueOrThrow({ where: { id } })).verifiedAt.getTime() >
    Date.now() - 60_000;
  {
    const issued = await reauthOptions(cookie);
    assert.equal(issued.sessionExpiresAt, session.expiresAt.toISOString());
    // A document that does not name this challenge proves nothing fresh.
    const wrongNonce = sessionKey("not-the-issued-challenge");
    const refused = await post(
      "/me/reauth/passkey/verify",
      {
        challengeId: issued.challengeId,
        credential: assertion(signer, wrongNonce.challenge, ++counter),
        sessionKey: wrongNonce.encoded,
      },
      cookie,
    );
    assert.equal(refused.status, 400);
    assert.deepEqual(await refused.json(), { error: "invalid_session_key" });
    // Production 2026-12-04: the browser asked for 30 days on a session with 25 left. 確認是你本人
    // still succeeds; only the re-bind is skipped.
    const long = sessionKey(issued.options.challenge);
    const tooLong = await post(
      "/me/reauth/passkey/verify",
      {
        challengeId: issued.challengeId,
        credential: assertion(signer, long.challenge, ++counter),
        sessionKey: long.encoded,
      },
      cookie,
    );
    assert.equal(tooLong.status, 200, await tooLong.clone().text());
    assert.equal(((await tooLong.json()) as Record<string, unknown>).sessionKeyBound, false);
    assert.ok(await verifiedRecently(session.id));
  }
  {
    const issued = await reauthOptions(cookie);
    const second = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
    const key = sessionKey(issued.options.challenge, {
      expiresAt: second(Date.parse(issued.sessionExpiresAt)),
    });
    const rebound = await post(
      "/me/reauth/passkey/verify",
      {
        challengeId: issued.challengeId,
        credential: assertion(signer, key.challenge, ++counter),
        sessionKey: key.encoded,
      },
      cookie,
    );
    assert.equal(rebound.status, 200, await rebound.clone().text());
    assert.equal(((await rebound.json()) as Record<string, unknown>).sessionKeyBound, true);
  }
  {
    // A Passkey that cannot sign still re-verifies; the re-bind is skipped.
    const rsaToken = sessionToken();
    const rsaSession = await db.session.create({
      data: {
        factor: "PASSKEY",
        userId: rsaUser.id,
        tokenHash: sessionDigest(rsaToken),
        authMethod: "PASSKEY",
        verifiedAt: new Date(Date.now() - 3_600_000),
        expiresAt: new Date(Date.now() + 20 * 86_400_000),
      },
    });
    const rsaCookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${rsaToken}`;
    const issued = await reauthOptions(rsaCookie);
    const second = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
    const key = sessionKey(issued.options.challenge, {
      expiresAt: second(Date.now() + 10 * 86_400_000),
    });
    const response = await post(
      "/me/reauth/passkey/verify",
      {
        challengeId: issued.challengeId,
        credential: assertion(rsa, key.challenge, 3),
        sessionKey: key.encoded,
      },
      rsaCookie,
    );
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(((await response.json()) as Record<string, unknown>).sessionKeyBound, false);
    assert.ok(await verifiedRecently(rsaSession.id));
  }

  // ── connect.signing_request: pushed to the person's other devices only ──
  const otherToken = sessionToken();
  const otherSession = await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(otherToken),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  await db.pushSubscription.createMany({
    data: [
      { sessionId: session.id, label: "requester" },
      { sessionId: otherSession.id, label: "phone" },
      { sessionId: null, label: "older" },
    ].map((row, index) => ({
      userId: user.id,
      endpoint: `https://push.example.test/${suffix}/${index}`,
      p256dh: "x".repeat(87),
      auth: "y".repeat(22),
      ...row,
    })),
  });
  const requestId = randomUUID();
  const intake = await db.$transaction((tx) =>
    intakeEvents(tx, { connectOrigin: "https://connect.hsulab.test", secret: "s".repeat(43) }, [
      {
        id: `signing-request-${suffix}`,
        topic: "connect.signing_request",
        recipient: user.id,
        data: {
          requestId,
          deviceLabel: "Safari · MacBook",
          documentKind: "machine-policy",
          machineName: "gpu-01",
          excludeSid: session.id,
        },
      },
      {
        id: `session-signed-${suffix}`,
        topic: "connect.session_signed",
        recipient: user.id,
        data: { deviceLabel: "Safari · MacBook", documentKind: "other", highRisk: false },
      },
      {
        id: `bad-signed-${suffix}`,
        topic: "connect.session_signed",
        recipient: user.id,
        data: { deviceLabel: "Safari · MacBook", documentKind: "device-link", highRisk: false },
      },
    ]),
  );
  assert.deepEqual(intake.accepted, [`signing-request-${suffix}`, `session-signed-${suffix}`]);
  assert.deepEqual(intake.dropped, [{ id: `bad-signed-${suffix}`, reason: "invalid_event" }]);
  const queued = await db.notificationDelivery.findMany({
    where: { notification: { recipientId: user.id } },
    select: { channel: true, notification: { select: { topic: true } } },
  });
  assert.deepEqual(
    queued.map((row) => `${row.notification.topic}:${row.channel}`).sort(),
    ["connect.session_signed:PUSH", "connect.signing_request:PUSH"],
    "push and the bell, never email",
  );
  const pushed: { devices: string[]; title: string; actions: unknown }[] = [];
  const channels: Channels = {
    EMAIL: {
      respectsQuietHours: false,
      async send() {
        throw new Error("no email for these topics");
      },
    },
    PUSH: {
      respectsQuietHours: true,
      async send(recipient: Recipient, message) {
        pushed.push({
          devices: recipient.devices.map((device) => device.endpoint.split("/").at(-1)!).sort(),
          title: message.title,
          actions: message.actions,
        });
        return { status: "sent" };
      },
    },
  };
  await deliverNotifications(db, { channels, origin: config.PUBLIC_ORIGIN });
  const request = pushed.find((item) => item.title.startsWith("核准"));
  assert.ok(request);
  assert.deepEqual(request.devices, ["1", "2"], "the requesting session's device is skipped");
  assert.deepEqual(request.actions, [{ action: "view", title: "查看", kind: "open" }]);
  const signed = pushed.find((item) => item.title.endsWith("剛簽署了變更"));
  assert.deepEqual(signed?.devices, ["0", "1", "2"]);

  // ── cli.login_request: only active accounts, at most five per ten minutes ──
  const prompt = (hint: string, code: string) =>
    promptLoginApproval(db, { hint, userCode: code, deviceName: "lab-pc" });
  assert.equal(await prompt(`nobody-${suffix}`, "BBBB-BBBB"), false);
  const codes = ["BCDF-GHJK", "BCDF-GHJL", "BCDF-GHJM", "BCDF-GHJN", "BCDF-GHJP", "BCDF-GHJQ"];
  const outcomes = [];
  for (const code of codes) outcomes.push(await prompt(user.email.toUpperCase(), code));
  assert.deepEqual(outcomes, [true, true, true, true, true, false]);
  const latest = await db.notification.findFirstOrThrow({
    where: { recipientId: user.id, topic: "cli.login_request" },
    orderBy: { createdAt: "desc" },
  });
  assert.match(latest.url, /^\/device\?user_code=BCDF-GHJ[KLMNP]&match=1$/);
  await db.user.update({ where: { id: rsaUser.id }, data: { status: "DISABLED" } });
  assert.equal(await prompt(rsaUser.username, "CCCC-CCCC"), false, "inactive accounts get none");

  console.log("session-key integration: ok");
} finally {
  await db.notification.deleteMany({ where: { recipientId: { in: [user.id, rsaUser.id] } } });
  await db.connectNotifyEvent.deleteMany({ where: { id: { endsWith: suffix } } });
  await db.user.deleteMany({ where: { id: { in: [user.id, rsaUser.id] } } });
  await db.$disconnect();
}
