import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import {
  deviceLinkOffer,
  verifyLinkAssertion,
} from "../src/features/cli-access/device-link-approval.ts";
import { cliConfirmPage } from "../src/features/cli-access/pages.ts";
import { AuthFailureLog } from "../src/features/connect-bridge/credentials.ts";
import {
  CONNECT_RP_ORIGIN,
  deviceLinkChallenge,
  deviceLinkRp,
  keyFingerprint,
  parseDeviceLink,
  passkeyCanSign,
  parseConnectKey,
  chainStartPayload,
  passkeyKeyId,
} from "../src/features/connect-bridge/device-link.ts";
import { canonicalizeText, isCanonical, JcsError } from "../../../packages/connect-jcs.ts";
import { parseCandidate } from "../src/features/app-routes/gateway-config.ts";
import { machineRouteChanges } from "../src/features/connect-bridge/machine-events.ts";
import { allowedForwards } from "../src/features/connect-bridge/notify.ts";
import { ServedSnapshots } from "../src/features/connect-bridge/stream-routes.ts";
import { connectClaims } from "../src/features/connect-bridge/token.ts";
import {
  connectChainCreated,
  connectChainReset,
  connectAccessRequest,
  connectGrantAdded,
  connectTopics,
} from "../src/features/notifications/catalog.ts";
import { categories, channelEnabled } from "../src/features/notifications/topics.ts";

// The shared vectors are read in place from the public hsulab-connect-protocol checkout (never
// copied here): HSULAB_CONNECT_VECTORS (the vectors directory itself), or a sibling
// `hsulab-connect-protocol` of a parent directory, as the dashboard's signing tests find them.
function vectorsDir(): URL {
  if (process.env.HSULAB_CONNECT_VECTORS)
    return new URL(`file://${process.env.HSULAB_CONNECT_VECTORS.replace(/\/$/, "")}/`);
  let dir = new URL("./", import.meta.url);
  for (let depth = 0; depth < 8; depth++) {
    const candidate = new URL("hsulab-connect-protocol/testdata/vectors/", dir);
    if (existsSync(new URL("jcs.json", candidate))) return candidate;
    dir = new URL("../", dir);
  }
  return new URL("hsulab-connect-protocol/testdata/vectors/", dir);
}
const VECTORS = vectorsDir();
const vectorsPresent = existsSync(new URL("jcs.json", VECTORS));
const vectors = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(name, VECTORS), "utf8")) as T;
const skip = vectorsPresent
  ? false
  : "hsulab-connect-protocol checkout not found next to the worktrees";

test("JCS vectors: canonical output and rejections", { skip }, () => {
  const suite = vectors<{
    cases: { name: string; input: string; canonical: string }[];
    rejects: { name: string; input: string }[];
  }>("jcs.json");
  for (const item of suite.cases)
    assert.equal(canonicalizeText(item.input), item.canonical, item.name);
  for (const item of suite.rejects)
    assert.throws(() => canonicalizeText(item.input), JcsError, item.name);
});

type Step = {
  name: string;
  envelope: {
    payload: string;
    signatures: {
      type: string;
      keyId: string;
      authenticatorData?: string;
      clientDataJSON?: string;
      signature: string;
    }[];
  };
  expect: { accept?: boolean; headHash?: string; reject?: string };
};
type Chain = {
  cases: {
    name: string;
    verifier: { rpId: string; origins: string[] };
    initial: { keys: { keyId: string; type: string; publicKey: string }[] };
    steps: Step[];
  }[];
};

