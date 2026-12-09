import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { accessParts } from "../src/features/gateway/access-state.ts";
import { createPortalSession } from "../src/features/gateway-guests/store.ts";
import { createPushChannel } from "../src/features/notifications/channels.ts";
import { deliverNotifications } from "../src/features/notifications/delivery.ts";
import type { PushPayload } from "../src/features/notifications/web-push.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// 登出 ends every sign-in this browser holds, and pushes skip the device that started them.
// Its own migrated database, so delivery passes only see this test's rows. Run:
//   DATABASE_URL=postgres://…@127.0.0.1:<port>/postgres OTP_SECRET=… \
//   PUBLIC_ORIGIN=http://localhost:5174 node apps/api/test/sign-out.integration.ts
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against a local container");
databaseUrl.pathname = "/portal_sign_out_test";
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  OIDC_STORAGE_KEY: "sign-out-integration-storage-key-0123456789",
});
const db = createDb(databaseUrl.href);
const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 8);
const memberCookie = sessionCookieName(config.PUBLIC_ORIGIN);
const guestCookie = "hsulab_guest_dev";

const user = await db.user.create({
  data: {
    username: `out-${suffix}`,
    email: `out-${suffix}@hsulab.test`,
    displayName: "Out",
    status: "ACTIVE",
    emailVerifiedAt: new Date(),
  },
});

/** A signed-in browser of `user` with a push subscription of its own. */
async function device(label: string) {
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  const subscription = await db.pushSubscription.create({
    data: {
      userId: user.id,
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
      p256dh: "p",
      auth: "a",
      label,
      sessionId: session.id,
    },
  });
  return { token, session, subscription };
}

const call = (path: string, cookie: string, method = "GET") =>
  app.request(`/api/v1${path}`, {
    method,
    headers: {
      cookie,
      origin,
      "x-requested-with": "XMLHttpRequest",
      ...(method === "GET" ? {} : { "content-type": "application/json" }),
    },
    ...(method === "GET" ? {} : { body: "{}" }),
  });

const application = await db.application.create({
  data: {
    slug: `out-${suffix}`,
    name: "Out app",
    category: "tools",
    type: "BOOKMARK",
    url: `https://out-${suffix}.apps.hsulab.test/`,
  },
});
const route = await db.appRoute.create({
  data: {
    hostnameLabel: `out-${suffix}`,
    applicationId: application.id,
    upstreamScheme: "http",
    upstreamHost: "10.0.0.9",
    upstreamPort: 8080,
    externalsEnabled: true,
    sourceAllowlist: [],
  },
});

