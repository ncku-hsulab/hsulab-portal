import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import PostalMime from "postal-mime";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { noticeNewMail } from "./new-mail.ts";
import { canonicalAddress } from "./placement.ts";
import { MAIL_HTML_SANITIZER, sanitizeMailHtml } from "./mail-html.ts";

export const maxMailBytes = 25 * 1024 * 1024;
export const storedAttachmentSchema = z.object({
  id: z.uuid(),
  key: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  available: z.boolean(),
});
export const storedAttachments = z.array(storedAttachmentSchema).max(100);

/**
 * Removes every `open … close` span, leftmost first, like `replace(/open[\s\S]*?close/g, "")`
 * but in linear time: an open with no close after it ends the scan, since no later open can
 * close either. `open` and `close` are literal-only patterns with the global flag.
 */
function stripSpans(input: string, open: RegExp, close: RegExp): string {
  let output = "";
  let index = 0;
  while (index < input.length) {
    open.lastIndex = index;
    const start = open.exec(input);
    if (!start) break;
    close.lastIndex = start.index + start[0].length;
    const end = close.exec(input);
    if (!end) break;
    output += input.slice(index, start.index);
    index = end.index + end[0].length;
  }
  return output + input.slice(index);
}

/** Plain-text projection for previews, search and text-only reading. */
export function htmlText(html: string) {
  // ponytail: text projection only; the MIME download retains original formatting.
  // Comments (incl. Outlook conditionals), the doctype and the head never reach the text.
  // Linear scans: sender-controlled HTML must not make the API's event loop quadratic.
  const input = stripSpans(
    stripSpans(stripSpans(html.slice(0, 500_000), /<!--/g, /-->/g), /<!doctype/gi, />/g),
    /<head\b/gi,
    /<\/head>/gi,
  );
  const pieces: string[] = [];
  let index = 0;
  let blocked: string | null = null;
  while (index < input.length) {
    const start = input.indexOf("<", index);
    if (start < 0) {
      if (!blocked) pieces.push(input.slice(index));
      break;
    }
    if (!blocked) pieces.push(input.slice(index, start));
    const end = input.indexOf(">", start + 1);
    if (end < 0) {
      if (!blocked) pieces.push(input.slice(start));
      break;
    }
    const tag = input.slice(start + 1, end).trim();
    const name = tag.match(/^\/?([a-z][a-z0-9]*)\b/i)?.[1]?.toLowerCase();
    const closing = tag.startsWith("/");
    if (name === "script" || name === "style") {
      if (closing && blocked === name) blocked = null;
      else if (!closing && !blocked) blocked = name;
    } else if (!blocked && name && ["br", "p", "div", "tr", "li"].includes(name)) pieces.push("\n");
    else if (!blocked && !name) pieces.push(input.slice(start, end + 1));
    index = end + 1;
  }
  return pieces
    .join("")
    .replace(
      /&(amp|lt|gt|quot|apos|nbsp);/gi,
      (entity) =>
        ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": " " })[
          entity.toLowerCase()
        ] ?? entity,
    )
    .replace(/&#(x[0-9a-f]{1,6}|[0-9]{1,7});/gi, (entity, code: string) => {
      const value =
        code[0]?.toLowerCase() === "x" ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
        ? String.fromCodePoint(value)
        : entity;
    })
    .trim();
}

export function createMailStorage(config: Config) {
  if (!config.S3_MAIL_BUCKET || !config.S3_ACCESS_KEY_ID || !config.S3_SECRET_ACCESS_KEY)
    return null;
  const client = new S3Client({
    region: config.S3_REGION,
    ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT } : {}),
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    maxAttempts: 1,
    credentials: {
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    },
  });
  const bucket = config.S3_MAIL_BUCKET;
  return {
    async put(key: string, body: Uint8Array) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: "application/octet-stream",
        }),
        { abortSignal: AbortSignal.timeout(15_000) },
      );
    },
    async read(key: string) {
      const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(15_000),
      });
      if (!result.Body || (result.ContentLength ?? Infinity) > maxMailBytes)
        throw new Error("invalid_mail_object");
      return { stream: result.Body.transformToWebStream(), size: result.ContentLength };
    },
    async remove(key: string) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(15_000),
      });
    },
  };
}
export type MailStorage = NonNullable<ReturnType<typeof createMailStorage>>;

