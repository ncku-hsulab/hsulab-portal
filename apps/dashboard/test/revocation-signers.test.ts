import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { parseStrict } from "@/lib/connect-jcs";
import { setTokenSource } from "../src/features/connect/api/token";
import type { DeviceKey } from "../src/features/connect/api/types";
import { newSessionKey } from "../src/features/connect/session/key";
import { fromBase64Url, keyIdOf, toBase64Url } from "../src/features/connect/signing/bytes";
import {
  CeremonyCancelled,
  requestSignature,
  type Envelope,
} from "../src/features/connect/signing/ceremony";
import {
  ANOTHER_PASSKEY_FIRST,
  confirmationWords,
  prepareRevocation,
  signRevocation,
} from "../src/features/connect/signing/revocation";

const USER = "11111111-1111-4111-8111-111111111111";
const options = { lost: false, alsoRemoveApproved: false, alsoRevokeGrants: false };
const real = (["fetch", "PublicKeyCredential", "window", "indexedDB"] as const).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);

type Kind = DeviceKey["kind"];
/** A key of the chain; the first one is the root. `removed`: Portal no longer has this Passkey. */
type Key = { name: string; kind?: Kind; removed?: boolean };
const publicKeyOf = (name: string) => toBase64Url(new TextEncoder().encode(name));
const idOf = (name: string) => keyIdOf(publicKeyOf(name));

/** Connect with this chain, asked to revoke the keys named in `targets`. */
async function connect(keys: Key[], targets: string[]) {
  const items = keys.map(({ name, kind = "PASSKEY" }, chainSeq) => ({
    ...{ id: name, kind, label: name, chainSeq, publicKey: publicKeyOf(name) },
    ...(kind === "PASSKEY" ? { credentialId: publicKeyOf(name) } : {}),
    createdAt: "2026-12-25T00:00:00Z",
  }));
  const registered = keys
    .filter(({ kind = "PASSKEY", removed }) => kind === "PASSKEY" && !removed)
    .map(({ name }) => ({
      ...{ id: name, publicKey: publicKeyOf(name), credentialId: publicKeyOf(name) },
      ...{ createdAt: "2026-12-25T00:00:00Z", lastUsedAt: null, nickname: null, provider: null },
      ...{ deviceType: "multiDevice", backedUp: true, canSign: true },
    }));
  const documents = await Promise.all(
    targets.map(async (name) => {
      const keyId = await idOf(name);
      const position = { revokedAtChainSeq: 2, revokedAtHeadHash: "head" };
      return {
        keyId,
        document: { type: "hsulab.key-revocation/1", userId: USER, keyId, ...position },
      };
    }),
  );
  const links = await Promise.all(
    keys.map(async ({ name }) => ({
      payload: toBase64Url(
        new TextEncoder().encode(JSON.stringify({ newKey: { keyId: await idOf(name) } })),
      ),
      signatures: [],
    })),
  );
  const chainRootKeyId = await idOf(keys[0]!.name);
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    Response.json(
      String(input).endsWith("/me/passkeys")
        ? registered
        : String(input).includes("revoke-preview")
          ? { documents, chains: [{ links }], connections: [] }
          : { userId: USER, chainRootKeyId, links, items },
    )) as typeof fetch;
}

/** This browser is signed in with the Passkey `name`, which authorized its session key. */
async function signedInWith(name: string) {
  const record = {
    ...(await newSessionKey("Safari · Mac")),
    ...{ payload: "e30", registeredId: "session", passkeyKeyId: await idOf(name) },
    assertion: { credentialId: "", authenticatorData: "", clientDataJSON: "", signature: "" },
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  };
  const request = (result: unknown) => {
    const pending = { result, onsuccess: () => {} };
    queueMicrotask(() => pending.onsuccess());
    return pending;
  };
  const store = { get: () => request(record) };
  const db = { transaction: () => ({ objectStore: () => store }), close: () => {} };
  globalThis.indexedDB = { open: () => request(db) } as unknown as IDBFactory;
  return record.keyId;
}

/** The browser's Passkey prompt: the person uses the first Passkey offered, or cancels at these prompts. */
function passkeyPrompt(cancelAt: number[] = []) {
  class Credential {
    constructor(readonly rawId: Uint8Array) {}
    response = {
      authenticatorData: new Uint8Array(37).fill(0x05),
      clientDataJSON: new Uint8Array(1),
      signature: new Uint8Array(1),
    };
  }
  const prompt = mock(async (request: CredentialRequestOptions) => {
    if (cancelAt.includes(prompt.mock.calls.length))
      throw new DOMException("cancelled", "NotAllowedError");
    return new Credential(request.publicKey!.allowCredentials![0]!.id as Uint8Array);
  });
  Object.assign(globalThis, { PublicKeyCredential: Credential, window: { isSecureContext: true } });
  Object.defineProperty(navigator, "credentials", { value: { get: prompt }, configurable: true });
  return prompt;
}

/** Who signed the revocation of each key: its key ID, by target. */
const signersOf = (documents: Envelope[] | null) =>
  Object.fromEntries(
    documents!.map(({ payload, signatures }) => {
      const { keyId } = parseStrict(new TextDecoder().decode(fromBase64Url(payload))) as {
        keyId: string;
      };
      return [keyId, signatures.map((signature) => signature.keyId).join()];
    }),
  );

