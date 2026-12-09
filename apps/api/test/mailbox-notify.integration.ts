import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDb } from "../src/lib/db.ts";
import { readConfig } from "../src/lib/config.ts";
import { mailboxWhere } from "../src/features/mailbox/access.ts";
import { mailboxReaders, noticeNewMail } from "../src/features/mailbox/new-mail.ts";
import { ingestMail, type MailStorage } from "../src/features/mailbox/storage.ts";
import { catalog } from "../src/features/notifications/catalog.ts";
import { createEmailChannel, createPushChannel } from "../src/features/notifications/channels.ts";
import { deliverNotifications } from "../src/features/notifications/delivery.ts";
import type { PushPayload, PushTarget } from "../src/features/notifications/web-push.ts";

// Its own database: new mail notifies everyone who can read the mailbox, in one batch.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_mailpush_test";
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0 || (await db.mailbox.count()) !== 0)
  throw new Error("Mailbox notification database must be empty");
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });

// Only `put` is used while a message is ingested; the bytes stay in memory here.
const stored = new Map<string, Uint8Array>();
const storage = {
  async put(key: string, body: Uint8Array) {
    stored.set(key, body);
  },
} as unknown as MailStorage;

async function role(key: string) {
  return db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
}
async function person(
  name: string,
  roles: string[] = [],
  status: "ACTIVE" | "DISABLED" | "PENDING" = "ACTIVE",
) {
  return db.user.create({
    data: {
      username: name,
      email: `${name}@hsulab.test`,
      displayName: name,
      status,
      emailVerifiedAt: new Date(),
      roles: { create: (await Promise.all(roles.map(role))).map((row) => ({ roleId: row.id })) },
      pushSubscriptions: {
        create: {
          endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
          p256dh: "p256dh",
          auth: "auth",
          label: `${name} 的瀏覽器`,
        },
      },
    },
  });
}
const raw = (to: string, subject: string) =>
  Buffer.from(
    `From: 王小明 <ming@example.org>\r\nTo: ${to}\r\nSubject: ${subject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nSECRET BODY that must never leave the mailbox.\r\n`,
  );
async function deliver(to: string, subject: string): Promise<string> {
  const id = randomUUID();
  await ingestMail(
    db,
    storage,
    { id, recipient: to, sender: "ming@example.org" },
    raw(to, subject),
  );
  return id;
}
const notified = async (messageId: string) =>
  db.notification.findMany({
    where: { topic: "mailbox.new_message", subjectId: messageId },
    include: { deliveries: true },
    orderBy: { recipientId: "asc" },
  });
const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();