const parseOptions = {
  maxNestingDepth: 20,
  maxHeadersSize: 65_536,
  maxRfc822NestingDepth: 0,
  forceRfc822Attachments: true,
} as const;

/** Text and sanitized HTML for reading, derived from the parsed original. */
function readable(parsed: { text?: string | undefined; html?: string | undefined }) {
  const clean = parsed.html ? sanitizeMailHtml(parsed.html) : null;
  return {
    body: (parsed.text?.trim() ? parsed.text : parsed.html ? htmlText(parsed.html) : "").slice(
      0,
      250_000,
    ),
    html: clean?.html ?? null,
    htmlSanitizer: MAIL_HTML_SANITIZER,
    remoteContentBlocked: clean?.remoteBlocked ?? false,
  };
}

/**
 * Messages stored before the current sanitizer are rebuilt from their original on first
 * open, so a rule change reaches old mail without a bulk job. Returns the fields to show.
 */
export async function currentMailHtml(
  db: Db,
  storage: MailStorage,
  row: { id: string; parseStatus: string; htmlSanitizer: number; objectKeys: string[] },
) {
  if (row.parseStatus !== "parsed" || row.htmlSanitizer >= MAIL_HTML_SANITIZER) return null;
  const key = row.objectKeys[0];
  if (!key) return null;
  try {
    const file = await storage.read(key);
    const raw = new Uint8Array(await new Response(file.stream).arrayBuffer());
    const fields = readable(await PostalMime.parse(raw, parseOptions));
    await db.mailMessage.updateMany({
      where: { id: row.id, htmlSanitizer: { lt: MAIL_HTML_SANITIZER } },
      data: fields,
    });
    return fields;
  } catch {
    return null;
  }
}

/**
 * Makes a message visible and, in the same transaction, notifies everyone who can read its
 * mailbox; a rolled-back publication notifies no one.
 */
async function publish(db: Db, id: string, fields: Prisma.MailMessageUpdateInput) {
  await db.$transaction(async (tx) => {
    const message = await tx.mailMessage.update({
      where: { id },
      data: { ...fields, ready: true },
      select: { id: true, recipient: true, sender: true, senderName: true, subject: true },
    });
    await noticeNewMail(tx, message);
  });
}

