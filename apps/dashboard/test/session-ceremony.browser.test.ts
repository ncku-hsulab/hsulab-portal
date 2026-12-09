import { expect, test } from "bun:test";
import { chrome, fixtureTimeout, runFixture, source } from "./browser-fixture";

/*
 * Login-bound browser signing in a real browser (PROTOCOL.md 12.3): with this browser's key the
 * ceremony signs with one tap and no Passkey prompt, the envelope carries a p256 signature that
 * WebCrypto verifies and the delegation in the proof of its Passkey; a high-risk change after
 * 10 minutes falls back to 「用 Passkey …」; 「用其他裝置核准」 is offered beside it.
 */
test.skipIf(!chrome)(
  "a session key signs with one tap; a late high-risk change asks for a Passkey",
  async () => {
    const code = `
import { createRoot } from "react-dom/client";
const check = (condition, message) => { if (!condition) throw new Error(message); };
const wait = async (condition, what) => { const deadline = Date.now() + 8000; while (!condition()) { if (Date.now() > deadline) throw new Error("UI did not settle: " + what); await new Promise((r) => setTimeout(r, 20)); } };
const button = (text) => [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);

async function seed(issuedAt) {
  const record = await newSessionKey("Chrome · Mac");
  const doc = delegationDocument(record, "c2VydmVyLWNoYWxsZW5nZS1ub25jZQ", issuedAt);
  const { payload } = await delegationChallenge(doc);
  await writeSession({ ...record, payload, issuedAt: doc.issuedAt, expiresAt: doc.expiresAt,
    assertion: { credentialId: "c", authenticatorData: "AA", clientDataJSON: "AA", signature: "AA" },
    passkeyKeyId: "sha256:pk", registeredId: "row" });
  return record;
}
let passkeyLink;

function mount(highRisk, onEnvelope) {
  const root = document.createElement("div");
  document.body.append(root);
  createRoot(root).render(
    <SignStage machine="gpu1" hero={() => <div />} signLabel="簽署" onBack={() => {}} onFinish={() => {}}
      prepare={async () => ({
        input: await signingInput({ type: "hsulab.machine-policy/1", version: 2 }),
        review: { sentence: [{ text: "分享 gpu1" }], rows: [], also: [], risks: [], from: 0, to: 0 },
        chain: [], chains: [{ links: [passkeyLink] }], session: { highRisk }, documentKind: "machine-policy",
      })}
      submit={async (envelope) => { onEnvelope(envelope); }} />,
  );
  return root;
}

try {
  const { SignStage } = await import(${source("features/connect/signing/sign-stage.tsx")});
  const { signingInput } = await import(${source("features/connect/signing/document.ts")});
  const { canonicalBytes } = await import(${source("lib/connect-jcs.ts")});
  const { toBase64Url, fromBase64Url } = await import(${source("features/connect/signing/bytes.ts")});
  const { newSessionKey, delegationDocument, delegationChallenge } = await import(${source("features/connect/session/key.ts")});
  const { writeSession } = await import(${source("features/connect/session/store.ts")});
  Object.assign(globalThis, { SignStage, signingInput, canonicalBytes, toBase64Url, fromBase64Url, newSessionKey, delegationDocument, delegationChallenge, writeSession });
  passkeyLink = { payload: toBase64Url(canonicalBytes({ type: "hsulab.device-link/1", newKey: { keyId: "sha256:pk" } })), signatures: [] };
  // Signed in 3 hours ago: a lower-risk change signs with one tap.
  const record = await seed(new Date(Date.now() - 3 * 3600_000));
  let envelope;
  const first = mount(false, (value) => (envelope = value));
  await wait(() => button("簽署"), "the plain 簽署 button");
  check(!first.textContent.includes("用 Passkey"), "no Passkey wording with this browser's key");
  check(button("用其他裝置核准"), "another device is offered beside it");
  button("簽署").click();
  await wait(() => envelope, "the upload");
  const signature = envelope.signatures[0];
  check(signature.type === "p256" && signature.keyId === record.keyId, "a p256 signature by this browser");
  const point = fromBase64Url(record.point);
  const key = await crypto.subtle.importKey("raw", point, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromBase64Url(signature.signature), fromBase64Url(envelope.payload));
  check(ok, "the signature verifies over the payload");
  check(envelope.chains[0].delegation?.payload, "the delegation rides in the proof of its Passkey");
  first.remove();

  // The same key, a high-risk change 3 hours after the sign-in: a Passkey signs instead.
  const second = mount(true, () => {});
  await wait(() => button("用 Passkey 簽署"), "the Passkey button for a late high-risk change");
  second.remove();

  // Signed in 2 minutes ago: even a high-risk change signs with one tap.
  await seed(new Date(Date.now() - 2 * 60_000));
  const third = mount(true, () => {});
  await wait(() => button("簽署"), "one tap within 10 minutes of the sign-in");
  third.remove();
  document.body.dataset.result = "PASS";
} catch (error) {
  document.body.dataset.result = String(error?.message ?? error);
}
`;
    const results = await runFixture(
      code,
      (process.env.SIZES ?? "375,812;820,1180;1440,900").split(";"),
    );
    expect(results).toEqual(["PASS", "PASS", "PASS"]);
  },
  fixtureTimeout(3),
);
