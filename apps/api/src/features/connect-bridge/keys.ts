import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from "node:crypto";
import type { Db } from "../../lib/db.ts";
import { seal, sealSecretFingerprint, unseal } from "../../lib/seal.ts";
import { canonicalJson } from "../app-routes/gateway-config.ts";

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

/** An Ed25519 key in a key set. Its ID is that of hsulab-connect (PROTOCOL.md §2): sha256 of the raw key. */
export function ed25519Jwk(x: string): Extract<ConnectJwk, { kty: "OKP" }> {
  const kid = `sha256:${createHash("sha256").update(Buffer.from(x, "base64url")).digest("hex")}`;
  return { kty: "OKP", crv: "Ed25519", x, kid, alg: "EdDSA", use: "sig" };
}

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
    return {
      publicJwk: ed25519Jwk(String(pair.publicKey.export({ format: "jwk" }).x)),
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

/** Retired STREAM keys kept for the endorsement chain: 12 rotations, about a year. */
export const STREAM_CHAIN_KEEP = 12;

type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

async function retireKeys(tx: Tx, kids: string[], now: Date) {
  // Only unretired keys: a retired key's end (its notAfter) is never moved.
  if (kids.length)
    await tx.connectSigningKey.updateMany({
      where: { kid: { in: kids }, retiredAt: null },
      data: { retiredAt: now },
    });
}

/** When a key may start signing: its lead time after it was published. */
export const notBeforeOf = (createdAt: Date) =>
  new Date(createdAt.getTime() + KEY_LEAD_MS).toISOString();

/**
 * The bytes a predecessor STREAM key signs to endorse its successor:
 * JCS({kid, notBefore, prevKid, x}) of the successor.
 */
export function endorsementInput(entry: {
  kid: string;
  x: string;
  notBefore: string;
  prevKid: string;
}): string {
  return canonicalJson({
    kid: entry.kid,
    notBefore: entry.notBefore,
    prevKid: entry.prevKid,
    x: entry.x,
  });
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
      // Keys sealed with another secret can never sign again (nor endorse a successor).
      await retireKeys(
        tx,
        rows.filter((row) => row.sealedFor !== this.fingerprint).map((row) => row.kid),
        now,
      );
      if (!usable.length)
        await this.create(tx, purpose, now, { immediate: true, predecessor: null });
      else {
        const newest = usable.at(-1)!;
        if (now.getTime() - newest.createdAt.getTime() >= KEY_ROTATE_MS)
          await this.create(tx, purpose, now, { immediate: false, predecessor: newest });
        // The newest key past its lead time takes over; the ones before it retire.
        const ready = usable.filter(
          (row) => now.getTime() - row.createdAt.getTime() >= KEY_LEAD_MS,
        );
        const takeover = ready.at(-1);
        if (takeover)
          await retireKeys(
            tx,
            usable.filter((row) => row.createdAt < takeover.createdAt).map((row) => row.kid),
            now,
          );
      }
      await this.prune(tx, purpose, now);
    });
    this.checked.set(purpose, now.getTime());
  }

  /**
   * Rotates now. `revokePrevious` is the emergency case (suspected compromise): the old keys
   * leave the published set and the new key has no endorsement, so pinned verifiers fail closed
   * and must be re-pinned. Otherwise the current key endorses its successor, which signs at once.
   */
  async rotateNow(
    purpose: KeyPurpose,
    options: { revokePrevious: boolean },
    now = new Date(),
  ): Promise<string> {
    const kid = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7427, ${lockId(purpose)}::int)`;
      const rows = await tx.connectSigningKey.findMany({
        where: { purpose, retiredAt: null, sealedFor: this.fingerprint },
        orderBy: { createdAt: "asc" },
      });
      const predecessor = options.revokePrevious ? null : (rows.at(-1) ?? null);
      if (options.revokePrevious) {
        // Revoked keys, and ones still in their grace period, are dated back past it, so none
        // is published any more. This only ever moves an end earlier.
        const revokedAt = new Date(now.getTime() - KEY_GRACE_MS);
        await tx.connectSigningKey.updateMany({
          where: { purpose, OR: [{ retiredAt: null }, { retiredAt: { gt: revokedAt } }] },
          data: { retiredAt: revokedAt },
        });
      } else
        await retireKeys(
          tx,
          rows.map((row) => row.kid),
          now,
        );
      return this.create(tx, purpose, now, { immediate: true, predecessor });
    });
    this.checked.delete(purpose);
    return kid;
  }

  /**
   * A new key, sealed. A STREAM key with a predecessor gets its endorsement here, in the same
   * transaction, while the predecessor's private key is still available.
   */
  private async create(
    tx: Tx,
    purpose: KeyPurpose,
    now: Date,
    options: { immediate: boolean; predecessor: { kid: string; sealed: string } | null },
  ): Promise<string> {
    const { publicJwk, privateDer } = generateConnectKey(purpose);
    const sealed = seal(this.secret, sealPurpose(purpose), publicJwk.kid, privateDer);
    privateDer.fill(0);
    // An immediate key counts as past its lead time.
    const createdAt = options.immediate ? new Date(now.getTime() - KEY_LEAD_MS) : now;
    let chain: { prevKid: string | null; endorsement: string | null } = {
      prevKid: null,
      endorsement: null,
    };
    if (purpose === "STREAM" && options.predecessor && publicJwk.kty === "OKP") {
      const previous = unseal(
        this.secret,
        sealPurpose(purpose),
        options.predecessor.kid,
        options.predecessor.sealed,
      );
      if (previous) {
        const key = createPrivateKey({ key: previous, format: "der", type: "pkcs8" });
        previous.fill(0);
        const input = endorsementInput({
          kid: publicJwk.kid,
          x: publicJwk.x,
          notBefore: notBeforeOf(createdAt),
          prevKid: options.predecessor.kid,
        });
        chain = {
          prevKid: options.predecessor.kid,
          endorsement: sign(null, Buffer.from(input), key).toString("base64url"),
        };
      }
    }
    await tx.connectSigningKey.create({
      data: {
        kid: publicJwk.kid,
        purpose,
        publicJwk,
        sealed,
        sealedFor: this.fingerprint,
        createdAt,
        ...chain,
      },
    });
    return publicJwk.kid;
  }

  /**
   * TOKEN keys are deleted after twice the grace period. STREAM keys stay as the endorsement
   * chain (the newest STREAM_CHAIN_KEEP retired ones); their private keys are wiped once retired
   * past the grace period.
   */
  private async prune(tx: Tx, purpose: KeyPurpose, now: Date) {
    const old = new Date(now.getTime() - 2 * KEY_GRACE_MS);
    if (purpose === "TOKEN") {
      await tx.connectSigningKey.deleteMany({ where: { purpose, retiredAt: { lt: old } } });
      return;
    }
    await tx.connectSigningKey.updateMany({
      where: {
        purpose,
        retiredAt: { lt: new Date(now.getTime() - KEY_GRACE_MS) },
        NOT: { sealed: "" },
      },
      data: { sealed: "" },
    });
    const retired = await tx.connectSigningKey.findMany({
      where: { purpose, NOT: { retiredAt: null } },
      orderBy: { createdAt: "desc" },
      select: { kid: true },
      skip: STREAM_CHAIN_KEEP,
    });
    if (retired.length)
      await tx.connectSigningKey.deleteMany({
        where: { kid: { in: retired.map((row) => row.kid) } },
      });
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