/** Raw bytes and a durable object manifest precede publication in the mailbox. */
export async function ingestMail(
  db: Db,
  storage: MailStorage,
  input: { id: string; recipient: string; sender: string },
  raw: Uint8Array,
  limitBytes = 10 * 1024 ** 3,
) {
  if (raw.length > maxMailBytes) throw new Error("mail_too_large");
  const existing = await db.mailMessage.findUnique({ where: { id: input.id } });
  if (existing?.ready) return;
  if (existing) throw new Error("delivery_pending");
  // No mailbox is chosen here: placement is derived from the recipient on every read.
  const recipient = canonicalAddress(input.recipient);
  const rawKey = `deliveries/${input.id}/original.eml`;
  await db.$transaction(async (tx) => {
    // Serialize reservations; retain failed-write manifests rather than risk losing an object.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(75395102)`;
    const used = await tx.mailMessage.aggregate({ _sum: { rawBytes: true } });
    // Raw MIME plus decoded attachments fits this conservative 2x reservation.
    if (2 * ((used._sum.rawBytes ?? 0) + raw.length) > limitBytes)
      throw new Error("mail_storage_quota");
    await tx.mailMessage.create({
      data: {
        id: input.id,
        recipient,
        sender: input.sender,
        senderName: input.sender,
        subject: "（無主旨）",
        objectKeys: [rawKey],
        rawBytes: raw.length,
      },
    });
  });
  await storage.put(rawKey, raw);
  let parsedFields: Prisma.MailMessageUpdateInput = {};
  try {
    const parsed = await PostalMime.parse(raw, parseOptions);
    if (parsed.attachments.length > 100) throw new Error("too_many_attachments");
    const attachments: z.infer<typeof storedAttachmentSchema>[] = [];
    let bytes = 0;
    for (const file of parsed.attachments) {
      const body =
        typeof file.content === "string" ? Buffer.from(file.content) : new Uint8Array(file.content);
      bytes += body.length;
      if (bytes > maxMailBytes) throw new Error("attachments_too_large");
      const id = randomUUID();
      const key = `deliveries/${input.id}/attachments/${id}`;
      const metadata = {
        id,
        key,
        filename:
          // oxlint-disable-next-line no-control-regex -- Strip control bytes from download names.
          (file.filename ?? "attachment").replace(/[\x00-\x1f\x7f/\\]/g, "_").slice(0, 200) ||
          "attachment",
        mimeType: file.mimeType.slice(0, 150),
        sizeBytes: body.length,
        available: true,
      };
      // Recording keys first keeps interrupted writes recoverable and scoped to this delivery.
      await db.mailMessage.update({ where: { id: input.id }, data: { objectKeys: { push: key } } });
      await storage.put(key, body);
      attachments.push(metadata);
    }
    parsedFields = {
      subject: (parsed.subject ?? "（無主旨）").slice(0, 1000),
      senderName: parsed.from?.name?.slice(0, 254) || input.sender,
      ...readable(parsed),
      attachments,
      parseStatus: "parsed",
    };
  } catch {
    // The original is durable even if parsing or an attachment write fails.
    // Keep every attempted object key for eventual purge; expose only the raw download.
  }
  await publish(db, input.id, parsedFields);
}

/** The lease blocks restore immediately and lets the next run finish interrupted deletions. */
export async function purgeMail(
  db: Db,
  storage: MailStorage,
  id: string,
  version?: number,
  actorId?: string,
) {
  const now = new Date();
  const result = await db.mailMessage.updateMany({
    where: {
      id,
      purgedAt: null,
      trashedAt: { not: null },
      ...(version !== undefined
        ? { version, purgeLeaseUntil: null }
        : {
            OR: [
              { purgeAfter: { lte: now }, purgeLeaseUntil: null },
              { purgeLeaseUntil: { lte: now } },
            ],
          }),
    },
    data: { purgeLeaseUntil: new Date(now.getTime() + 5 * 60_000), version: { increment: 1 } },
  });
  if (result.count !== 1) return false;
  const message = await db.mailMessage.findUniqueOrThrow({ where: { id } });
  try {
    for (const key of message.objectKeys) await storage.remove(key);
    await db.$transaction(async (tx) => {
      await tx.mailUserState.deleteMany({ where: { messageId: id } });
      await tx.mailMessage.update({
        where: { id },
        data: {
          purgedAt: new Date(),
          objectKeys: [],
          attachments: [],
          body: "",
          html: null,
          subject: "",
          sender: "",
          senderName: "",
          recipient: "",
          rawBytes: 0,
        },
      });
      await tx.auditEvent.create({
        data: {
          actorId: actorId ?? null,
          action: "mail.purge",
          targetType: "mail",
          targetId: id,
          outcome: "success",
          detail: { source: actorId ? "manual" : "scheduled" },
        },
      });
    });
    return true;
  } catch {
    return "pending" as const;
  }
}

export async function cleanMail(db: Db, storage: MailStorage) {
  const now = new Date();
  const rows = await db.mailMessage.findMany({
    where: {
      purgedAt: null,
      trashedAt: { not: null },
      OR: [{ purgeAfter: { lte: now }, purgeLeaseUntil: null }, { purgeLeaseUntil: { lte: now } }],
    },
    select: { id: true },
    take: 10,
    orderBy: { purgeAfter: "asc" },
  });
  let removed = 0;
  for (const row of rows) if ((await purgeMail(db, storage, row.id)) === true) removed++;
  return removed;
}
