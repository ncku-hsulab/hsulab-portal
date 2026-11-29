import { createHash, createPrivateKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import type { Db } from "../../lib/db.ts";
import { seal, sealSecretFingerprint, unseal } from "../../lib/seal.ts";

/**
 * Portal's own keys for HsuLab Connect, separate from the gateway's config and identity keys:
 * STREAM (Ed25519) signs the directory stream (P1, published as P2), TOKEN (ES256) signs
 * Connect access tokens (P6, published as P7). Each private key is generated here and kept
 * only sealed with CONNECT_SEALING_KEY.
 *
 * Rotation publishes a successor first and switches to it after KEY_LEAD_MS, longer than the
 * key sets' one-hour cache, so Connect already has (or refetches) it before it sees it. The old
 * key is then retired and stays published for KEY_GRACE_MS. A changed CONNECT_SEALING_KEY makes
 * sealed keys useless, so a new key is created and used at once.
 */

export type KeyPurpose = "STREAM" | "TOKEN";
export const KEY_ROTATE_MS = 30 * 24 * 3600_000;
export const KEY_LEAD_MS = 2 * 3600_000;
export const KEY_GRACE_MS = 24 * 3600_000;
const CHECK_MS = 60_000;

export type ConnectJwk =
  | { kty: "OKP"; crv: "Ed25519"; x: string; kid: string; alg: "EdDSA"; use: "sig" }
  | { kty: "EC"; crv: "P-256"; x: string; y: string; kid: string; alg: "ES256"; use: "sig" };

type KeyRow = { kid: string; sealed: string; sealedFor: string; createdAt: Date };

/** RFC 7638 thumbprint, the key's id. */
function thumbprint(members: Record<string, string>): string {
  const ordered = Object.fromEntries(Object.entries(members).sort(([a], [b]) => (a < b ? -1 : 1)));
  return createHash("sha256").update(JSON.stringify(ordered)).digest("base64url");
}

export function generateConnectKey(purpose: KeyPurpose): {
  publicJwk: ConnectJwk;
  privateDer: Buffer;
} {
  if (purpose === "STREAM") {
    const pair = generateKeyPairSync("ed25519");
    const x = String(pair.publicKey.export({ format: "jwk" }).x);
    // The key ID convention of hsulab-connect (PROTOCOL.md §2): sha256 of the raw key.
    const kid = `sha256:${createHash("sha256").update(Buffer.from(x, "base64url")).digest("hex")}`;
    return {
      publicJwk: { kty: "OKP", crv: "Ed25519", x, kid, alg: "EdDSA", use: "sig" },
      privateDer: pair.privateKey.export({ format: "der", type: "pkcs8" }),
    };
  }
  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = pair.publicKey.export({ format: "jwk" });
  const point = { crv: "P-256", kty: "EC", x: String(jwk.x), y: String(jwk.y) };
  return {
    publicJwk: {
      kty: "EC",
      crv: "P-256",
      x: point.x,
      y: point.y,
      kid: thumbprint(point),
      alg: "ES256",
      use: "sig",
    },
    privateDer: pair.privateKey.export({ format: "der", type: "pkcs8" }),
  };
}

const sealPurpose = (purpose: KeyPurpose) => `connect-key/${purpose.toLowerCase()}`;
const lockId = (purpose: KeyPurpose) => (purpose === "STREAM" ? 1 : 2);

export class ConnectKeys {
  private readonly db: Db;
  private readonly secret: string;
  private readonly fingerprint: string;
  private readonly checked = new Map<KeyPurpose, number>();
  private readonly unsealed = new Map<string, KeyObject>();
  constructor(db: Db, secret: string) {
    this.db = db;
    this.secret = secret;
    this.fingerprint = sealSecretFingerprint(secret);
  }

  /** Which unretired key signs: the oldest one sealed with the current secret. */
  static activeOf(rows: readonly KeyRow[], fingerprint: string): KeyRow | undefined {
    return [...rows]
      .filter((row) => row.sealedFor === fingerprint)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.kid < b.kid ? -1 : 1))[0];
  }

  get sealedFor(): string {
    return this.fingerprint;
  }

  /** Creates, rotates and retires keys as due (at most once a minute per process). */
  async maintain(purpose: KeyPurpose, now = new Date()): Promise<void> {
    const last = this.checked.get(purpose);
    if (last !== undefined && now.getTime() - last >= 0 && now.getTime() - last < CHECK_MS) return;
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7427, ${lockId(purpose)}::int)`;
      const rows = await tx.connectSigningKey.findMany({
        where: { purpose, retiredAt: null },
        orderBy: { createdAt: "asc" },
      });
      const usable = rows.filter((row) => row.sealedFor === this.fingerprint);
      const retire = async (kids: string[]) => {
        if (kids.length)
          await tx.connectSigningKey.updateMany({
            where: { kid: { in: kids }, retiredAt: null },
            data: { retiredAt: now },
          });
      };
      const create = async (immediate: boolean) => {
        const { publicJwk, privateDer } = generateConnectKey(purpose);
        const sealed = seal(this.secret, sealPurpose(purpose), publicJwk.kid, privateDer);
        privateDer.fill(0);
        await tx.connectSigningKey.create({
          data: {
            kid: publicJwk.kid,
            purpose,
            publicJwk,
            sealed,
            sealedFor: this.fingerprint,
            // An immediate key counts as past its lead time.
            createdAt: immediate ? new Date(now.getTime() - KEY_LEAD_MS) : now,
          },
        });
      };
      // Keys sealed with another secret can never sign again.
      await retire(rows.filter((row) => row.sealedFor !== this.fingerprint).map((row) => row.kid));
      if (!usable.length) await create(true);
      else {
        const newest = usable.at(-1)!;
        if (now.getTime() - newest.createdAt.getTime() >= KEY_ROTATE_MS) await create(false);
        // The newest key past its lead time takes over; the ones before it retire.
        const ready = usable.filter(
          (row) => now.getTime() - row.createdAt.getTime() >= KEY_LEAD_MS,
        );
        const takeover = ready.at(-1);
        if (takeover)
          await retire(
            usable.filter((row) => row.createdAt < takeover.createdAt).map((row) => row.kid),
          );
      }
      await tx.connectSigningKey.deleteMany({
        where: { purpose, retiredAt: { lt: new Date(now.getTime() - 2 * KEY_GRACE_MS) } },
      });
    });
    this.checked.set(purpose, now.getTime());
  }

  /** The private key of `kid`, or null when it is not a usable key of this purpose. */
  async privateKey(purpose: KeyPurpose, kid: string): Promise<KeyObject | null> {
    const cached = this.unsealed.get(`${purpose}:${kid}`);
    if (cached) return cached;
    const row = await this.db.connectSigningKey.findFirst({
      where: { kid, purpose, sealedFor: this.fingerprint },
    });
    const der = row && unseal(this.secret, sealPurpose(purpose), kid, row.sealed);
    if (!der) return null;
    const key = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
    der.fill(0);
    if (this.unsealed.size > 16) this.unsealed.clear();
    this.unsealed.set(`${purpose}:${kid}`, key);
    return key;
  }

  /** The key that signs now, after maintenance. */
  async signingKey(
    purpose: KeyPurpose,
    now = new Date(),
  ): Promise<{ kid: string; key: KeyObject }> {
    await this.maintain(purpose, now);
    const rows = await this.db.connectSigningKey.findMany({ where: { purpose, retiredAt: null } });
    const active = ConnectKeys.activeOf(rows, this.fingerprint);
    const key = active && (await this.privateKey(purpose, active.kid));
    if (!active || !key) throw new Error("No usable Connect signing key");
    return { kid: active.kid, key };
  }

  /** The public key set: unretired keys (active and upcoming) and recently retired ones. */
  async published(purpose: KeyPurpose, now = new Date()): Promise<{ keys: ConnectJwk[] }> {
    await this.maintain(purpose, now);
    const rows = await this.db.connectSigningKey.findMany({
      where: {
        purpose,
        OR: [{ retiredAt: null }, { retiredAt: { gt: new Date(now.getTime() - KEY_GRACE_MS) } }],
      },
      orderBy: { createdAt: "desc" },
      take: 5,
    });
    return { keys: rows.map((row) => row.publicJwk as ConnectJwk) };
  }
}
