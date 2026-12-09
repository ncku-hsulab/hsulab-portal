import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { generateKeyPair, exportJWK } from "jose";
import { signMailRequest, verifyMailRequest } from "../../../packages/mail-auth.ts";
import { createApp } from "../src/app.ts";
import { createDb } from "../src/lib/db.ts";
import { readConfig } from "../src/lib/config.ts";
import { sessionDigest, sessionToken, sessionCookieName } from "../src/lib/security.ts";
import {
  createMailStorage,
  ingestMail,
  purgeMail,
  htmlText,
} from "../src/features/mailbox/storage.ts";

const url = new URL(process.env.DATABASE_URL ?? "");
if (
  !isLocalTestHost(url.host) ||
  !["/portal_email_flow_test", "/portal_role_flow_test"].includes(url.pathname)
)
  throw new Error("Use the dedicated container test database");
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.S3_ENDPOINT ?? ""))
  throw new Error("Use the local/CI private S3 container");
const keys = await generateKeyPair("ES256", { extractable: true });
const privateKey = JSON.stringify(await exportJWK(keys.privateKey));
const publicKey = JSON.stringify(await exportJWK(keys.publicKey));
const prefix = `mail-${randomBytes(8).toString("hex")}`;
const config = readConfig({
  ...process.env,
  S3_BUCKET: prefix,
  S3_MAIL_BUCKET: prefix,
  MAILBOX_WORKER_ORIGIN: "https://mail.example",
  MAILBOX_SIGNING_JWK: privateKey,
  MAILBOX_VERIFY_JWK: publicKey,
  MAILBOX_STORAGE_TOKEN: randomBytes(32).toString("hex"),
});
const db = createDb(url.href);
const s3 = new S3Client({
  endpoint: config.S3_ENDPOINT!,
  region: config.S3_REGION,
  forcePathStyle: true,
  maxAttempts: 1,
  credentials: {
    accessKeyId: config.S3_ACCESS_KEY_ID!,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
  },
});
const storage = createMailStorage(config)!;
const users = [randomUUID(), randomUUID(), randomUUID()];
const sessions = users.map(() => randomUUID());
const cookie = sessionToken();
const boxes = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const messages = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const api = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const raw = Buffer.from(
  'From: Sender <sender@example.org>\r\nTo: arbitrary@example.org\r\nSubject: Lab <script>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Hello &amp; &#20013;</p><script>alert(1)</script><img src="https://tracking.example/pixel">\r\n--b\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename="report.txt"\r\nContent-Transfer-Encoding: base64\r\n\r\nYWJj\r\n--b--\r\n',
);
async function request(index: number, path: string, method = "GET", input?: object) {
  const body = input ? Buffer.from(JSON.stringify(input)) : new Uint8Array();
  const assertion = await signMailRequest(
    privateKey,
    { id: users[index]!, sessionId: sessions[index]! },
    method,
    path,
    body,
  );
  return api.request(`/api/v1/internal${path}`, {
    method,
    headers: {
      authorization: `Bearer ${config.MAILBOX_STORAGE_TOKEN}`,
      "x-mail-assertion": assertion,
      "content-type": "application/json",
    },
    ...(body.length ? { body: new Uint8Array(body) } : {}),
  });
}
let bucket = false;
try {
  await s3.send(new CreateBucketCommand({ Bucket: prefix }));
  bucket = true;
  for (const [index, id] of users.entries()) {
    await db.user.create({
      data: {
        id,
        username: `${prefix}-${index}`,
        email: `${prefix}-${index}@example.org`,
        displayName: "Synthetic mailbox check",
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
        sessions: {
          create: {
            id: sessions[index]!,
            tokenHash: sessionDigest(index === 0 ? cookie : sessionToken()),
            authMethod: "EMAIL",
            factor: "PASSKEY",
            expiresAt: new Date(Date.now() + 3600_000),
          },
        },
      },
    });
  }
  await db.mailbox.create({
    data: {
      id: boxes[0]!,
      label: "Synthetic personal",
      kind: "personal",
      ownerId: users[0]!,
      address: `${prefix}@hsulab.net`,
      access: { create: { userId: users[0]!, canManage: true } },
    },
  });
  await db.mailbox.create({
    data: {
      id: boxes[1]!,
      label: "Synthetic shared",
      kind: "shared",
      address: `${prefix}-shared@hsulab.net`,
      access: {
        create: [
          { userId: users[0]!, canManage: true },
          { userId: users[1]!, canManage: false },
        ],
      },
    },
  });
  await ingestMail(
    db,
    storage,
    { id: messages[0]!, recipient: `${prefix}@hsulab.net`, sender: "sender@example.org" },
    raw,
  );
  await ingestMail(
    db,
    storage,
    { id: messages[1]!, recipient: `${prefix}-shared@hsulab.net`, sender: "sender@example.org" },
    raw,
  );
  assert.equal((await request(2, `/mail/messages/${messages[0]}`)).status, 404);
  const inbox = await (await request(0, "/mail/messages?mailboxId=all")).json();
  assert.equal(inbox.items.length, 2);
  const detail = await (await request(0, `/mail/messages/${messages[0]}`)).json();
  assert.equal(detail.body, "Hello & 中");
  assert.ok(detail.html.includes("<p>Hello &amp; 中</p>"), "sanitized HTML is returned");
  assert.ok(!/script|tracking\.example/.test(detail.html), "no script or remote pixel");
  assert.equal(detail.remoteContentBlocked, true);
  assert.equal(inbox.items[0].html, null, "lists never carry HTML");
  assert.equal(detail.attachments.length, 1);
  const file = await request(
    0,
    `/mail/messages/${messages[0]}/attachments/${detail.attachments[0].id}`,
  );
  assert.equal(await file.text(), "abc");
  assert.match(file.headers.get("content-disposition")!, /^attachment/);
  assert.equal((await request(2, `/mail/messages/${messages[0]}/raw`)).status, 404);
  assert.equal(
    (await request(1, `/mail/messages/${messages[1]}/trash`, "POST", { version: 1 })).status,
    403,
  );
  assert.equal(
    (await request(0, `/mail/messages/${messages[0]}`, "DELETE", { version: 1 })).status,
    409,
  );
  const states = await Promise.all([
    request(0, `/mail/messages/${messages[0]}/state`, "PATCH", { version: 0, starred: true }),
    request(0, `/mail/messages/${messages[0]}/state`, "PATCH", { version: 0, read: true }),
  ]);
  assert.deepEqual(states.map((r) => r.status).sort(), [200, 409]);
  const trash = await request(0, `/mail/messages/${messages[0]}/trash`, "POST", { version: 1 });
  assert.equal(trash.status, 200);
  let current = await db.mailMessage.findUniqueOrThrow({ where: { id: messages[0]! } });
  assert.equal(current.purgeAfter!.getTime() - current.trashedAt!.getTime(), 30 * 86400_000);
  assert.equal((await (await request(0, "/mail/messages")).json()).items.length, 1);
  assert.equal(
    (await request(0, `/mail/messages/${messages[0]}/restore`, "POST", { version: 1 })).status,
    409,
  );
  assert.equal(
    (await request(0, `/mail/messages/${messages[0]}/restore`, "POST", { version: 2 })).status,
    200,
  );
  assert.equal(
    (await request(0, `/mail/messages/${messages[0]}/trash`, "POST", { version: 3 })).status,
    200,
  );
  let failRemove = true;
  const controlled = {
    ...storage,
    async remove(key: string) {
      if (failRemove) throw new Error("Synthetic outage");
      await storage.remove(key);
    },
  };
  assert.equal(await purgeMail(db, controlled, messages[0]!, 4, users[0]!), "pending");
  assert.equal(
    (await request(0, `/mail/messages/${messages[0]}/restore`, "POST", { version: 5 })).status,
    404,
  );
  failRemove = false;
  await db.mailMessage.update({
    where: { id: messages[0]! },
    data: { purgeLeaseUntil: new Date(Date.now() - 1) },
  });
  assert.equal(await purgeMail(db, controlled, messages[0]!), true);
  current = await db.mailMessage.findUniqueOrThrow({ where: { id: messages[0]! } });
  assert.deepEqual(current.objectKeys, []);
  assert.equal(current.subject, "");
  assert.equal((await request(0, `/mail/messages/${messages[1]}`)).status, 200);
  assert.equal(
    (await fetch(`${config.S3_ENDPOINT}/${prefix}/deliveries/${messages[1]}/original.eml`)).status,
    403,
  );
  await db.mailboxAccess.delete({
    where: { mailboxId_userId: { mailboxId: boxes[1]!, userId: users[1]! } },
  });
  assert.equal((await request(1, `/mail/messages/${messages[1]}`)).status, 404);

  // Placement follows the recipient on every read: mail for an unclaimed address sits in
  // quarantine, appears in a mailbox the moment one owns that address (no move step), and
  // stays with that mailbox (hidden, not back in quarantine) when it is disabled.
  const quarantine =
    (await db.mailbox.findFirst({
      where: { kind: "quarantine", address: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })) ??
    (await db.mailbox.create({
      data: { id: boxes[2]!, label: "Synthetic quarantine", kind: "quarantine" },
    }));
  await db.mailboxAccess.create({
    data: { mailboxId: quarantine.id, userId: users[2]!, canManage: true },
  });
  const late = `${prefix}-late@hsulab.net`;
  await ingestMail(
    db,
    storage,
    { id: messages[4]!, recipient: ` ${late.toUpperCase()} `, sender: "sender@example.org" },
    raw,
  );
  const listed = async (mailboxId: string) =>
    ((await (await request(2, `/mail/messages?mailboxId=${mailboxId}`)).json()).items ?? []).map(
      (item: { id: string; mailboxId: string }) => `${item.id}@${item.mailboxId}`,
    );
  assert.ok((await listed(quarantine.id)).includes(`${messages[4]}@${quarantine.id}`));
  await db.mailbox.create({
    data: {
      id: boxes[3]!,
      label: "Synthetic late",
      kind: "personal",
      ownerId: users[2]!,
      address: late,
      access: { create: { userId: users[2]!, canManage: true } },
    },
  });
  assert.ok(!(await listed(quarantine.id)).some((item: string) => item.startsWith(messages[4]!)));
  assert.deepEqual(await listed(boxes[3]!), [`${messages[4]}@${boxes[3]}`]);
  await db.mailbox.update({ where: { id: boxes[3]! }, data: { enabled: false } });
  assert.ok(!(await listed(quarantine.id)).some((item: string) => item.startsWith(messages[4]!)));
  assert.equal((await request(2, `/mail/messages/${messages[4]}`)).status, 404);
  await db.mailboxAccess.delete({
    where: { mailboxId_userId: { mailboxId: quarantine.id, userId: users[2]! } },
  });

  await db.session.update({ where: { id: sessions[0]! }, data: { revokedAt: new Date() } });
  assert.equal((await request(0, `/mail/mailboxes`)).status, 401);
  assert.equal((await api.request("/api/v1/mail/messages")).status, 401);
  assert.equal(
    (
      await api.request("/api/v1/mail/messages/x/trash", {
        method: "POST",
        headers: {
          cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${cookie}`,
          origin: "https://attacker.example",
          "content-type": "application/json",
        },
        body: "{}",
      })
    ).status,
    403,
  );
  const token = await signMailRequest(
    privateKey,
    { id: users[0]!, sessionId: sessions[0]! },
    "GET",
    "/mail/mailboxes",
    new Uint8Array(),
  );
  await assert.rejects(
    verifyMailRequest(publicKey, token, "GET", "/mail/messages", new Uint8Array()),
  );
  assert.equal(htmlText("<script>ignore</script><p>&lt;safe&gt;</p>"), "<safe>");
  await ingestMail(
    db,
    {
      ...storage,
      async put(key, body) {
        if (key.includes("/attachments/")) throw new Error("Synthetic attachment write failure");
        await storage.put(key, body);
      },
    },
    { id: messages[2]!, recipient: `${prefix}-shared@hsulab.net`, sender: "sender@example.org" },
    raw,
  );
  const fallback = await db.mailMessage.findUniqueOrThrow({ where: { id: messages[2]! } });
  assert.equal(fallback.ready, true);
  assert.equal(fallback.parseStatus, "raw_only");
  assert.deepEqual(fallback.attachments, []);
  assert.equal(
    await new Response((await storage.read(fallback.objectKeys[0]!)).stream).text(),
    raw.toString(),
  );
  await assert.rejects(
    ingestMail(
      db,
      storage,
      { id: messages[3]!, recipient: `${prefix}@hsulab.net`, sender: "sender@example.org" },
      raw,
      1,
    ),
    /mail_storage_quota/,
  );
  assert.equal(await db.mailMessage.count({ where: { id: messages[3]! } }), 0);
  console.log(
    "Mailbox DB/API/private S3: ACL, MIME, CAS, CSRF, trash, interrupted purge and recipient placement passed.",
  );
} finally {
  await db.auditEvent.deleteMany({
    where: { OR: [{ actorId: { in: users } }, { targetId: { in: messages } }] },
  });
  await db.mailMessage.deleteMany({ where: { id: { in: messages } } });
  await db.mailbox.deleteMany({ where: { id: { in: boxes } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  if (bucket) {
    const objects = await s3.send(new ListObjectsV2Command({ Bucket: prefix }));
    for (const item of objects.Contents ?? [])
      await s3.send(new DeleteObjectCommand({ Bucket: prefix, Key: item.Key! }));
    await s3.send(new DeleteBucketCommand({ Bucket: prefix }));
  }
  await db.$disconnect();
}