test("device-chain vectors: payloads, challenges and head hashes", { skip }, () => {
  const chain = vectors<Chain>("device-chain.json");
  for (const item of chain.cases)
    for (const step of item.steps) {
      const bytes = Buffer.from(step.envelope.payload, "base64url");
      assert.ok(isCanonical(bytes), `${item.name}: canonical`);
      // headHash and the WebAuthn challenge are the same function of the payload bytes.
      if (step.expect.headHash) assert.equal(deviceLinkChallenge(bytes), step.expect.headHash);
      for (const signature of step.envelope.signatures.filter((sig) => sig.type === "webauthn")) {
        const client = JSON.parse(Buffer.from(signature.clientDataJSON!, "base64url").toString());
        assert.equal(client.challenge, deviceLinkChallenge(bytes), `${item.name}: challenge`);
        assert.equal(client.origin, CONNECT_RP_ORIGIN);
      }
      // Portal offers to sign only later links that add a CLI key (no `kind`: MACHINE links are
      // signed by a CLI key, never on the confirm page) with its Noise key.
      const document = JSON.parse(bytes.toString()) as {
        chainSeq: number;
        kind?: string;
        newKey: { type: string };
        noiseKey?: string;
      };
      const signable =
        document.chainSeq >= 1 &&
        document.kind === undefined &&
        document.newKey.type === "ed25519" &&
        Boolean(document.noiseKey);
      assert.equal(
        parseDeviceLink(step.envelope.payload) !== null,
        signable,
        `${item.name}: parse`,
      );
    }
});

test(
  "device-chain vectors: the passkey assertion verifies as Portal checks it",
  { skip },
  async () => {
    const chain = vectors<Chain>("device-chain.json");
    const item = chain.cases.find((entry) =>
      entry.steps.some(
        (step) =>
          step.envelope.signatures.some((sig) => sig.type === "webauthn") && step.expect.accept,
      ),
    )!;
    const step = item.steps.find((entry) =>
      entry.envelope.signatures.some((sig) => sig.type === "webauthn"),
    )!;
    const signature = step.envelope.signatures.find((sig) => sig.type === "webauthn")!;
    const key = item.initial.keys.find((entry) => entry.keyId === signature.keyId)!;
    const cose = Buffer.from(key.publicKey, "base64url");
    assert.equal(
      passkeyKeyId(new Uint8Array(cose)),
      signature.keyId,
      "keyId is sha256 of the COSE bytes",
    );
    const rp = deviceLinkRp("https://portal.hsulab.net", "https://portal.hsulab.net")!;
    const id = "dmVjdG9yLWNyZWRlbnRpYWw";
    const result = await verifyAuthenticationResponse({
      response: {
        id,
        rawId: id,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          authenticatorData: signature.authenticatorData!,
          clientDataJSON: signature.clientDataJSON!,
          signature: signature.signature,
        },
      },
      expectedChallenge: deviceLinkChallenge(Buffer.from(step.envelope.payload, "base64url")),
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpId,
      requireUserVerification: true,
      credential: { id, publicKey: new Uint8Array(cose), counter: 0 },
    });
    assert.ok(result.verified);
    assert.ok(result.authenticationInfo.userVerified);
    // A wrong challenge (another document) fails.
    await assert.rejects(
      verifyAuthenticationResponse({
        response: {
          id,
          rawId: id,
          type: "public-key",
          clientExtensionResults: {},
          response: {
            authenticatorData: signature.authenticatorData!,
            clientDataJSON: signature.clientDataJSON!,
            signature: signature.signature,
          },
        },
        expectedChallenge: deviceLinkChallenge(Buffer.from("{}")),
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpId,
        requireUserVerification: true,
        credential: { id, publicKey: new Uint8Array(cose), counter: 0 },
      }),
    );
  },
);

test("device link: RP and origin are portal.hsulab.net, loopback only in development", () => {
  assert.deepEqual(deviceLinkRp("https://portal.hsulab.net", "https://portal.hsulab.net"), {
    rpId: "portal.hsulab.net",
    origin: "https://portal.hsulab.net",
  });
  assert.equal(deviceLinkRp("https://staging.hsulab.net", "https://staging.hsulab.net"), null);
  assert.equal(deviceLinkRp("https://portal.hsulab.net", "https://evil.example"), null);
  assert.deepEqual(deviceLinkRp("http://localhost:5173", "http://localhost:3002"), {
    rpId: "localhost",
    origin: "http://localhost:3002",
  });
  assert.equal(keyFingerprint(`sha256:${"ab12".repeat(16)}`), "ab12 ab12 ab12 ab12");
});

