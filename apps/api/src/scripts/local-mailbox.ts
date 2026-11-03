import { randomBytes } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { exportJWK, generateKeyPair } from "jose";
import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { createDb } from "../lib/db.ts";
import { readConfig } from "../lib/config.ts";

// Explicit local operator setup. It neither creates users nor changes application roles.
const owner = process.argv[2];
if (!owner || process.argv.length !== 3)
  throw new Error("Usage: bun run inbox:setup OWNER_USERNAME");
const loopback = (host: string) => ["localhost", "127.0.0.1"].includes(host);
const config = readConfig();
const database = new URL(config.DATABASE_URL);
if (
  !loopback(database.hostname) ||
  database.pathname !== "/portal" ||
  !loopback(new URL(config.PUBLIC_ORIGIN).hostname) ||
  !config.S3_ENDPOINT ||
  !loopback(new URL(config.S3_ENDPOINT).hostname) ||
  !config.S3_ACCESS_KEY_ID ||
  !config.S3_SECRET_ACCESS_KEY
)
  throw new Error("Local Portal database, public origin and private S3 credentials are required");
if (config.MAILBOX_WORKER_ORIGIN && config.MAILBOX_WORKER_CHANNEL !== "development")
  throw new Error("Do not overwrite an existing production mailbox configuration");

const db = createDb(config.DATABASE_URL);
try {
  const user = await db.user.findUniqueOrThrow({ where: { username: owner } });
  if (user.status !== "ACTIVE" || !user.emailVerifiedAt)
    throw new Error("Select an active, verified development account");
  const bucket = config.S3_MAIL_BUCKET ?? "hsulab-portal-mail-local-do-not-delete";
  if (!bucket.includes("-local-")) throw new Error("Use a dedicated local mailbox bucket");
  const s3 = new S3Client({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY_ID!,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
    },
  });
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch (error) {
    if (!(error instanceof Error) || !["NotFound", "NoSuchBucket"].includes(error.name))
      throw error;
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  }
  const pair = await generateKeyPair("ES256", { extractable: true });
  const signing = config.MAILBOX_SIGNING_JWK ?? JSON.stringify(await exportJWK(pair.privateKey));
  const verification = config.MAILBOX_VERIFY_JWK ?? JSON.stringify(await exportJWK(pair.publicKey));
  const token = config.MAILBOX_STORAGE_TOKEN ?? randomBytes(32).toString("hex");
  const unusedProductionKey = await generateKeyPair("ES256", { extractable: true });
  const values = {
    MAILBOX_WORKER_ORIGIN: config.MAILBOX_WORKER_ORIGIN ?? "http://127.0.0.1:8788",
    MAILBOX_WORKER_CHANNEL: "development",
    MAILBOX_SIGNING_JWK: signing,
    MAILBOX_VERIFY_JWK: verification,
    MAILBOX_STORAGE_TOKEN: token,
    S3_MAIL_BUCKET: bucket,
  };
  const envPath = resolve(".env.local");
  let content = await readFile(envPath, "utf8");
  await mkdir("secrets/local", { recursive: true, mode: 0o700 });
  const backup = `secrets/local/environment-before-mailbox-${Date.now()}.env`;
  await copyFile(envPath, backup);
  await chmod(backup, 0o600);
  for (const [name, value] of Object.entries(values)) {
    if (/[\r\n']/.test(value)) throw new Error("Unsupported environment value");
    const line = `${name}='${value}'`;
    const existing = new RegExp(`^${name}=.*$`, "m");
    content = existing.test(content)
      ? content.replace(existing, () => line)
      : `${content.trimEnd()}\n${line}\n`;
  }
  readConfig({ ...process.env, ...values });
  await writeFile(envPath, content, { mode: 0o600 });
  await chmod(envPath, 0o600);
  await writeFile(
    "apps/inbound-mail/.dev.vars.local",
    [
      `STORAGE_TOKEN='${randomBytes(32).toString("hex")}'`,
      `ASSERTION_PUBLIC_JWK='${JSON.stringify(await exportJWK(unusedProductionKey.publicKey))}'`,
      "GMAIL_BACKUP_ADDRESS='unused@example.invalid'",
      `DEVELOPMENT_STORAGE_TOKEN='${token}'`,
      `DEVELOPMENT_ASSERTION_PUBLIC_JWK='${verification}'`,
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  await chmod("apps/inbound-mail/.dev.vars.local", 0o600);
  const address = `${user.username}.dev@hsulab.net`;
  await db.$transaction(async (tx) => {
    const existing = await tx.mailbox.findUnique({ where: { address } });
    if (existing && (existing.kind !== "personal" || existing.ownerId !== user.id))
      throw new Error("Existing mailbox ownership differs");
    const box =
      existing ??
      (await tx.mailbox.create({
        data: { label: user.displayName, address, kind: "personal", ownerId: user.id },
      }));
    await tx.mailboxAccess.upsert({
      where: { mailboxId_userId: { mailboxId: box.id, userId: user.id } },
      update: { canManage: true },
      create: { mailboxId: box.id, userId: user.id, canManage: true },
    });
    await tx.auditEvent.create({
      data: {
        action: "operator.local-mailbox.configure",
        targetType: "mailbox",
        targetId: box.id,
        outcome: "success",
      },
    });
  });
  console.log(
    "Local mailbox configured. Start inbox:dev and restart dev:api. No cloud resources were changed.",
  );
} finally {
  await db.$disconnect();
}
