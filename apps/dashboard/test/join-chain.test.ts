import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Passkey } from "../src/api/contract";
import { reauthLevel } from "../src/features/account/reauth/reauth-context";
import { setTokenSource } from "../src/features/connect/api/token";
import { retiredRefusal } from "../src/features/connect/signing-devices/chain-bootstrap";
import { errorMessage } from "../src/lib/errors";
import { joinChain, joinNewPasskey } from "../src/features/connect/signing-devices/join-chain";

const passkey = {
  id: "11111111-1111-4111-8111-111111111111",
  nickname: "iPhone",
  provider: null,
  publicKey: "cose",
  credentialId: "cred",
  canSign: true,
} as unknown as Passkey;
const linkable = { label: "iPhone", publicKey: "cose", credentialId: "cred" };
const signature = { type: "portal", keyId: "sha256:member", signature: "sig" };

const DRAFT = "/api/v1/device-keys/link-draft";
const SIGN = `/api/v1/me/passkeys/${passkey.id}/chain-link`;
const ADD = "/api/v1/device-keys";
type Answer = [status: number, body: unknown];
const working: Record<string, Answer> = {
  [DRAFT]: [200, { payload: "link", challenge: "c", chainSeq: 3, prevHash: "h" }],
  [SIGN]: [200, { signature }],
  [ADD]: [
    201,
    { id: "k", kind: "PASSKEY", label: "iPhone", chainSeq: 3, publicKey: "cose", createdAt: "t" },
  ],
};

const realFetch = globalThis.fetch;
let asked: { path: string; body: unknown }[] = [];
/** `first` answers the first call of a path only. */
function answer(changed: Record<string, Answer> = {}, first: Record<string, Answer> = {}) {
  const answers = { ...working, ...changed };
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(input), "http://localhost").pathname;
    asked.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const [status, body] = first[path] ?? answers[path] ?? [500, {}];
    delete first[path];
    return Response.json(body, { status });
  }) as typeof fetch;
}
const paths = () => asked.map((call) => call.path);

beforeEach(() => {
  asked = [];
  setTokenSource(async () => ({
    token: "t",
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
  }));
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("Connect drafts the link, Portal signs it unchanged, and Connect takes it", async () => {
  answer();
  expect(await joinChain(passkey)).toBe("joined");
  expect(asked.slice(0, 3)).toEqual([
    { path: DRAFT, body: { kind: "PASSKEY", ...linkable } },
    { path: SIGN, body: { payload: "link" } },
    {
      path: ADD,
      body: { kind: "PASSKEY", ...linkable, link: { payload: "link", signatures: [signature] } },
    },
  ]);
});

test("without a member key, or without a chain, the flows of before take over", async () => {
  answer({ [SIGN]: [503, { error: "member_key_not_configured" }] });
  expect(await joinChain(passkey)).toBe("own_signature");
  expect(paths()).toEqual([DRAFT, SIGN]);
  asked = [];
  answer({ [DRAFT]: [422, { code: "no_signer_chain" }] });
  expect(await joinChain(passkey)).toBe("own_signature");
  expect(paths()).toEqual([DRAFT]);
});

test("a chain whose root Portal no longer knows is not joined: signing starts again", async () => {
  const unbound: Answer = [409, { code: "chain_root_unbound" }];
  for (const path of [DRAFT, ADD]) {
    answer({ [path]: unbound });
    expect(await joinChain(passkey)).toBe("restart");
    expect(await joinNewPasskey(passkey)).toBe(false);
  }
});

test("a Passkey that stopped signing cannot join again, and it is said", async () => {
  answer({ [ADD]: [409, { code: "device_key_revoked" }] });
  const failure = await joinChain(passkey).catch((error: unknown) => error);
  expect(retiredRefusal(failure)).toBe(true);
});

test("a verification that Portal asks for reaches the dialog", async () => {
  answer({ [SIGN]: [403, { error: "strong_factor_required" }] });
  const failure = await joinChain(passkey).catch((error: unknown) => error);
  expect(reauthLevel(failure)).toBe("strong");
  expect(paths()).toEqual([DRAFT, SIGN]);
});

test("a Passkey that Connect has not heard of yet joins a moment later, with one signature", async () => {
  const unknown: Answer = [422, { code: "passkey_not_registered" }];
  answer({}, { [DRAFT]: unknown, [ADD]: unknown });
  expect(await joinChain(passkey)).toBe("joined");
  expect(paths().slice(0, 5)).toEqual([DRAFT, DRAFT, SIGN, ADD, ADD]);
});

test("a Passkey that Connect still does not know is not said to be missing: only time helps", async () => {
  answer({ [DRAFT]: [422, { code: "passkey_not_registered" }] });
  const failure = await joinChain(passkey).catch((error: unknown) => error);
  expect(errorMessage(failure, "")).toBe("這把 Passkey 還在準備，請一分鐘後再按「開啟簽署」。");
  expect(paths().length).toBeGreaterThan(1);
}, 10_000);

test("joining after a Passkey was added never fails and never holds the flow", async () => {
  answer();
  expect(await joinNewPasskey(passkey)).toBe(true);
  for (const refusal of [
    { [ADD]: [409, { code: "device_key_revoked" }] },
    { [SIGN]: [403, { error: "recent_login_required" }] },
    { [DRAFT]: [500, {}] },
  ] as Record<string, Answer>[]) {
    answer(refusal);
    expect(await joinNewPasskey(passkey)).toBe(false);
  }
  asked = [];
  expect(await joinNewPasskey({ ...passkey, canSign: false })).toBe(false);
  expect(asked).toEqual([]);
  globalThis.fetch = (() => new Promise(() => undefined)) as unknown as typeof fetch;
  expect(await joinNewPasskey(passkey, 20)).toBe(false);
});