test("device link: only canonical, well-formed CLI links", () => {
  const key = Buffer.alloc(32, 7);
  const keyId = `sha256:${createHash("sha256").update(key).digest("hex")}`;
  const doc = {
    chainSeq: 1,
    label: "MacBook",
    newKey: { keyId, label: "MacBook", publicKey: key.toString("base64url"), type: "ed25519" },
    noiseKey: Buffer.alloc(32, 9).toString("base64url"),
    prevHash: "A".repeat(43),
    type: "hsulab.device-link/1",
    userId: "5a9e2b41-0c7d-4f3e-8b65-1d2c3e4f5a60",
  };
  const encode = (value: string) => Buffer.from(value).toString("base64url");
  const canonical = canonicalizeText(JSON.stringify(doc));
  const link = parseDeviceLink(encode(canonical));
  assert.ok(link);
  assert.equal(link.challenge, deviceLinkChallenge(Buffer.from(canonical)));
  assert.equal(parseDeviceLink(encode(JSON.stringify(doc, null, 1))), null, "not canonical");
  assert.equal(
    parseDeviceLink(encode(canonicalizeText(JSON.stringify({ ...doc, extra: 1 })))),
    null,
  );
  assert.equal(
    parseDeviceLink(
      encode(
        canonicalizeText(
          JSON.stringify({ ...doc, newKey: { ...doc.newKey, keyId: `sha256:${"0".repeat(64)}` } }),
        ),
      ),
    ),
    null,
    "keyId must match the key",
  );
  assert.equal(parseDeviceLink(`${encode(canonical)}=`), null, "padded base64");
  assert.equal(parseDeviceLink(123), null);
  // An empty chain: the passkey that signs link 1 becomes the root (PROTOCOL §12.1a).
  const first = (seq: number) =>
    parseDeviceLink(
      encode(canonicalizeText(JSON.stringify({ ...doc, chainSeq: seq, prevHash: "" }))),
    );
  assert.ok(first(1), "link 1 may start an empty chain");
  assert.equal(first(2), null, "an empty prevHash only starts a chain");
});

test("confirm page: the link button is offered only with a usable link", () => {
  const base = {
    action: "/interaction/x",
    approve: { decision: "approve" },
    deny: { decision: "deny" },
    deviceName: "MacBook",
    ipAddress: "10.0.0.1",
    requestedAt: new Date(0),
    username: "ming",
    nonce: "bm9uY2U=",
  };
  const plain = cliConfirmPage(base);
  assert.ok(plain.includes(">核准</button>"));
  assert.ok(!plain.includes("data-link"));
  const offered = cliConfirmPage({
    ...base,
    link: {
      kind: "offer",
      fields: { decision: "link" },
      label: "MacBook <b>",
      fingerprint: "ab12 cd34 ef56 7890",
      chainSeq: 2,
      options: {
        challenge: "Y2hhbGxlbmdl",
        rpId: "portal.hsulab.net",
        credentials: [{ id: "abc", transports: ["internal"] }],
      },
    },
  });
  assert.ok(offered.includes("data-link hidden>核准並開啟簽署"));
  assert.ok(offered.includes('class="btn" data-login type="submit">只登入</button>'));
  // The two scripts run as one block: the second must not be parsed as a call of the first.
  assert.ok(offered.includes("})();(()=>{const btn="));
  assert.ok(offered.includes("MacBook &lt;b&gt;"), "escaped");
  assert.ok(offered.includes('"rpId":"portal.hsulab.net"'));
  assert.ok(offered.includes('userVerification:"required"'));
  assert.ok(
    !/<script(?![^>]*(nonce|application\/json))/.test(offered),
    "every script is nonce'd or data",
  );
  const unavailable = cliConfirmPage({
    ...base,
    link: { kind: "unavailable", reason: "no_passkey" },
  });
  assert.ok(unavailable.includes("還沒有 Passkey"));
  assert.ok(!unavailable.includes("data-link"));
});