beforeEach(() =>
  setTokenSource(async () => ({ accessToken: "t", expiresAt: Date.now() + 300_000 })),
);
afterEach(() => {
  // One that was not there is removed again: other test files ask whether it exists.
  for (const [name, was] of real) {
    if (was) Object.defineProperty(globalThis, name, was);
    else Reflect.deleteProperty(globalThis, name);
  }
  Reflect.deleteProperty(navigator, "credentials");
});

test("a Passkey is stopped by another Passkey, also in a browser that may sign", async () => {
  await connect([{ name: "root" }, { name: "phone" }], ["phone"]);
  await signedInWith("root");
  const prompt = passkeyPrompt();
  const { documents } = await signRevocation(await prepareRevocation("phone", options), []);
  expect(signersOf(documents)).toEqual({ [await idOf("phone")]: await idOf("root") });
  expect(prompt).toHaveBeenCalledTimes(1);
});

test("the chain root is stopped by a Passkey, whatever kind of key it is", async () => {
  for (const kind of ["PASSKEY", "CLI"] as const) {
    await connect([{ name: "root", kind }, { name: "phone" }], ["root"]);
    await signedInWith("phone");
    const prompt = passkeyPrompt();
    const { documents } = await signRevocation(await prepareRevocation("root", options), []);
    expect(signersOf(documents)).toEqual({ [await idOf("root")]: await idOf("phone") });
    expect(prompt).toHaveBeenCalledTimes(1);
  }
});

test("a computer is removed by this browser, without a prompt", async () => {
  await connect([{ name: "root" }, { name: "laptop", kind: "CLI" }], ["laptop"]);
  const session = await signedInWith("root");
  const prompt = passkeyPrompt();
  const { documents } = await signRevocation(await prepareRevocation("laptop", options), []);
  expect(signersOf(documents)).toEqual({ [await idOf("laptop")]: session });
  expect(prompt).not.toHaveBeenCalled();
});

const lost: Key[] = [
  { name: "root" },
  { name: "phone" },
  { name: "laptop", kind: "CLI" },
  { name: "gpu1", kind: "MACHINE" },
];
const everything = ["phone", "laptop", "gpu1"];

test("a lost Passkey with a computer and a machine: one prompt, the browser signs the others", async () => {
  await connect(lost, everything);
  const session = await signedInWith("root");
  const prompt = passkeyPrompt();
  const { documents } = await signRevocation(await prepareRevocation("phone", options), []);
  expect(signersOf(documents)).toEqual({
    [await idOf("phone")]: await idOf("root"),
    [await idOf("laptop")]: session,
    [await idOf("gpu1")]: session,
  });
  expect(prompt).toHaveBeenCalledTimes(1);
});

test("a session of the Passkey being revoked, or of a removed one, signs nothing", async () => {
  await connect(lost, everything);
  await signedInWith("phone");
  expect((await prepareRevocation("phone", options)).bySession).toEqual([]);
  await connect([{ name: "root" }, { name: "gone", removed: true }, ...lost.slice(2)], ["laptop"]);
  await signedInWith("gone");
  expect((await prepareRevocation("laptop", options)).bySession).toEqual([]);
});

test("one prompt a press; a cancelled one keeps what is confirmed and sends nothing", async () => {
  await connect(lost, everything);
  const prompt = passkeyPrompt([2]);
  const prep = await prepareRevocation("phone", options);
  expect(prep.byPasskey).toHaveLength(3);
  const first = await signRevocation(prep, []);
  expect(first).toMatchObject({ documents: null, confirmed: [{}] });
  await expect(signRevocation(prep, first.confirmed)).rejects.toBeInstanceOf(CeremonyCancelled);
  const second = await signRevocation(prep, first.confirmed);
  expect(second.documents).toBeNull();
  const { documents } = await signRevocation(prep, second.confirmed);
  const root = await idOf("root");
  const ids = await Promise.all(everything.map(idOf));
  expect(signersOf(documents)).toEqual(Object.fromEntries(ids.map((id) => [id, root])));
  expect(prompt).toHaveBeenCalledTimes(4);
});

test("the page says how many confirmations it takes, and what is done and left", () => {
  expect(confirmationWords(0, 1)).toBeUndefined();
  expect(confirmationWords(0, 3)).toContain("確認 3 次");
  expect(confirmationWords(1, 3)).toBe("已確認 1 次，還要 2 次才會生效。請繼續確認。");
});

const offered = async () =>
  (await prepareRevocation("one", options)).chain.map((passkey) => passkey.label);

test("only the Passkeys that stay, and that Portal still has, are offered", async () => {
  await connect([{ name: "one" }, { name: "two" }], ["one"]);
  expect(await offered()).toEqual(["two"]);
  await connect([{ name: "one" }, { name: "two", removed: true }, { name: "three" }], ["one"]);
  expect(await offered()).toEqual(["three"]);
});

test("with no Passkey left to confirm, it says what comes first and opens no prompt", async () => {
  const prompt = passkeyPrompt();
  for (const others of [[], [{ name: "two", removed: true }]]) {
    await connect([{ name: "one" }, ...others], ["one"]);
    const prep = await prepareRevocation("one", options);
    await expect(signRevocation(prep, [])).rejects.toThrow(ANOTHER_PASSKEY_FIRST);
  }
  expect(prompt).not.toHaveBeenCalled();
});

test("without a Passkey to offer, no prompt opens: the browser would take any Passkey", async () => {
  const prompt = passkeyPrompt();
  await expect(requestSignature(new Uint8Array(32), [])).rejects.toMatchObject({
    code: "not_in_chain",
  });
  expect(prompt).not.toHaveBeenCalled();
});
