import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Adapter, AdapterPayload } from "oidc-provider";
import { errors } from "oidc-provider";
import type { Db } from "../lib/db.ts";

function seal(key: Buffer, aad: string, value: AdapterPayload): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const payload = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), payload]);
}

function open(key: Buffer, aad: string, value: Uint8Array): AdapterPayload {
  const iv = value.subarray(0, 12);
  const tag = value.subarray(12, 28);
  const cipher = createDecipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(tag);
  const plaintext = Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]);
  return JSON.parse(plaintext.toString("utf8")) as AdapterPayload;
}

export function oidcAdapter(db: Db, key: Buffer): (kind: string) => Adapter {
  if (key.length !== 32) throw new Error("OIDC storage key must be 32 bytes");
  return (kind) => {
    async function get(where: {
      id?: string;
      uid?: string;
      userCode?: string;
    }): Promise<AdapterPayload | undefined> {
      const row = await db.oidcArtifact.findFirst({
        where: { kind, ...where, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      });
      if (!row) return undefined;
      const payload = open(key, `${kind}:${row.id}`, row.ciphertext);
      if (row.consumedAt) payload.consumed = Math.floor(row.consumedAt.getTime() / 1000);
      return payload;
    }
    return {
      async upsert(id, payload, expiresIn) {
        const data = {
          ciphertext: Uint8Array.from(seal(key, `${kind}:${id}`, payload)),
          uid: payload.uid ?? null,
          userCode: payload.userCode ?? null,
          grantId: payload.grantId ?? null,
          expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
          consumedAt: null,
        };
        await db.oidcArtifact.upsert({
          where: { kind_id: { kind, id } },
          create: { kind, id, ...data },
          update: data,
        });
      },
      find: (id) => get({ id }),
      findByUid: (uid) => get({ uid }),
      findByUserCode: (userCode) => get({ userCode }),
      async consume(id) {
        const result = await db.oidcArtifact.updateMany({
          where: {
            kind,
            id,
            consumedAt: null,
            OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
          },
          data: { consumedAt: new Date() },
        });
        if (result.count !== 1)
          throw new errors.InvalidGrant("grant artifact is unavailable or already consumed");
      },
      async destroy(id) {
        await db.oidcArtifact.deleteMany({ where: { kind, id } });
      },
      async revokeByGrantId(grantId) {
        await db.oidcArtifact.deleteMany({ where: { grantId } });
      },
    };
  };
}

export async function centralSessionActive(
  db: Db,
  bindings: Pick<Adapter, "find">,
  grantId: string,
  subject: string,
): Promise<boolean> {
  const binding = await bindings.find(grantId);
  const sessionId = typeof binding?.sessionId === "string" ? binding.sessionId : null;
  if (!sessionId) return false;
  const session = await db.session.findUnique({
    where: { id: sessionId },
    select: { userId: true, revokedAt: true, expiresAt: true, user: { select: { status: true } } },
  });
  return Boolean(
    session &&
    session.userId === subject &&
    !session.revokedAt &&
    session.expiresAt > new Date() &&
    session.user.status === "ACTIVE",
  );
}