test("machine events: direct candidates parse strictly", () => {
  assert.deepEqual(parseCandidate("10.70.0.20:8888"), { host: "10.70.0.20", port: 8888 });
  assert.deepEqual(parseCandidate("[fd00::1]:22"), { host: "fd00::1", port: 22 });
  for (const bad of [
    "10.70.0.20",
    "10.70.0.20:0",
    "10.70.0.20:70000",
    "host:80",
    "999.1.1.1:80",
    "[::1",
  ])
    assert.equal(parseCandidate(bad), null, bad);
});

test("notify: only the exact deny target is forwarded", () => {
  const requestId = "11111111-2222-4333-8444-555555555501";
  const now = new Date("2026-11-29T12:00:00Z");
  const data = { requestId, expiresAt: "2026-11-30T00:00:00Z" };
  const event = (actions: unknown) =>
    ({ id: "e", topic: "connect.access_request", recipient: "x", data, actions }) as never;
  const url = `https://connect.hsulab.net/api/v1/requests/${requestId}/deny`;
  const good = allowedForwards(
    "https://connect.hsulab.net",
    event([{ id: "deny", method: "POST", url, token: "t".repeat(20) }]),
    data,
    now,
  );
  assert.equal(good.forwards.length, 1);
  assert.equal(good.forwards[0]!.expiresAt.toISOString(), "2026-11-30T00:00:00.000Z");
  for (const action of [
    { id: "deny", method: "GET", url, token: "t".repeat(20) },
    { id: "approve", method: "POST", url, token: "t".repeat(20) },
    { id: "deny", method: "POST", url: `${url}?x=1`, token: "t".repeat(20) },
    { id: "deny", method: "POST", url: url.replace("connect.", "evil."), token: "t".repeat(20) },
    { id: "deny", method: "POST", url, token: "short" },
  ]) {
    const result = allowedForwards("https://connect.hsulab.net", event([action]), data, now);
    assert.equal(result.forwards.length, 0, JSON.stringify(action));
    assert.ok(result.ignored);
  }
  assert.equal(
    allowedForwards(
      "https://connect.hsulab.net",
      event([{ id: "deny", method: "POST", url, token: "t".repeat(20) }]),
      data,
      new Date("2026-12-01T00:00:00Z"),
    ).forwards.length,
    0,
    "an expired request forwards nothing",
  );
});

test("notify: the access request renders with the requester as actor", () => {
  const data = connectAccessRequest.data.parse({
    requestId: "11111111-2222-4333-8444-555555555501",
    machineId: "7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10",
    machineName: "gpu1",
    requesterUserId: "9c3d7e10-6b2a-4d8f-a4c1-2e3f4a5b6c70",
    permissions: ["SSH"],
    sshAccounts: ["xiaoming"],
    durationSec: 14_400,
    reason: "thesis",
    expiresAt: "2026-11-30T12:00:00.123456789Z",
  });
  const text = connectAccessRequest.render(data, { actorName: "王小明", timeZone: "Asia/Taipei" });
  assert.equal(text.title, "王小明要求使用 gpu1");
  assert.ok(text.body.startsWith("SSH（xiaoming） · 4 小時"));
  assert.equal(
    connectAccessRequest.url({ type: "connect_request", id: "x" }, data),
    `/connect/requests/${data.requestId}`,
  );
  assert.throws(() => connectAccessRequest.data.parse({ ...data, machineName: "../admin" }));
});

test("stream: a repeat of the same generation within a minute is unprompted", () => {
  const served = new ServedSnapshots();
  served.served("c", 5, 0);
  assert.equal(served.repeat("c", 5, 30_000), true);
  assert.equal(served.repeat("c", 6, 30_000), false);
  assert.equal(served.repeat("c", 5, 61_000), false);
});

test("bridge auth failures: written once a minute with the rest counted", async () => {
  const rows: unknown[] = [];
  const log = new AuthFailureLog({
    auditEvent: { create: async (args: unknown) => rows.push(args) } as never,
  });
  log.record("malformed", 0);
  log.record("malformed", 10);
  log.record("malformed", 20);
  log.record("malformed", 61_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rows.length, 2);
  assert.deepEqual((rows[1] as { data: { detail: unknown } }).data.detail, {
    reason: "malformed",
    suppressed: 2,
  });
});

