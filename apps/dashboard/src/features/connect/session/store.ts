/**
 * The browser's session key (PROTOCOL.md 12.3): a P-256 key made here with WebCrypto, never
 * exportable, kept in IndexedDB with the delegation the sign-in Passkey signed for it. One record
 * per browser profile or installed app. Sign-out deletes it.
 */

export type StoredAssertion = {
  credentialId: string;
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
};

export type SessionRecord = {
  keyPair: CryptoKeyPair;
  /** base64url of the 65-byte uncompressed point. */
  point: string;
  keyId: string;
  label: string;
  /** The delegation document (base64url of its canonical bytes) and the Passkey assertion over it. */
  payload?: string;
  assertion?: StoredAssertion;
  issuedAt?: string;
  expiresAt?: string;
  /** Set once Connect accepted the delegation: its row and the delegating Passkey's key ID. */
  registeredId?: string;
  passkeyKeyId?: string;
  /** The key a sign-in is about to bind (a fresh key, kept apart until the sign-in succeeds). */
  pending?: boolean;
};

const DB = "hsulab-signing";
const STORE = "session";
const CURRENT = "current";
const PENDING = "pending";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexedDB"));
  });
}

async function run<T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = body(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("indexedDB"));
    });
  } finally {
    db.close();
  }
}

/** Whether this browser can hold a session key at all (secure context, WebCrypto, IndexedDB). */
export const sessionKeysSupported = () =>
  typeof window !== "undefined" &&
  window.isSecureContext &&
  typeof indexedDB !== "undefined" &&
  typeof crypto?.subtle?.generateKey === "function";

export const readSession = (slot: "current" | "pending" = "current") =>
  run<SessionRecord | undefined>("readonly", (store) =>
    store.get(slot === "current" ? CURRENT : PENDING),
  ).catch(() => undefined);

export const writeSession = (record: SessionRecord, slot: "current" | "pending" = "current") =>
  run("readwrite", (store) => store.put(record, slot === "current" ? CURRENT : PENDING)).then(
    () => undefined,
  );

export const deleteSession = (slot: "current" | "pending" = "current") =>
  run("readwrite", (store) => store.delete(slot === "current" ? CURRENT : PENDING))
    .then(() => undefined)
    .catch(() => undefined);
