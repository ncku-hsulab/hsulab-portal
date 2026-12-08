import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import { CreateBucketCommand, DeleteBucketCommand, S3Client } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { createApp } from "../src/app.ts";
import {
  cleanIconObjects,
  createIconStorage,
  processIcon,
} from "../src/features/application-icons/storage.ts";
import { readConfig } from "../src/lib/config.ts";
import { LIMITS } from "../src/lib/api-policy.ts";
import { forgetKnownLimits } from "../src/lib/rate-limit.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// One real DB/API/S3 check, only synthetic rows and a fresh private bucket on local/CI containers.
const url = new URL(process.env.DATABASE_URL ?? "");
if (
  url.host !== "127.0.0.1:55432" ||
  !["/portal_email_flow_test", "/portal_role_flow_test"].includes(url.pathname)
)
  throw new Error("Use the dedicated container test database");
if (process.env.S3_ENDPOINT !== "http://127.0.0.1:59000")
  throw new Error("Use the local/CI S3 container");
const prefix = `icons-${randomBytes(8).toString("hex")}`;
const config = readConfig({ ...process.env, S3_BUCKET: prefix });
const db = createDb(url.href);
const storage = createIconStorage(config);
if (!storage) throw new Error("Supply local/CI S3 credentials");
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
const users = [randomUUID(), randomUUID(), randomUUID()];
const tokens = users.map(() => sessionToken());
const appId = randomUUID();
const roleId = randomUUID();
let bucketCreated = false;
let reads = 0;
let failPut = false;
let failRemove = false;
let holdPut: ((id: string) => Promise<void>) | null = null;
const objects = new Set<string>();
const controlled = {
  async put(object: { id: string; applicationId: string }, bytes: Buffer) {
    if (failPut) throw new Error("Synthetic storage outage");
    objects.add(object.id);
    await storage.put(object, bytes);
    await holdPut?.(object.id);
  },
  async read(object: { id: string; applicationId: string }) {
    reads++;
    return storage.read(object);
  },
  async remove(object: { id: string; applicationId: string }) {
    if (failRemove) throw new Error("Synthetic cleanup outage");
    await storage.remove(object);
  },
};
const dependencies = {
  db,
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
  iconStorage: controlled,
};
const api = createApp(dependencies);
const second = createApp(dependencies);
function request(
  user: number | null,
  method = "GET",
  version?: string | null,
  body?: Buffer,
  target = api,
  origin = config.PUBLIC_ORIGIN,
  remove = false,
) {
  return target.request(
    `/api/v1/${method === "GET" ? "" : "admin/"}apps/${appId}/icon${remove ? "/remove" : ""}`,
    {
      method,
      headers: {
        origin,
        ...(user === null
          ? {}
          : { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[user]}` }),
        ...(version === undefined ? {} : { "if-match": version ?? "none" }),
        ...(body ? { "content-type": "application/octet-stream" } : {}),
      },
      ...(body ? { body: new Uint8Array(body) } : {}),
    },
  );
}
const current = async () =>
  (await db.application.findUniqueOrThrow({ where: { id: appId } })).iconId;
// Deleting the rows is not enough: each process also remembers subjects it saw over a limit.
const resetBudget = () => {
  forgetKnownLimits(db);
  return db.rateLimitBucket.deleteMany({ where: { key: { startsWith: "icon-upload" } } });
};
const windowEnd = () => new Date(Date.now() + 60_000);

try {
  // Readiness retry only for a newly started CI service.
  for (let attempt = 0; ; attempt++) {
    try {
      await s3.send(new CreateBucketCommand({ Bucket: prefix }), {
        abortSignal: AbortSignal.timeout(5000),
      });
      bucketCreated = true;
      break;
    } catch (error) {
      if (attempt === 10) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  const admin = await db.role.upsert({
    where: { key: "admin" },
    update: {},
    create: { key: "admin", label: "Administrator" },
  });
  const member = await db.role.upsert({
    where: { key: "member" },
    update: {},
    create: { key: "member", label: "Member" },
  });
  await db.role.create({ data: { id: roleId, key: prefix, label: prefix } });
  for (let index = 0; index < users.length; index++) {
    await db.user.create({
      data: {
        id: users[index]!,
        username: `${prefix}-${index}`,
        email: `${prefix}-${index}@example.invalid`,
        displayName: prefix,
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
        roles: {
          create:
            index === 0
              ? [{ roleId: admin.id }]
              : index === 1
                ? [{ roleId }, { roleId: member.id }]
                : [],
        },
        sessions: {
          create: {
            tokenHash: sessionDigest(tokens[index]!),
            authMethod: "EMAIL",
            expiresAt: new Date(Date.now() + 600_000),
          },
        },
      },
    });
  }
  await db.application.create({
    data: {
      id: appId,
      slug: prefix,
      name: prefix,
      category: prefix,
      type: "BOOKMARK",
      url: "https://docs.example/",
      enabled: true,
      directoryRoles: { create: { roleId } },
      roles: { create: { roleId } },
    },
  });
  const png = await sharp({
    create: { width: 240, height: 120, channels: 4, background: "#1e587a" },
  })
    .withMetadata()
    .png()
    .toBuffer();
  const processed = await processIcon(png);
  const metadata = await sharp(processed).metadata();
  assert.deepEqual([metadata.format, metadata.width, metadata.height], ["webp", 128, 128]);
  assert.equal(metadata.exif, undefined);
  const { data, info } = await sharp(processed)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(data[3], 0);
  assert.equal(data[(64 * info.width + 64) * info.channels + 3], 255);
  assert.equal(
    data[(20 * info.width + 64) * info.channels + 3],
    0,
    "Keep the original aspect ratio",
  );
  // An opaque, roughly square icon fills the tile; a transparent one keeps its margin.
  const corner = async (input: Buffer) => {
    const { data } = await sharp(await processIcon(input))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return data[3];
  };
  const square = (background: string) =>
    sharp({ create: { width: 300, height: 280, channels: 4, background } })
      .png()
      .toBuffer();
  assert.equal(await corner(await square("#1e587a")), 255, "An opaque square icon fills the tile");
  assert.equal(
    await corner(
      await sharp(await square("#1e587a"))
        .jpeg()
        .toBuffer(),
    ),
    255,
    "A JPEG square fills the tile",
  );
  assert.equal(
    await corner(await square("rgba(30,88,122,0.5)")),
    0,
    "A transparent logo keeps its margin",
  );
  for (const format of ["jpeg", "webp"] as const) {
    assert.equal(
      (await sharp(await processIcon(await sharp(png)[format]().toBuffer())).metadata()).width,
      128,
    );
  }
  const chunk = Buffer.alloc(20);
  chunk.writeUInt32BE(8);
  chunk.write("acTL", 4);
  chunk.writeUInt32BE(2, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 16)), 16);
  const apng = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
  const frames = Buffer.alloc(16 * 32 * 4, 255);
  frames.fill(0, 0, 16 * 16 * 4);
  const animated = await sharp(frames, {
    raw: { width: 16, height: 32, channels: 4, pageHeight: 16 },
  })
    .webp({ delay: [100, 100] })
    .toBuffer();
  for (const input of [
    Buffer.from('<svg onload="alert(1)"/>'),
    apng,
    animated,
    png.subarray(0, 60),
    Buffer.alloc(2_097_153),
  ])
    await assert.rejects(processIcon(input));
  const huge = await sharp({
    create: { width: 4001, height: 4000, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  await assert.rejects(processIcon(huge));
  assert.equal((await request(null, "POST", null, png)).status, 401);
  assert.equal(
    (await request(1, "POST", null, png)).status,
    404,
    "members cannot see others' apps",
  );
  assert.equal((await request(0, "POST", null, png, api, "https://evil.example")).status, 403);
  assert.equal((await request(0, "POST", undefined, png)).status, 400);
  assert.equal((await request(0, "POST", null, Buffer.alloc(2_097_153))).status, 413);
  assert.equal((await request(0, "POST", null, Buffer.from("<svg/>"))).status, 400);
  assert.equal((await request(0, "POST", null, png)).status, 200);
  const initial = (await current())!;
  const read = await request(1);
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("content-type"), "image/webp");
  assert.equal(read.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), processed);
  const before = reads;
  assert.equal((await request(null)).status, 401);
  assert.equal((await request(2)).status, 404);
  await db.application.update({ where: { id: appId }, data: { listed: false } });
  assert.equal((await request(1)).status, 404);
  assert.equal(reads, before, "Denied reads must not access S3");
  assert.equal((await request(0)).status, 200, "Admins can preview hidden drafts");
  await db.application.update({ where: { id: appId }, data: { listed: true, enabled: false } });
  assert.equal((await request(1)).status, 404);
  await db.application.update({ where: { id: appId }, data: { enabled: true } });
  const anonymous = await fetch(
    `${config.S3_ENDPOINT}/${prefix}/applications/${appId}/${initial}.webp`,
  );
  assert.equal(anonymous.status, 403);
  await anonymous.body?.cancel();
  failPut = true;
  assert.equal((await request(0, "POST", initial, png)).status, 503);
  failPut = false;
  assert.equal(await current(), initial, "Failed uploads preserve the active icon");
  assert.equal((await request(0, "POST", null, png)).status, 409);
  assert.equal(
    (await request(0, "POST", initial, png, createApp({ ...dependencies, iconStorage: null })))
      .status,
    503,
  );

  // Two API processes start from the same version; only one may publish its immutable object.
  await resetBudget();
  let putStarted!: () => void;
  let releasePut!: () => void;
  const held = new Promise<void>((resolve) => {
    putStarted = resolve;
  });
  const released = new Promise<void>((resolve) => {
    releasePut = resolve;
  });
  holdPut = async () => {
    putStarted();
    await released;
  };
  const slow = request(0, "POST", initial, png);
  await held;
  assert.equal(
    (await request(0, "POST", initial, png)).status,
    429,
    "Bound concurrent decoding per process",
  );
  holdPut = null;
  assert.equal((await request(0, "POST", initial, png, second)).status, 200);
  releasePut();
  assert.equal((await slow).status, 409);
  const active = (await current())!;
  assert.equal(
    (await request(0, "POST", initial, undefined, api, config.PUBLIC_ORIGIN, true)).status,
    409,
  );

  // Already used: all but one of everyone's budget, then of one person's.
  for (const key of ["icon-upload-all:all", `icon-upload:${users[0]}`]) {
    await resetBudget();
    const seed = (key.endsWith(":all") ? LIMITS.iconUploadAll : LIMITS.iconUpload).limit - 1;
    await db.rateLimitBucket.create({ data: { key, count: seed, windowEnd: windowEnd() } });
    const version = (await current())!;
    const race = await Promise.all([
      request(0, "POST", version, png),
      request(0, "POST", version, png, second),
    ]);
    assert.deepEqual(
      race.map((r) => r.status).sort(),
      [200, 429],
      "Atomic per-actor and global budgets",
    );
    assert.equal((await db.rateLimitBucket.findUniqueOrThrow({ where: { key } })).count, seed + 2);
  }
  assert.ok(active);
  await db.applicationIconObject.updateMany({
    where: { applicationId: appId, expiresAt: { not: null } },
    data: { expiresAt: new Date(0) },
  });
  failRemove = true;
  await cleanIconObjects(db, controlled, 1);
  const leased = await db.applicationIconObject.findFirstOrThrow({
    where: { applicationId: appId, expiresAt: { gt: new Date() } },
  });
  assert.ok(leased.expiresAt!.getTime() <= Date.now() + 301_000);
  failRemove = false;
  await db.applicationIconObject.update({
    where: { id: leased.id },
    data: { expiresAt: new Date(0) },
  });
  await Promise.all([cleanIconObjects(db, controlled), cleanIconObjects(db, controlled)]);
  assert.equal(
    await db.applicationIconObject.count({ where: { applicationId: appId } }),
    1,
    "Cleanup preserves attached icons and retries pending objects",
  );
  const last = (await current())!;
  assert.ok(await storage.read({ id: last, applicationId: appId }));
  assert.equal(
    (await request(0, "POST", last, undefined, api, config.PUBLIC_ORIGIN, true)).status,
    200,
  );
  assert.equal(await current(), null);
  assert.equal((await request(1)).status, 404);
  await cleanIconObjects(db, controlled);
  assert.equal(await storage.read({ id: last, applicationId: appId }), null);
  assert.equal(await db.applicationIconObject.count({ where: { applicationId: appId } }), 0);
  console.log(
    "Icons: real private S3, bounded raster conversion, authorization, CAS, atomic quotas and durable cleanup passed.",
  );
} finally {
  holdPut = null;
  await db.application.deleteMany({ where: { id: appId } });
  const recorded = await db.applicationIconObject.findMany({ where: { applicationId: appId } });
  for (const object of recorded) objects.add(object.id);
  for (const id of objects) await storage.remove({ id, applicationId: appId });
  await db.applicationIconObject.deleteMany({ where: { applicationId: appId } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.role.deleteMany({ where: { id: roleId } });
  await db.$disconnect();
  if (bucketCreated) await s3.send(new DeleteBucketCommand({ Bucket: prefix }));
  s3.destroy();
}