try {
  // ── 登出 from a browser that holds a member sign-in and a guest sign-in ──
  const laptop = await device("laptop");
  const phone = await device("phone");
  const memberApp = await db.gatewaySession.create({
    data: {
      tokenHash: `member-app-${suffix}`,
      userId: user.id,
      routeId: route.id,
      sessionId: laptop.session.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const guest = await db.externalPerson.create({ data: { email: `guest-${suffix}@example.test` } });
  const grant = await db.externalGrant.create({
    data: {
      routeId: route.id,
      email: guest.email,
      subject: `external:${suffix}`,
      personId: guest.id,
      source: "INVITE",
    },
  });
  const portal = await db.$transaction((tx) =>
    createPortalSession(tx, guest.id, { seconds: 86_400, persistent: true }, null),
  );
  const guestApp = await db.externalSession.create({
    data: {
      tokenHash: `guest-app-${suffix}`,
      personId: guest.id,
      routeId: route.id,
      grantId: grant.id,
      portalSessionId: portal.session.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const both = `${memberCookie}=${laptop.token}; ${guestCookie}=${portal.value}`;
  assert.equal((await call("/guest/me", both)).status, 200, "the guest sign-in works before");

  const out = await call("/auth/logout", both, "POST");
  assert.equal(out.status, 200);
  const cleared = out.headers.getSetCookie();
  for (const name of [memberCookie, guestCookie, "hsulab_mfa", "hsulab_signin"])
    assert.ok(
      cleared.some((cookie) => cookie.startsWith(`${name}=;`) && /Max-Age=0/i.test(cookie)),
      `${name} is cleared`,
    );

  // The member sign-in and its app session end; the other device stays signed in.
  assert.ok((await db.session.findUniqueOrThrow({ where: { id: laptop.session.id } })).revokedAt);
  assert.equal(
    (await db.session.findUniqueOrThrow({ where: { id: phone.session.id } })).revokedAt,
    null,
  );
  assert.equal((await call("/me", `${memberCookie}=${laptop.token}`)).status, 401);
  assert.equal((await call("/me", `${memberCookie}=${phone.token}`)).status, 200);
  const live = await accessParts.sessions(db);
  assert.ok(!live.some((row) => row.tokenHash === memberApp.tokenHash), "its app session ends");
  // The guest sign-in and every app session it opened end too: 登出 never lands on its page.
  assert.ok(
    (await db.externalPortalSession.findUniqueOrThrow({ where: { id: portal.session.id } }))
      .revokedAt,
  );
  assert.equal(await db.externalSession.count({ where: { id: guestApp.id } }), 0);
  assert.equal((await call("/guest/me", `${guestCookie}=${portal.value}`)).status, 401);
  // This browser stops getting the account's pushes; the other device keeps its own.
  assert.equal(await db.pushSubscription.count({ where: { id: laptop.subscription.id } }), 0);
  assert.equal(await db.pushSubscription.count({ where: { id: phone.subscription.id } }), 1);
  assert.ok(
    await db.auditEvent.findFirst({
      where: { action: "auth.logout", targetId: laptop.session.id, actorId: user.id },
    }),
  );

  // A browser with only a guest sign-in, or with nothing, gets the same clean answer.
  const onlyGuest = await db.$transaction((tx) =>
    createPortalSession(tx, guest.id, { seconds: 86_400, persistent: false }, null),
  );
  assert.equal(
    (await call("/auth/logout", `${guestCookie}=${onlyGuest.value}`, "POST")).status,
    200,
  );
  assert.equal((await call("/guest/me", `${guestCookie}=${onlyGuest.value}`)).status, 401);
  assert.equal((await call("/auth/logout", "", "POST")).status, 200);

  // ── Revoking a device from 登入裝置 also stops its pushes ──
  const tablet = await device("tablet");
  assert.equal(
    (
      await call(
        `/me/sessions/${tablet.session.id}/revoke`,
        `${memberCookie}=${phone.token}`,
        "POST",
      )
    ).status,
    200,
  );
  assert.equal(await db.pushSubscription.count({ where: { id: tablet.subscription.id } }), 0);

  // ── A push skips the device whose own action caused it ──
  const desk = await device("desk");
  const passkey = await db.passkeyCredential.create({
    data: {
      userId: user.id,
      credentialId: `cred-${suffix}`,
      publicKey: Buffer.from("key"),
      counter: 0,
      transports: [],
      deviceType: "singleDevice",
      backedUp: false,
    },
  });
  // The phone removes a Passkey: the phone's page shows it, the desk is told.
  const removed = await call(
    `/me/passkeys/${passkey.id}/revoke`,
    `${memberCookie}=${phone.token}`,
    "POST",
  );
  assert.equal(removed.status, 200);
  const notice = await db.notification.findFirstOrThrow({
    where: { recipientId: user.id, topic: "security.passkey_removed" },
  });
  assert.deepEqual(notice.originSessionIds, [phone.session.id]);
  const sent: { endpoint: string; payload: PushPayload }[] = [];
  const push = createPushChannel(
    db,
    async (target, payload) => {
      sent.push({ endpoint: target.endpoint, payload });
      return "sent";
    },
    true,
  );
  const unused = { respectsQuietHours: false, send: async () => ({ status: "sent" as const }) };
  await deliverNotifications(db, { channels: { EMAIL: unused, PUSH: push }, origin });
  const told = sent.filter((item) => item.payload.title.includes("Passkey"));
  assert.deepEqual(
    told.map((item) => item.endpoint),
    [desk.subscription.endpoint],
    "only the other device gets the push",
  );
  assert.ok(await db.notification.findFirst({ where: { id: notice.id, archivedAt: null } }));

  // With only the acting device subscribed, the push is skipped (no silent push to hide).
  await db.pushSubscription.delete({ where: { id: desk.subscription.id } });
  const second = await db.passkeyCredential.create({
    data: {
      userId: user.id,
      credentialId: `cred2-${suffix}`,
      publicKey: Buffer.from("key"),
      counter: 0,
      transports: [],
      deviceType: "singleDevice",
      backedUp: false,
    },
  });
  sent.length = 0;
  assert.equal(
    (await call(`/me/passkeys/${second.id}/revoke`, `${memberCookie}=${phone.token}`, "POST"))
      .status,
    200,
  );
  await deliverNotifications(db, { channels: { EMAIL: unused, PUSH: push }, origin });
  assert.deepEqual(sent, []);
  const delivery = await db.notificationDelivery.findFirstOrThrow({
    where: { channel: "PUSH", notification: { subjectId: second.id } },
  });
  assert.equal(delivery.state, "SKIPPED");
  assert.equal(delivery.errorCode, "no_device");

  console.log("sign-out and push targeting: all checks passed");
} finally {
  await db.externalPerson.deleteMany({ where: { email: { endsWith: `${suffix}@example.test` } } });
  await db.user.deleteMany({ where: { id: user.id } });
  await db.appRoute.deleteMany({ where: { id: route.id } });
  await db.application.deleteMany({ where: { id: application.id } });
  await db.$disconnect();
}