try {
  const owner = await person("owner");
  const alice = await person("alice");
  const bob = await person("bob", ["lab-member"]);
  const carol = await person("carol", ["lab-member"], "DISABLED");
  const dave = await person("dave", ["lab-member"], "PENDING");
  const eve = await person("eve", ["other"]);
  const frank = await person("frank");
  const keeper = await person("keeper", ["mail-admin"]);
  const memberRole = await role("lab-member");
  const adminRole = await role("mail-admin");

  const personal = await db.mailbox.create({
    data: {
      label: "Owner",
      address: "owner@hsulab.test",
      kind: "personal",
      ownerId: owner.id,
      // frank has an access row, but a personal mailbox is only ever its owner's.
      access: { create: [{ userId: owner.id, canManage: true }, { userId: frank.id }] },
    },
  });
  const shared = await db.mailbox.create({
    data: {
      label: "實驗室",
      address: "lab@hsulab.test",
      kind: "shared",
      // bob holds the role and has a grant: still one notification.
      access: { create: [{ userId: alice.id }, { userId: bob.id }, { userId: carol.id }] },
      roleAccess: { create: { roleId: memberRole.id } },
    },
  });
  const quarantine = await db.mailbox.create({
    data: {
      label: "隔離匣",
      kind: "quarantine",
      roleAccess: { create: { roleId: adminRole.id, canManage: true } },
    },
  });
  const disabled = await db.mailbox.create({
    data: {
      label: "Old",
      address: "old@hsulab.test",
      kind: "shared",
      enabled: false,
      access: { create: { userId: alice.id } },
    },
  });

  // The one-query reader set matches the read rule (access.ts) for every account and box.
  const everyone = [owner, alice, bob, carol, dave, eve, frank, keeper];
  for (const box of [personal, shared, quarantine, disabled]) {
    const expected: string[] = [];
    for (const user of everyone)
      if (
        user.status === "ACTIVE" &&
        (await db.mailbox.count({ where: { id: box.id, ...mailboxWhere(user.id) } }))
      )
        expected.push(user.id);
    assert.deepEqual(await mailboxReaders(db, box.id), expected.sort(), box.label);
  }
  assert.deepEqual(await mailboxReaders(db, shared.id), ids([alice, bob]));

  // A shared mailbox with a role grant: one notification per eligible reader, push only.
  const team = await deliver("Lab@HsuLab.test", "會議時間");
  const rows = await notified(team);
  assert.deepEqual(rows.map((row) => row.recipientId).sort(), ids([alice, bob]));
  for (const row of rows) {
    assert.equal(row.category, "mailbox");
    assert.equal(row.url, `/mailbox/m/${team}`);
    assert.equal(row.dedupeKey, `mailbox.new_message:${team}:${row.recipientId}`);
    assert.ok(row.archivedAt, "the bell stays quiet by default");
    assert.deepEqual(
      row.deliveries.map((delivery) => delivery.channel),
      ["PUSH"],
      "push only; mail is never copied into an email",
    );
    assert.deepEqual(row.data, {
      address: "lab@hsulab.test",
      label: "實驗室",
      recipient: "lab@hsulab.test",
      senderName: "王小明",
      sender: "ming@example.org",
      subject: "會議時間",
    });
    assert.doesNotMatch(JSON.stringify(row), /SECRET BODY/);
  }

  // The batch: one reader query and one insert, however many readers there are.
  const calls: string[] = [];
  const message = await db.mailMessage.findUniqueOrThrow({ where: { id: team } });
  await db.$transaction(async (tx) => {
    const counted = new Proxy(tx, {
      get(target, key) {
        const value = Reflect.get(target, key) as unknown;
        if (key === "$queryRaw")
          return (...args: unknown[]) => {
            calls.push("$queryRaw");
            return (value as (...input: unknown[]) => unknown).apply(target, args);
          };
        if (key === "notification")
          return new Proxy(value as object, {
            get(model, method) {
              const fn = Reflect.get(model, method) as unknown;
              if (typeof fn !== "function") return fn;
              return (...args: unknown[]) => {
                calls.push(`notification.${String(method)}`);
                return (fn as (...input: unknown[]) => unknown).apply(model, args);
              };
            },
          });
        return value;
      },
    });
    assert.equal(await noticeNewMail(counted, message), 0, "a retry adds nothing");
  });
  assert.deepEqual(calls, ["$queryRaw", "notification.createManyAndReturn"]);

  // A personal mailbox notifies only its owner; disabled mailboxes notify no one.
  assert.deepEqual(
    (await notified(await deliver("owner@hsulab.test", "私人"))).map((row) => row.recipientId),
    [owner.id],
  );
  assert.equal((await notified(await deliver("old@hsulab.test", "停用"))).length, 0);

  // Unknown addresses land in quarantine, and its role holders are told.
  const stray = await deliver("typo@hsulab.test", "打錯字");
  const strayRows = await notified(stray);
  assert.deepEqual(
    strayRows.map((row) => row.recipientId),
    [keeper.id],
  );
  assert.equal(
    catalog.get("mailbox.new_message")!.render(strayRows[0]!.data as never, {
      actorName: null,
      timeZone: "Asia/Taipei",
    }).title,
    "新信件 · 隔離匣（typo@hsulab.test）",
  );

  // Someone who switched mailbox push off gets nothing (the bell is off by default too).
  await db.notificationPreference.create({
    data: { userId: alice.id, category: "mailbox", channel: "PUSH", enabled: false },
  });
  assert.deepEqual(
    (await notified(await deliver("lab@hsulab.test", "第二封"))).map((row) => row.recipientId),
    [bob.id],
  );

  // The delivery job sends every push, several at once, through a mocked push service.
  const sent: { to: string; payload: PushPayload }[] = [];
  let inFlight = 0;
  let mostAtOnce = 0;
  const push = createPushChannel(
    db,
    async (target: PushTarget, payload: PushPayload) => {
      inFlight++;
      mostAtOnce = Math.max(mostAtOnce, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 30));
      inFlight--;
      sent.push({ to: target.endpoint.split("/").at(-1)!, payload });
      return "sent";
    },
    true,
  );
  // keeper is in quiet hours (in UTC, around now): their push waits.
  const minute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
  await db.notificationSettings.create({
    data: {
      userId: keeper.id,
      quietStart: (minute + 1380) % 1440,
      quietEnd: (minute + 60) % 1440,
      timeZone: "UTC",
    },
  });
  const counts = await deliverNotifications(db, {
    channels: {
      PUSH: push,
      EMAIL: createEmailChannel(config, { async sendCode() {}, async sendNotice() {} }),
    },
    topics: catalog,
    origin: config.PUBLIC_ORIGIN,
  });
  const pending = await db.notificationDelivery.findMany({
    include: { notification: { select: { recipientId: true } } },
  });
  assert.equal(counts.push, pending.length, "every claimed push was handled");
  assert.equal(counts.email, 0);
  assert.ok(mostAtOnce > 1, "pushes are sent concurrently");
  // alice switched push off after her first one was queued: the current choice wins.
  const sentTo = sent.map((item) => item.to).sort();
  assert.deepEqual(sentTo, ["bob", "bob", "owner"]);
  for (const row of pending)
    assert.equal(
      row.state,
      row.notification.recipientId === keeper.id
        ? "PENDING"
        : row.notification.recipientId === alice.id
          ? "SKIPPED"
          : "SENT",
      "quiet hours hold the keeper's push",
    );
  const first = sent.find((item) => item.payload.url === `/mailbox/m/${team}`)!;
  assert.equal(first.payload.title, "新信件 · lab@hsulab.test");
  assert.equal(first.payload.body, "王小明 <ming@example.org>\n會議時間");
  assert.doesNotMatch(JSON.stringify(sent), /SECRET BODY/);
  console.log("mailbox notifications: ok");
} finally {
  await db.$disconnect();
}
