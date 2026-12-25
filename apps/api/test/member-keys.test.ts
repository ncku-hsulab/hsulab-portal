import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, verify, type KeyObject } from "node:crypto";
import test from "node:test";
import { canonicalBytes, type Json } from "../../../packages/connect-jcs.ts";
import {
  DEVICE_LINK_TYPE,
  parsePasskeyLink,
  passkeyKeyId,
} from "../src/features/connect-bridge/device-link.ts";
import { memberKeys } from "../src/features/connect-bridge/member-keys.ts";
import { readConfig } from "../src/lib/config.ts";

const secret = (key: KeyObject) => key.export({ format: "der", type: "pkcs8" }).toString("base64");
const raw = (key: KeyObject) => String(key.export({ format: "jwk" }).x);
const current = generateKeyPairSync("ed25519");
const other = generateKeyPairSync("ed25519");

test("the listed keys are published and trusted, and the private key signs with one of them", () => {
  const keys = memberKeys({
    CONNECT_MEMBER_KEY: secret(current.privateKey),
    CONNECT_MEMBER_PUBLIC_KEYS: [other, current, other].map((pair) => raw(pair.publicKey)),
  });
  const payload = Buffer.from("link");
  const signature = keys.sign!(payload);
  assert.equal(signature.type, "portal");
  assert.ok(
    verify(null, payload, current.publicKey, Buffer.from(signature.signature, "base64url")),
  );
  assert.deepEqual(
    keys.published.map((jwk) => jwk.x),
    [raw(other.publicKey), raw(current.publicKey)],
  );
  assert.deepEqual(
    keys.published.map((jwk) => jwk.kid),
    [...keys.trusted.keys()],
  );
  assert.equal(signature.keyId, keys.published[1]!.kid);
  const jwk = keys.published[0]!;
  assert.deepEqual(Object.keys(jwk).sort(), ["alg", "crv", "kid", "kty", "use", "x"]);
  assert.ok(createPublicKey({ format: "jwk", key: { ...jwk } }));
});

test("a key is published before it signs: without the private key Portal signs nothing", () => {
  const keys = memberKeys({ CONNECT_MEMBER_PUBLIC_KEYS: [raw(current.publicKey)] });
  assert.equal(keys.sign, null);
  assert.equal(keys.trusted.size, 1);
  assert.equal(keys.published.length, 1);
});

test("a member key that verifiers would not trust stops Portal at start", () => {
  const CONNECT_MEMBER_KEY = secret(current.privateKey);
  for (const CONNECT_MEMBER_PUBLIC_KEYS of [[], [raw(other.publicKey)]])
    assert.throws(
      () => memberKeys({ CONNECT_MEMBER_KEY, CONNECT_MEMBER_PUBLIC_KEYS }),
      /must list the public key/,
    );
  const p256 = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
  assert.throws(
    () => memberKeys({ CONNECT_MEMBER_KEY: secret(p256), CONNECT_MEMBER_PUBLIC_KEYS: [] }),
    /Ed25519/,
  );
});

test("the member key settings are read from the environment", () => {
  const env = {
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "x".repeat(32),
  };
  const member = { CONNECT_MEMBER_KEY: secret(current.privateKey) };
  assert.throws(() => readConfig({ ...env, ...member }), /CONNECT_SEALING_KEY/);
  const sealed = { ...env, ...member, CONNECT_SEALING_KEY: "s".repeat(32) };
  assert.deepEqual(readConfig(sealed).CONNECT_MEMBER_PUBLIC_KEYS, []);
  const two = `${raw(other.publicKey)}, ${raw(current.publicKey)}`;
  assert.equal(
    readConfig({ ...sealed, CONNECT_MEMBER_PUBLIC_KEYS: two }).CONNECT_MEMBER_PUBLIC_KEYS.length,
    2,
  );
  assert.throws(() => readConfig({ ...sealed, CONNECT_MEMBER_PUBLIC_KEYS: "short" }));
});

const cose = (alg: string) =>
  Buffer.from(`a50102${alg}2001215820${"11".repeat(32)}225820${"22".repeat(32)}`, "hex");
const passkey = cose("0326");
const userId = "11111111-1111-4111-8111-111111111111";
const link = {
  type: DEVICE_LINK_TYPE,
  userId,
  chainSeq: 3,
  prevHash: "A".repeat(43),
  newKey: {
    keyId: passkeyKeyId(passkey),
    type: "webauthn",
    publicKey: passkey.toString("base64url"),
    label: "iPhone",
  },
  label: "iPhone",
};
const encode = (doc: Json) => Buffer.from(canonicalBytes(doc)).toString("base64url");
const parse = (payload: unknown, member = { userId, passkey: passkey as Uint8Array }) =>
  parsePasskeyLink(payload, member);

test("Portal signs the link that adds the caller's own Passkey, byte for byte", () => {
  const parsed = parse(encode(link));
  assert.ok(parsed?.bytes.equals(canonicalBytes(link)));
  assert.equal(parsed?.document.chainSeq, 3);
  assert.ok(parse(encode({ ...link, chainSeq: 1, prevHash: "" })), "after an implicit root");
});

test("Portal signs no link that does anything else", () => {
  const other = cose("0327");
  const refused: [string, Json][] = [
    ["another member", { ...link, userId: "22222222-2222-4222-8222-222222222222" }],
    [
      "another key",
      { ...link, newKey: { ...link.newKey, publicKey: other.toString("base64url") } },
    ],
    ["another key ID", { ...link, newKey: { ...link.newKey, keyId: passkeyKeyId(other) } }],
    ["a computer", { ...link, newKey: { ...link.newKey, type: "ed25519" } }],
    ["a noise key", { ...link, noiseKey: "A".repeat(43) }],
    ["a machine", { ...link, kind: "MACHINE" }],
    ["a kind at all", { ...link, kind: "" }],
    ["the start of a chain", { ...link, chainSeq: 0, prevHash: "" }],
    ["a later link without the head", { ...link, chainSeq: 2, prevHash: "" }],
    ["an unknown member", { ...link, scope: "admin" }],
    ["an unknown key member", { ...link, newKey: { ...link.newKey, admin: true } }],
    ["another document", { ...link, type: "hsulab.key-revocation/1" }],
    ["control characters", { ...link, label: "a\u0007" }],
  ];
  for (const [name, doc] of refused) assert.equal(parse(encode(doc)), null, name);
  const spaced = Buffer.from(JSON.stringify(link, null, 1)).toString("base64url");
  assert.equal(parse(spaced), null, "not canonical");
  assert.equal(parse(`${encode(link)}=`), null, "padded");
  assert.equal(parse(undefined), null);
  const rsa = Buffer.from("a2010703382f", "hex");
  const unable = {
    ...link,
    newKey: { ...link.newKey, keyId: passkeyKeyId(rsa), publicKey: rsa.toString("base64url") },
  };
  assert.equal(parse(encode(unable), { userId, passkey: rsa }), null, "a Passkey that cannot sign");
});