test("connect.grant_added: strict data, link, fingerprint and channels", () => {
  const data = connectGrantAdded.data.parse({
    machineId: "7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10",
    machineName: "gpu1",
    granteeName: "王小明",
    permissions: ["SSH", "FORWARD"],
    sshAccounts: ["xiaoming"],
    until: "2026-11-30T10:00:00Z",
    fingerprint: "apple river stone cloud",
  });
  const subject = { type: "connect_machine", id: data.machineId };
  assert.equal(connectGrantAdded.url(subject, data), "/connect/m/gpu1/access");
  assert.equal(connectGrantAdded.actions, undefined);
  assert.equal(connectGrantAdded.remoteActions, undefined, "no action button");
  assert.notEqual(
    connectGrantAdded.tag!(subject, data),
    connectGrantAdded.tag!(subject, { ...data, fingerprint: "other words here" }),
    "two grants on one machine are two pushes",
  );
  const text = connectGrantAdded.render(data, { actorName: null, timeZone: "Asia/Taipei" });
  assert.equal(text.title, "gpu1 新增了存取授權");
  assert.ok(text.body.startsWith("王小明：SSH、使用服務（xiaoming） · 到 2026/11/30 18:00"));
  assert.ok(text.body.includes("指紋 apple river stone cloud"));
  const permanent = connectGrantAdded.data.parse({ ...data, until: null });
  assert.ok(
    connectGrantAdded
      .render(permanent, { actorName: null, timeZone: "UTC" })
      .body.includes(" · 永久"),
  );
  for (const bad of [
    { ...data, extra: true },
    { ...data, machineName: "GPU_1" },
    { ...data, granteeName: "x".repeat(121) },
    { ...data, permissions: [] },
    { ...data, sshAccounts: Array.from({ length: 11 }, (_, i) => `u${i}`) },
    { ...data, until: "next week" },
    { ...data, fingerprint: "<script>" },
    { ...data, sshAccounts: undefined },
  ])
    assert.equal(
      connectGrantAdded.data.safeParse(bad).success,
      false,
      JSON.stringify(bad).slice(0, 80),
    );
  assert.ok(connectTopics.has("connect.grant_added"));
  // Push and the inbox are on by default; email is opt-in like every category.
  assert.equal(connectGrantAdded.category, "connect");
  for (const channel of ["push", "inbox"] as const)
    assert.equal(channelEnabled("connect", channel, undefined), true);
  assert.equal(channelEnabled("connect", "email", undefined), false);
  assert.equal(channelEnabled("connect", "email", { email: true }), true);
  assert.equal(categories.connect.required, undefined);
});

test("connect admin: the P6 claim takes the effective roles (one rule with the directory)", () => {
  const claims = connectClaims(
    {
      user: { id: "u", username: "a" } as never,
      roles: ["admin"],
      sessionId: "s",
      verifiedAt: new Date("2026-11-29T12:00:00.900Z"),
      factor: "PASSKEY",
    },
    "https://portal.hsulab.net",
    "https://connect.hsulab.net",
  );
  assert.equal(claims.admin, true);
  assert.deepEqual(claims.amr, ["passkey"], "the factor behind auth_time");
  assert.equal(
    claims.auth_time,
    Date.parse("2026-11-29T12:00:00Z") / 1000,
    "whole seconds, floored",
  );
});

