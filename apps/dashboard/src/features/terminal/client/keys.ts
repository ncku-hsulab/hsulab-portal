import { toBase64Url } from "@/features/connect/signing/bytes";

/**
 * The tab's terminal keys (PROTOCOL.md 12.8), made with WebCrypto as non-extractable keys that
 * live in this page's memory only: closing the tab ends them.
 *
 * - `hello`: Ed25519, signs the relay hello; its key ID is the terminal key ID.
 * - `noise`: X25519, the Noise static key (DH happens in WebCrypto, called from the WASM client).
 * - `ssh`: Ed25519, the SSH user key that Connect certifies for 8 hours.
 */
export type TerminalKeys = {
  hello: CryptoKeyPair;
  helloPublic: Uint8Array;
  noise: CryptoKeyPair;
  noisePublic: Uint8Array;
  ssh: CryptoKeyPair;
  sshPublic: Uint8Array;
};

/** Whether this browser has the WebCrypto algorithms the terminal needs. */
export async function terminalKeysSupported(): Promise<boolean> {
  if (!window.isSecureContext || typeof crypto?.subtle?.generateKey !== "function") return false;
  try {
    await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
    await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]);
    return true;
  } catch {
    return false;
  }
}

const raw = async (key: CryptoKey) => new Uint8Array(await crypto.subtle.exportKey("raw", key));

export async function newTerminalKeys(): Promise<TerminalKeys> {
  const ed = () =>
    crypto.subtle.generateKey({ name: "Ed25519" }, false, [
      "sign",
      "verify",
    ]) as Promise<CryptoKeyPair>;
  const [hello, ssh, noise] = await Promise.all([
    ed(),
    ed(),
    crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]) as Promise<CryptoKeyPair>,
  ]);
  return {
    hello,
    helloPublic: await raw(hello.publicKey),
    noise,
    noisePublic: await raw(noise.publicKey),
    ssh,
    sshPublic: await raw(ssh.publicKey),
  };
}

export async function signEd25519(pair: CryptoKeyPair, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, data as BufferSource),
  );
}

/** X25519 with the tab's Noise key; WebCrypto rejects a low-order peer (all-zero result). */
export async function noiseDH(pair: CryptoKeyPair, peer: Uint8Array): Promise<Uint8Array> {
  const publicKey = await crypto.subtle.importKey(
    "raw",
    peer as BufferSource,
    { name: "X25519" },
    true,
    [],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "X25519", public: publicKey }, pair.privateKey, 256),
  );
}

/** The OpenSSH public key line of an Ed25519 key: `ssh-ed25519 <base64 of the wire blob>`. */
export function sshPublicKeyLine(publicKey: Uint8Array): string {
  const name = new TextEncoder().encode("ssh-ed25519");
  const blob = new Uint8Array(4 + name.length + 4 + publicKey.length);
  const view = new DataView(blob.buffer);
  view.setUint32(0, name.length);
  blob.set(name, 4);
  view.setUint32(4 + name.length, publicKey.length);
  blob.set(publicKey, 8 + name.length);
  let binary = "";
  for (const byte of blob) binary += String.fromCharCode(byte);
  return `ssh-ed25519 ${btoa(binary)}`;
}

export const b64url = (bytes: Uint8Array) => toBase64Url(bytes);
