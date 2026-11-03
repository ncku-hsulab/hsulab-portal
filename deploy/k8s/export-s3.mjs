import { createRequire } from "node:module";
import { createWriteStream, createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
const { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, HeadBucketCommand } =
  createRequire("/app/package.json")("@aws-sdk/client-s3");
const root = "/exports/current";
const restore = process.argv[2] === "--restore";
const clients = {
  web: new S3Client({
    endpoint: "http://web-s3:9000",
    region: "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.WEB_S3_KEY,
      secretAccessKey: process.env.WEB_S3_SECRET,
    },
    maxAttempts: 3,
  }),
  portal: new S3Client({
    endpoint: "http://portal-s3:9000",
    region: "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.PORTAL_S3_KEY,
      secretAccessKey: process.env.PORTAL_S3_SECRET,
    },
    maxAttempts: 3,
  }),
};
const targets = [
  ["web", "hsulab-web-media"],
  ["portal", "hsulab-portal-application-icons"],
  ["portal", "hsulab-portal-mail-do-not-delete"],
];
await mkdir(root, { recursive: true });
let count = 0;
for (const [project, bucket] of targets) {
  const client = clients[project],
    dir = join(root, bucket),
    manifest = join(dir, "objects.json");
  await mkdir(join(dir, "objects"), { recursive: true });
  const previous = existsSync(manifest) ? JSON.parse(await readFile(manifest, "utf8")) : [];
  if (restore) {
    for (const record of previous) {
      // Object paths are generated hashes, never the sender's filename or S3 key.
      if (!/^[a-f0-9]{64}$/.test(record.file)) throw new Error("Invalid backup object path");
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: record.key,
          Body: createReadStream(join(dir, "objects", record.file)),
          ContentType: record.contentType,
          ContentDisposition: record.contentDisposition,
          ContentEncoding: record.contentEncoding,
          CacheControl: record.cacheControl,
          Metadata: record.metadata,
        }),
      );
      count++;
    }
    continue;
  }
  await client.send(new HeadBucketCommand({ Bucket: bucket }));
  const old = new Map(previous.map((r) => [r.key, r])),
    records = [];
  let token;
  do {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
    );
    for (const object of page.Contents ?? []) {
      const key = object.Key,
        file = createHash("sha256").update(key).digest("hex");
      const path = join(dir, "objects", file),
        cached = old.get(key);
      if (cached?.etag === object.ETag && existsSync(path)) records.push(cached);
      else {
        const value = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key, IfMatch: object.ETag }),
        );
        await pipeline(value.Body, createWriteStream(path + ".partial", { mode: 0o600 }));
        await rename(path + ".partial", path);
        records.push({
          key,
          file,
          etag: object.ETag,
          size: object.Size,
          contentType: value.ContentType,
          contentDisposition: value.ContentDisposition,
          contentEncoding: value.ContentEncoding,
          cacheControl: value.CacheControl,
          metadata: value.Metadata,
        });
      }
      count++;
    }
    token = page.NextContinuationToken;
  } while (token);
  await writeFile(manifest + ".partial", JSON.stringify(records), { mode: 0o600 });
  await rename(manifest + ".partial", manifest);
  for (const record of previous)
    if (!records.some((r) => r.file === record.file))
      await rm(join(dir, "objects", record.file), { force: true });
}
for (const client of Object.values(clients)) client.destroy();
console.log(
  JSON.stringify({ event: restore ? "backup.objects.restored" : "backup.objects.exported", count }),
);