test("stream keys: the chain is bounded and ordered, retired ends kept", async () => {
  const { streamKeyChain } = await import("../src/features/connect-bridge/directory.ts");
  const { STREAM_CHAIN_KEEP, notBeforeOf } = await import("../src/features/connect-bridge/keys.ts");
  const start = Date.parse("2026-01-01T00:00:00Z");
  const rows = Array.from({ length: 16 }, (_, index) => ({
    kid: `k${String(index).padStart(2, "0")}`,
    createdAt: new Date(start + index * 30 * 86_400_000),
    retiredAt: index < 14 ? new Date(start + (index + 1) * 30 * 86_400_000) : null,
    publicJwk: { x: `x${index}` },
    prevKid: index ? `k${String(index - 1).padStart(2, "0")}` : null,
    endorsement: index ? `sig${index}` : null,
  }));
  // k14 signs, k15 is upcoming.
  const chain = streamKeyChain(rows, "k14");
  assert.equal(chain.length, STREAM_CHAIN_KEEP + 2, "signing key + 12 predecessors + upcoming");
  assert.equal(chain[0]!.kid, "k02");
  assert.equal(chain.at(-1)!.kid, "k15");
  assert.equal(chain.at(-1)!.notAfter, null);
  assert.equal(chain[0]!.notAfter, rows[2]!.retiredAt!.toISOString());
  assert.equal(chain[0]!.notBefore, notBeforeOf(rows[2]!.createdAt));
  // A key without an endorsement (emergency or first) ends the chain.
  const broken = rows.map((row) =>
    row.kid === "k10" ? { ...row, prevKid: null, endorsement: null } : row,
  );
  assert.deepEqual(
    streamKeyChain(broken, "k14").map((entry) => entry.kid),
    ["k10", "k11", "k12", "k13", "k14", "k15"],
  );
});

test("connect.chain_created: strict data, security copy, signing page", () => {
  const data = connectChainCreated.data.parse({
    chainRootKeyId: `sha256:${"0123456789abcdef".repeat(4)}`,
    deviceLabel: "MacBook Air",
    method: "passkey",
  });
  assert.equal(
    connectChainCreated.url({ type: "connect_chain", id: "x" }, data),
    "/security/passkeys",
  );
  assert.equal(connectChainCreated.actions, undefined);
  assert.equal(connectChainCreated.remoteActions, undefined);
  const text = connectChainCreated.render(data, { actorName: null, timeZone: "UTC" });
  assert.equal(text.title, "你的帳號開啟了簽署");
  assert.ok(text.body.includes("「MacBook Air」以你的 Passkey 為根"));
  assert.ok(text.body.includes("0123 4567 89ab cdef"));
  assert.ok(text.body.endsWith("不是你開啟的，請立即重設簽署並變更登入方式。"));
  const firstUse = connectChainCreated.render(
    { ...data, method: "first_use" },
    { actorName: null, timeZone: "UTC" },
  );
  assert.ok(firstUse.body.includes("首次使用即信任"));
  for (const bad of [
    { ...data, extra: 1 },
    { ...data, chainRootKeyId: "sha256:ABC" },
    { ...data, deviceLabel: "" },
    { ...data, deviceLabel: "a\u0007b" },
    { ...data, method: "other" },
  ])
    assert.equal(connectChainCreated.data.safeParse(bad).success, false);
});

test("connect_key: only canonical, exact and complete keys", () => {
  const publicKey = Buffer.alloc(32, 1).toString("base64url");
  const noiseKey = Buffer.alloc(32, 2).toString("base64url");
  const encode = (text: string) => Buffer.from(text).toString("base64url");
  const good = encode(
    canonicalizeText(JSON.stringify({ publicKey, noiseKey, label: "MacBook Air" })),
  );
  const key = parseConnectKey(good);
  assert.ok(key);
  assert.equal(
    key.keyId,
    `sha256:${createHash("sha256").update(Buffer.alloc(32, 1)).digest("hex")}`,
  );
  // Link 1 of a new chain, which the device-link parser accepts as is.
  const link = parseDeviceLink(chainStartPayload("5a9e2b41-0c7d-4f3e-8b65-1d2c3e4f5a60", key));
  assert.ok(link);
  assert.equal(link.document.chainSeq, 1);
  assert.equal(link.document.prevHash, "");
  assert.deepEqual(link.document.newKey, {
    keyId: key.keyId,
    type: "ed25519",
    publicKey,
    label: "MacBook Air",
  });
  for (const [name, raw] of [
    ["not canonical", encode(JSON.stringify({ publicKey, noiseKey, label: "x" }))],
    ["whitespace", encode(`{"label": "x","noiseKey":"${noiseKey}","publicKey":"${publicKey}"}`)],
    [
      "extra field",
      encode(canonicalizeText(JSON.stringify({ publicKey, noiseKey, label: "x", kind: "CLI" }))),
    ],
    ["missing label", encode(canonicalizeText(JSON.stringify({ publicKey, noiseKey })))],
    ["empty label", encode(canonicalizeText(JSON.stringify({ publicKey, noiseKey, label: "" })))],
    [
      "long label",
      encode(canonicalizeText(JSON.stringify({ publicKey, noiseKey, label: "x".repeat(81) }))),
    ],
    [
      "control label",
      encode(canonicalizeText(JSON.stringify({ publicKey, noiseKey, label: "a\u0007" }))),
    ],
    [
      "31-byte key",
      encode(
        canonicalizeText(
          JSON.stringify({
            publicKey: Buffer.alloc(31).toString("base64url"),
            noiseKey,
            label: "x",
          }),
        ),
      ),
    ],
    [
      "33-byte noise key",
      encode(
        canonicalizeText(
          JSON.stringify({
            publicKey,
            noiseKey: Buffer.alloc(33).toString("base64url"),
            label: "x",
          }),
        ),
      ),
    ],
    ["padded base64", `${good}=`],
    ["not a string", 7],
    ["too long", "A".repeat(600)],
  ] as const)
    assert.equal(parseConnectKey(raw), null, name);
});

test("connect.chain_reset: strict data, security copy, signing page", () => {
  const data = connectChainReset.data.parse({ chainRootKeyId: null, reason: "emptied" });
  assert.equal(
    connectChainReset.url({ type: "connect_chain", id: "none" }, data),
    "/security/passkeys",
  );
  assert.equal(connectChainReset.remoteActions, undefined);
  const text = connectChainReset.render(data, { actorName: null, timeZone: "UTC" });
  assert.equal(text.title, "你的簽署已重設");
  assert.ok(text.body.includes("全部移除"));
  assert.ok(text.body.includes("請立即檢查帳號安全"));
  assert.ok(
    connectChainReset.data.safeParse({
      chainRootKeyId: `sha256:${"a".repeat(64)}`,
      reason: "reset",
    }).success,
  );
  for (const bad of [
    { chainRootKeyId: null, reason: "other" },
    { chainRootKeyId: "sha256:XY", reason: "reset" },
    { chainRootKeyId: null, reason: "reset", extra: 1 },
    { reason: "reset" },
  ])
    assert.equal(connectChainReset.data.safeParse(bad).success, false, JSON.stringify(bad));
});

test("passkeys: only ES256 and EdDSA keys can sign for Connect", () => {
  const hex = (value: string) => new Uint8Array(Buffer.from(value, "hex"));
  const x32 = "11".repeat(32);
  // {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}
  assert.ok(passkeyCanSign(hex(`a5010203262001215820${x32}225820${x32}`)));
  // {1: 1 (OKP), 3: -8 (EdDSA), -1: 6 (Ed25519), -2: x}
  assert.ok(passkeyCanSign(hex(`a4010103272006215820${x32}`)));
  // {1: 3 (RSA), 3: -257 (RS256), -1: n, -2: e}
  assert.equal(passkeyCanSign(hex(`a401030339010020590100${"22".repeat(256)}2143010001`)), false);
  // {1: 7, 3: -48 (ML-DSA-44)}
  assert.equal(passkeyCanSign(hex("a2010703382f")), false);
  assert.equal(passkeyCanSign(hex("ff00")), false, "not CBOR");
});

test("device link: an assertion from a passkey that cannot sign is refused", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const n = Buffer.from(jwk.n!, "base64url");
  // {1: 3 (RSA), 3: -257 (RS256), -1: n, -2: e}
  const cose = Buffer.concat([
    Buffer.from("a401030339010020590100", "hex"),
    n,
    Buffer.from("2143", "hex"),
    Buffer.from(jwk.e!, "base64url"),
  ]);
  assert.equal(passkeyCanSign(new Uint8Array(cose)), false);
  const userId = "11111111-1111-4111-8111-111111111111";
  const link = parseDeviceLink(chainStartPayload(userId, parseConnectKey(connectKeyParam())!))!;
  const rp = { rpId: "localhost", origin: "http://localhost:5173" };
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge: link.challenge, origin: rp.origin }),
  );
  const authenticatorData = Buffer.concat([
    createHash("sha256").update(rp.rpId).digest(),
    Buffer.from([0x05]),
    Buffer.from([0, 0, 0, 1]),
  ]);
  const signature = sign(
    "sha256",
    Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]),
    privateKey,
  );
  const id = "cnNhLWtleQ";
  const response = {
    id,
    rawId: id,
    type: "public-key" as const,
    clientExtensionResults: {},
    response: {
      authenticatorData: authenticatorData.toString("base64url"),
      clientDataJSON: clientDataJSON.toString("base64url"),
      signature: signature.toString("base64url"),
    },
  };
  // The signature itself is valid: only the server-side passkeyCanSign check refuses it.
  const plain = await verifyAuthenticationResponse({
    response,
    expectedChallenge: link.challenge,
    expectedOrigin: rp.origin,
    expectedRPID: rp.rpId,
    requireUserVerification: true,
    credential: { id, publicKey: new Uint8Array(cose), counter: 0 },
  });
  assert.ok(plain.verified);
  let counterWrites = 0;
  const db = {
    passkeyCredential: {
      findFirst: async () => ({
        id: "row",
        credentialId: id,
        publicKey: cose,
        counter: 0,
        transports: [],
      }),
      updateMany: async () => {
        counterWrites++;
        return { count: 1 };
      },
    },
  };
  const approved = await verifyLinkAssertion(
    db as never,
    { kind: "offer", link, rp, credentials: [], fingerprint: "" },
    userId,
    JSON.stringify(response),
  );
  assert.equal(approved, null);
  assert.equal(counterWrites, 0);
});

test("device link: a CLI-built link 1 is not offered while a chain is known", async () => {
  const userId = "11111111-1111-4111-8111-111111111111";
  const payload = chainStartPayload(userId, parseConnectKey(connectKeyParam())!);
  const cose = Buffer.from(`a5010203262001215820${"11".repeat(32)}225820${"11".repeat(32)}`, "hex");
  const fake = (connectChainCreatedAt: Date | null) => ({
    user: { findUnique: async () => ({ connectChainCreatedAt }) },
    passkeyCredential: {
      findMany: async () => [{ credentialId: "a2V5", transports: [], publicKey: cose }],
    },
  });
  const origin = "http://localhost:5173";
  const known = await deviceLinkOffer(
    fake(new Date()) as never,
    { connect_link: payload },
    userId,
    origin,
    origin,
  );
  assert.deepEqual(known, { kind: "unavailable", reason: "chain_exists" });
  const empty = await deviceLinkOffer(
    fake(null) as never,
    { connect_link: payload },
    userId,
    origin,
    origin,
  );
  assert.equal(empty?.kind, "offer");
});

test("machine events: a service set waits for the batch before it, in order", async () => {
  const order: string[] = [];
  const changes = machineRouteChanges(
    {
      async applyMachineEvents(_machineId, events) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push(`events:${events.map((event) => event.type).join(",")}`);
        return { routes: 1, configVersion: null, generation: 0 };
      },
      async applyMachineServices(_machineId, version, _services, owner) {
        order.push(`services:${version}:${owner}`);
        return { routes: 0, configVersion: null, generation: 0 };
      },
    },
    10_000,
  );
  const machineId = "22222222-2222-4222-8222-222222222222";
  const removal = changes.apply({ type: "machine.removed", machineId });
  const set = changes.apply({
    type: "machine.services_changed",
    machineId,
    policyVersion: 3,
    ownerUserId: "33333333-3333-4333-8333-333333333333",
    services: [],
  });
  assert.deepEqual(await Promise.all([removal, set]), [{ routes: 1 }, { routes: 0 }]);
  assert.deepEqual(order, [
    "events:machine_removed",
    "services:3:33333333-3333-4333-8333-333333333333",
  ]);
});

/** A `connect_key` parameter for a random key. */
function connectKeyParam(): string {
  const key = (fill: number) => Buffer.alloc(32, fill).toString("base64url");
  return Buffer.from(
    JSON.stringify({ label: "Test", noiseKey: key(2), publicKey: key(1) }),
  ).toString("base64url");
}
