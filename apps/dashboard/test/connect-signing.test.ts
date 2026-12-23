import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fromBase64Url, keyIdOf } from "../src/features/connect/signing/bytes";
import type { DeviceKey } from "../src/features/connect/api/types";
import { ownerChainProof } from "../src/features/connect/signing/ceremony";
import {
  accountRemovalDocument,
  applyChange,
  approvalBundle,
  chainHead,
  chainRootDocument,
  genesisHeadHash,
  openApprovalDraft,
  openDeviceLinkDraft,
  ownerChain,
  challengeOf,
  machineLinkDocument,
  openPolicyDraft,
  openSignable,
  signingInput,
} from "../src/features/connect/signing/document";
import { describeChange } from "../src/features/connect/signing/describe";
import { isHighRisk } from "../src/features/connect/signing/high-risk";
import {
  fingerprintIndexes,
  fingerprintWords,
  headHashWords,
  payloadWords,
  signerChainWords,
} from "../src/features/connect/signing/fingerprint";
import { WORDS } from "../src/features/connect/signing/wordlist";
import {
  boundDeviceKey,
  checkRequesterDevice,
  deviceMismatchMessage,
} from "../src/features/connect/signing/requester-device";
import { canonicalize, parseStrict, type Json, type JsonObject } from "@/lib/connect-jcs";

/*
 * The dashboard must produce exactly the bytes and challenges hsulab-connect's Go verifier
 * expects. The vectors live in the public hsulab-connect-protocol repo (testdata/vectors), checked
 * out as a sibling; set HSULAB_CONNECT_VECTORS to point elsewhere. Only structure that both formats share is assumed, so the signer-format
 * change (chain pins) keeps these checks meaningful.
 */
const candidates = [
  process.env.HSULAB_CONNECT_VECTORS,
  resolve(import.meta.dir, "../../../../hsulab-connect-protocol/testdata/vectors"),
  resolve(import.meta.dir, "../../../../../hsulab-connect-protocol/testdata/vectors"),
].filter((path): path is string => Boolean(path));
const vectors = candidates.find((path) => existsSync(join(path, "jcs.json")));
const load = (name: string): JsonObject =>
  JSON.parse(readFileSync(join(vectors!, name), "utf8")) as JsonObject;

type Envelope = { payload: string; signatures: JsonObject[] };
type Step = { name: string; envelope: Envelope; expect: JsonObject; signer?: JsonObject };

function steps(file: string): Step[] {
  const suite = load(file);
  const cases = (suite.cases as JsonObject[]) ?? [];
  return cases.flatMap((entry) =>
    Array.isArray(entry.steps)
      ? (entry.steps as unknown as Step[]).map((step) => ({
          ...step,
          name: `${String(entry.name)} › ${step.name}`,
        }))
      : [
          {
            name: String(entry.name),
            envelope: entry.envelope as unknown as Envelope,
            expect: entry.expect as JsonObject,
            signer: entry.signer as JsonObject,
          },
        ],
  );
}

const decode = (payload: string) => new TextDecoder().decode(fromBase64Url(payload));

/** Every envelope anywhere in a vector file, including device links carried in `chains`. */
function envelopes(value: Json, out: Envelope[] = []): Envelope[] {
  if (Array.isArray(value)) value.forEach((item) => envelopes(item, out));
  else if (value && typeof value === "object") {
    if (typeof value.payload === "string" && Array.isArray(value.signatures))
      out.push(value as unknown as Envelope);
    Object.values(value).forEach((item) => envelopes(item, out));
  }
  return out;
}

/** Every `{keyId, publicKey}` pair in a vector file or inside its signed payloads. */
function keyPairs(value: Json, out: { keyId: string; publicKey: string }[] = []) {
  if (Array.isArray(value)) value.forEach((item) => keyPairs(item, out));
  else if (value && typeof value === "object") {
    if (typeof value.keyId === "string" && typeof value.publicKey === "string")
      out.push({ keyId: value.keyId, publicKey: value.publicKey });
    if (typeof value.payload === "string" && Array.isArray(value.signatures)) {
      const inner = parseStrict(decode(value.payload));
      keyPairs(inner, out);
    }
    Object.values(value).forEach((item) => keyPairs(item, out));
  }
  return out;
}

describe.skipIf(!vectors)("Connect signing vectors", () => {
  test("JCS: canonical outputs", () => {
    const suite = load("jcs.json");
    for (const entry of suite.cases as JsonObject[])
      expect(canonicalize(parseStrict(String(entry.input)))).toBe(String(entry.canonical));
  });

  test("JCS: rejected inputs", () => {
    const suite = load("jcs.json");
    for (const entry of suite.rejects as JsonObject[])
      expect(() => canonicalize(parseStrict(String(entry.input)))).toThrow();
  });

  const files = [
    "policy-chain.json",
    "device-chain.json",
    "single-signer.json",
    "account-removal.json",
  ];

  test("fingerprint words: the full-digest base-1296 encoding of pkg/wordlist", async () => {
    const suite = load("wordlist.json");
    expect(WORDS).toHaveLength(1296);
    for (const entry of suite.cases as JsonObject[]) {
      const input = fromBase64Url(String(entry.input));
      expect(await fingerprintIndexes(input), String(entry.name)).toEqual(
        entry.indexes as number[],
      );
      expect(await fingerprintWords(input), String(entry.name)).toEqual(entry.words as string[]);
    }
  });

  test("words beyond index 1023 are reachable (the old 10-bit rule never chose them)", async () => {
    const seen = new Set<number>();
    for (let index = 0; index < 400; index++)
      for (const digit of await fingerprintIndexes(new TextEncoder().encode(`probe ${index}`)))
        seen.add(digit);
    expect([...seen].some((digit) => digit >= 1024)).toBe(true);
  });

  test("account removal: the dashboard writes the same canonical bytes", async () => {
    for (const step of steps("account-removal.json")) {
      if (step.expect.accept !== true) continue;
      const signed = parseStrict(decode(step.envelope.payload)) as JsonObject;
      const accounts = (signed.accounts as JsonObject[]).map((account) => ({
        username: String(account.username),
        removeHome: account.removeHome === true,
      }));
      const document = accountRemovalDocument(String(signed.machineId), accounts, {
        removalId: String(signed.removalId),
        now: new Date(String(signed.issuedAt)),
      });
      expect((await signingInput(document)).payload, step.name).toBe(step.envelope.payload);
    }
  });

  test("a MACHINE link built from the chain head matches the vector's link", async () => {
    // Accepted links by position, replayed from the root (the vector cases continue one chain).
    const accepted = new Map<number, Envelope>();
    const userId = String(
      ((load("device-chain.json").cases as JsonObject[])[0]!.initial as JsonObject).userId,
    );
    let checked = 0;
    for (const entry of load("device-chain.json").cases as JsonObject[]) {
      const length = Number((entry.initial as JsonObject).length);
      for (const [index, step] of (entry.steps as unknown as Step[]).entries()) {
        if (step.expect.accept !== true) break;
        const link = parseStrict(decode(step.envelope.payload)) as JsonObject;
        if (link.kind === "MACHINE") {
          const before = Array.from({ length }, (_, seq) => accepted.get(seq)!);
          const head = await chainHead(userId, before);
          const newKey = link.newKey as JsonObject;
          const built = await machineLinkDocument(head, {
            name: String(link.label),
            publicKey: String(newKey.publicKey),
            noiseKey: String(link.noiseKey),
          });
          expect((await signingInput(built)).payload, step.name).toBe(step.envelope.payload);
          checked++;
        } else if (!accepted.has(length + index)) accepted.set(length + index, step.envelope);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  test("signer-chain words follow the sorted `userId root` lines", async () => {
    const a = { userId: "b", chainRootKeyId: "sha256:2" };
    const b = { userId: "a", chainRootKeyId: "sha256:1" };
    expect(await signerChainWords([a, b])).toEqual(await signerChainWords([b, a]));
    expect(await signerChainWords([b, a])).toEqual(
      await fingerprintWords(new TextEncoder().encode("a sha256:1\nb sha256:2")),
    );
  });

  test("payloads are canonical, except the vector that says otherwise", () => {
    for (const file of files)
      for (const step of steps(file)) {
        const bytes = fromBase64Url(step.envelope.payload);
        const text = new TextDecoder().decode(bytes);
        const recanonical = canonicalize(parseStrict(text));
        if (step.expect.reject === "payload_not_canonical") expect(recanonical).not.toBe(text);
        else expect(recanonical, step.name).toBe(text);
      }
  });

  test("head hashes are base64url(SHA-256(payload))", async () => {
    for (const file of ["policy-chain.json", "device-chain.json"])
      for (const step of steps(file))
        if (step.expect.accept === true && typeof step.expect.headHash === "string")
          expect(await challengeOf(fromBase64Url(step.envelope.payload)), step.name).toBe(
            step.expect.headHash,
          );
  });

  test("WebAuthn challenges match the payload", async () => {
    for (const file of files)
      for (const step of steps(file)) {
        if (step.expect.reject === "payload_not_canonical") continue;
        const challenge = await challengeOf(fromBase64Url(step.envelope.payload));
        for (const signature of step.envelope.signatures) {
          if (signature.type !== "webauthn") continue;
          const client = JSON.parse(
            new TextDecoder().decode(fromBase64Url(String(signature.clientDataJSON))),
          ) as { challenge: string };
          expect(client.challenge, step.name).toBe(challenge);
        }
      }
  });

  test("the client recomputes the same payload and challenge from the document", async () => {
    for (const step of steps("policy-chain.json")) {
      if (step.expect.accept !== true) continue;
      const bytes = fromBase64Url(step.envelope.payload);
      const document = parseStrict(new TextDecoder().decode(bytes)) as JsonObject;
      const draft = {
        machineId: String(document.machineId),
        version: Number(document.version),
        prevHash: String(document.prevHash),
        payload: step.envelope.payload,
        challenge: await challengeOf(bytes),
      };
      const opened = await openPolicyDraft(draft);
      const input = await signingInput(opened);
      expect(input.payload, step.name).toBe(step.envelope.payload);
      expect(input.challenge, step.name).toBe(draft.challenge);
      // The review's words and 簽署紀錄's words (from the head hash) are the same six.
      expect(headHashWords(input.challenge)).toEqual(await payloadWords(input.payload));
    }
  });

  test("key IDs are sha256 of the public key bytes", async () => {
    let checked = 0;
    for (const file of files)
      for (const pair of keyPairs(load(file))) {
        expect(await keyIdOf(pair.publicKey)).toBe(pair.keyId);
        checked++;
      }
    expect(checked).toBeGreaterThan(0);
  });

  test("device links carried with a policy (chain pinning) are canonical too", () => {
    for (const file of files)
      for (const envelope of envelopes(load(file))) {
        const text = decode(envelope.payload);
        const document = parseStrict(text) as JsonObject;
        if (document.type === "hsulab.device-link/1") expect(canonicalize(document)).toBe(text);
      }
  });

  test("Ed25519 signatures verify over the payload bytes (tampered ones do not)", async () => {
    for (const file of files) {
      const keys = new Map(keyPairs(load(file)).map((pair) => [pair.keyId, pair.publicKey]));
      for (const step of steps(file))
        for (const signature of step.envelope.signatures) {
          if (signature.type !== "ed25519") continue;
          const publicKey = keys.get(String(signature.keyId));
          if (!publicKey) continue;
          const key = await crypto.subtle.importKey(
            "raw",
            fromBase64Url(publicKey) as BufferSource,
            { name: "Ed25519" },
            false,
            ["verify"],
          );
          const valid = await crypto.subtle.verify(
            { name: "Ed25519" },
            key,
            fromBase64Url(String(signature.signature)) as BufferSource,
            fromBase64Url(step.envelope.payload) as BufferSource,
          );
          if (step.expect.accept === true) expect(valid, step.name).toBe(true);
          if (step.expect.reject === "signature_invalid") expect(valid, step.name).toBe(false);
        }
    }
  });
});

describe("Connect drafts", () => {
  const base: JsonObject = {
    type: "hsulab.machine-policy/1",
    machineId: "7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10",
    version: 14,
    prevHash: "jeHydBw9plwLTacGuDgYlgSrAyxEkLJg0rTLwyVIjtA",
    kind: "LAB",
    signers: [{ userId: "5a9e2b41-0c7d-4f3e-8b65-1d2c3e4f5a60", chainRootKeyId: "sha256:00" }],
    adminsAllowed: { tunnel: false, sshAccounts: [] },
    ssh: {
      enabled: true,
      portalCert: false,
      accountMap: [],
      sharedServer: { enabled: false, groups: [] },
    },
    services: [{ name: "jupyter", protocol: "HTTP", port: 8888, publicRoute: false }],
    ownerAnyPort: true,
    grants: [],
    issuedAt: "2026-12-01T10:00:00Z",
  };
  const names = {
    machine: "gpu1",
    person: (grantee: { id: string }) => (grantee.id === "u1" ? "王小明" : grantee.id),
  };

  async function draftOf(document: JsonObject) {
    const input = await signingInput(document);
    return {
      machineId: String(document.machineId),
      version: Number(document.version),
      prevHash: String(document.prevHash),
      payload: input.payload,
      challenge: input.challenge,
    };
  }

  test("a tampered challenge or payload is refused", async () => {
    const draft = await draftOf(base);
    await expect(openPolicyDraft({ ...draft, challenge: "A".repeat(43) })).rejects.toThrow(
      "挑戰值不符",
    );
    await expect(openPolicyDraft({ ...draft, version: 15 })).rejects.toThrow("版本不符");
    const spaced = btoa(JSON.stringify(base, null, 1)).replace(/=+$/, "");
    await expect(
      openSignable({ payload: spaced, challenge: draft.challenge }, "x"),
    ).rejects.toThrow();
  });

  test("unknown fields pass through and are named in the review", async () => {
    const opened = await openPolicyDraft(await draftOf({ ...base, futureField: [1] }));
    const next = applyChange(opened, { kind: "set-ssh", enabled: false });
    expect(next.futureField).toEqual([1]);
    const review = describeChange(opened, { ...next, futureField: [2] }, names);
    expect(review.sentence.map((phrase) => phrase.text).join("")).toBe("關閉 gpu1 的 SSH 服務。");
    expect(review.also).toContain("其他變更：futureField");
  });

  // PROTOCOL.md 12.28: each administrator control changes its own field, and the review names who, which
  // accounts, root and that it has no expiry.
  test("administrator controls change one field each and read without expiry", () => {
    const ssh = applyChange(base, { kind: "set-admin-ssh", accounts: ["alice", "root"] });
    expect(ssh.adminsAllowed).toEqual({ tunnel: false, sshAccounts: ["alice"] });
    expect((ssh.ssh as JsonObject).portalCert).toBe(true);
    const root = applyChange(ssh, { kind: "set-admin-root", on: true });
    expect(root.adminsAllowed).toEqual({ tunnel: false, sshAccounts: ["alice", "root"] });
    const review = describeChange(ssh, root, names);
    expect(review.sentence.map((phrase) => phrase.text).join("")).toContain(
      "所有現任 Portal 管理員可用 root 操作整台設備",
    );
    expect(review.rows).toContainEqual({ label: "對象", value: "所有現任 Portal 管理員" });
    expect(review.rows).toContainEqual({ label: "root", value: "是", tone: "warn" });
    expect(review.rows).toContainEqual({
      label: "有效期限",
      value: "不限期，直到關閉",
      tone: "warn",
    });
    const forward = applyChange(root, { kind: "set-admin-forward", on: true });
    expect(forward.adminsAllowed).toEqual({ tunnel: true, sshAccounts: ["alice", "root"] });
    // Root off keeps alice and the services; the accounts kept when only alice changes.
    const rootOff = applyChange(forward, { kind: "set-admin-root", on: false });
    expect(rootOff.adminsAllowed).toEqual({ tunnel: true, sshAccounts: ["alice"] });
    expect(describeChange(forward, rootOff, names).sentence[0]!.text).toBe(
      "gpu1：Portal 管理員不能再以 root 登入。",
    );
    const bob = applyChange(forward, { kind: "set-admin-ssh", accounts: ["bob"] });
    expect(bob.adminsAllowed).toEqual({ tunnel: true, sshAccounts: ["bob", "root"] });
    // 關閉管理員 SSH takes root too and leaves the services.
    const off = applyChange(forward, { kind: "set-admin-ssh", accounts: [], off: true });
    expect(off.adminsAllowed).toEqual({ tunnel: true, sshAccounts: [] });
    expect(isHighRisk(forward, off)).toBe(false);
    expect(isHighRisk(ssh, root)).toBe(true);
    expect(isHighRisk(root, forward)).toBe(true);
  });

  test("a temporary SSH grant reads as one sentence with its end time", () => {
    const next = applyChange(base, {
      kind: "add-grant",
      grant: {
        id: "11111111-2222-4333-8444-555555555501",
        grantee: { type: "user", id: "u1", chainRootKeyId: `sha256:${"0".repeat(64)}` },
        permissions: ["VIEW", "SSH"],
        sshAccounts: ["xiaoming"],
        deviceKey: `sha256:${"ab".repeat(32)}`,
        expiresAt: "2026-12-01T14:00:00Z",
      },
    });
    const review = describeChange(base, next, names);
    const sentence = review.sentence.map((phrase) => phrase.text).join("");
    expect(sentence).toStartWith("讓 王小明 在 gpu1 上用 SSH 登入 xiaoming 帳號，到 12 月 1 日");
    expect(review.risks).toEqual([]);
    expect(review.rows.find((row) => row.label === "有效期間")?.value).toStartWith("4 小時");
    expect(review.to).toBe(14);
    expect(review.from).toBe(13);
  });

  test("service sharing describes the machine's configured services, not a Gateway route", () => {
    const next = applyChange(base, {
      kind: "add-grant",
      grant: {
        id: "g-service",
        grantee: { type: "user", id: "u1", chainRootKeyId: `sha256:${"0".repeat(64)}` },
        permissions: ["VIEW", "FORWARD"],
        sshAccounts: [],
      },
    });
    const review = describeChange(base, next, names);
    expect(review.sentence[0]?.text).toContain("使用 Connect 已設定的所有服務");
    expect(review.risks.join("")).toContain("停止分享");
  });

  test("permanent root grants carry both warnings and bold words", () => {
    const next = applyChange(base, {
      kind: "add-grant",
      grant: {
        id: "g2",
        grantee: { type: "user", id: "u1", chainRootKeyId: `sha256:${"0".repeat(64)}` },
        permissions: ["SSH"],
        sshAccounts: ["root"],
      },
    });
    const review = describeChange(base, next, names);
    expect(review.risks).toHaveLength(2);
    expect(review.sentence.filter((phrase) => phrase.strong).map((phrase) => phrase.text)).toEqual([
      "root",
      "不限期",
    ]);
  });

  test("a new SSH grant also maps its accounts, so the certificate login works", () => {
    const root = `sha256:${"0".repeat(64)}`;
    const next = applyChange(base, {
      kind: "add-grant",
      grant: {
        id: "g3",
        grantee: { type: "user", id: "u1", chainRootKeyId: root },
        permissions: ["VIEW", "SSH"],
        sshAccounts: ["xiaoming"],
      },
    });
    expect((next.ssh as JsonObject).accountMap).toEqual([
      { grantee: { type: "user", id: "u1", chainRootKeyId: root }, accounts: ["xiaoming"] },
    ]);
    // The grant's own accounts are said once, in the grant's sentence.
    const review = describeChange(base, next, names);
    expect(review.also.join("")).not.toContain("本機帳號");
  });

  test("set-ssh-account maps the owner by their signer chain and is described per person", () => {
    const owner = "5a9e2b41-0c7d-4f3e-8b65-1d2c3e4f5a60";
    const ownerNames = {
      ...names,
      person: (grantee: { id: string }) => (grantee.id === owner ? "許老師" : grantee.id),
    };
    const next = applyChange(base, { kind: "set-ssh-account", userId: owner, accounts: ["hsu"] });
    expect((next.ssh as JsonObject).accountMap).toEqual([
      { grantee: { type: "user", id: owner, chainRootKeyId: "sha256:00" }, accounts: ["hsu"] },
    ]);
    const review = describeChange(base, next, ownerNames);
    expect(review.sentence.map((phrase) => phrase.text).join("")).toContain("本機帳號");
    expect(review.rows.find((row) => row.label === "許老師")?.value).toBe("hsu");
    expect(review.risks).toEqual([]);

    const rooted = applyChange(next, {
      kind: "set-ssh-account",
      userId: owner,
      accounts: ["root"],
    });
    expect((rooted.ssh as JsonObject).accountMap as JsonObject[]).toHaveLength(1);
    expect(describeChange(next, rooted, ownerNames).risks.join("")).toContain("root");

    const cleared = applyChange(next, { kind: "set-ssh-account", userId: owner, accounts: [] });
    expect((cleared.ssh as JsonObject).accountMap).toEqual([]);
  });

  test("set-ssh-account narrows a grantee's grant with the map, and refuses a stranger", () => {
    const root = `sha256:${"1".repeat(64)}`;
    const shared = applyChange(base, {
      kind: "add-grant",
      grant: {
        id: "g4",
        grantee: { type: "user", id: "u1", chainRootKeyId: root },
        permissions: ["SSH"],
        sshAccounts: ["xiaoming"],
      },
    });
    const next = applyChange(shared, { kind: "set-ssh-account", userId: "u1", accounts: ["lab"] });
    expect((next.grants as JsonObject[])[0]!.sshAccounts).toEqual(["lab"]);
    expect((next.ssh as JsonObject).accountMap).toEqual([
      { grantee: { type: "user", id: "u1", chainRootKeyId: root }, accounts: ["lab"] },
    ]);
    const review = describeChange(shared, next, names);
    expect(review.sentence.map((phrase) => phrase.text).join("")).not.toContain("變更");
    expect(() =>
      applyChange(base, { kind: "set-ssh-account", userId: "nobody", accounts: ["x"] }),
    ).toThrow("沒有 SSH 權限");
  });

  test("publicRoute is a signed flag per service (D12)", () => {
    const next = applyChange(base, { kind: "set-public-route", name: "jupyter", value: true });
    expect((next.services as JsonObject[])[0]!.publicRoute).toBe(true);
    expect(describeChange(base, next, names).sentence[0]!.text).toBe(
      "允許 gpu1 的 jupyter 服務使用對外網址。",
    );
  });
});

/*
 * T-B5 / PK-1: the documents the dashboard signs once. The dashboard does not verify signatures
 * (Connect and the daemon do); it checks every rule a draft can break before the person signs,
 * and it rebuilds the exact bytes and chain proofs the Go verifier accepts.
 */
describe.skipIf(!vectors)("one-signature documents (vectors)", () => {
  const MACHINE_ID = "7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10";
  type ApprovalCase = {
    name: string;
    pins: { userId: string; chainRootKeyId: string }[];
    envelope: Envelope & { chains: { links: Envelope[] }[] };
    expect: JsonObject;
  };
  const approvals = () =>
    (load("enrollment-approval.json").cases as unknown as ApprovalCase[]) ?? [];
  // Rules a draft can break without any signature; the others are the verifier's alone.
  const draftRejects = [
    "genesis is not version 1",
    "noiseKeyId is another machine's",
    "genesis owner is another user",
    "genesis signers differ from the pinned set",
    "MACHINE link chainSeq is not the chain length",
    "MACHINE link prevHash is not the chain head",
    "embedded link is not a MACHINE link",
    "machine key is already in the chain",
    "payload is not canonical JCS",
  ];

  async function open(entry: ApprovalCase) {
    const userId = entry.pins[0]!.userId;
    const chain = await ownerChain(userId, entry.envelope.chains[0]!.links);
    const draft = {
      payload: entry.envelope.payload,
      challenge: await challengeOf(fromBase64Url(entry.envelope.payload)),
    };
    return openApprovalDraft(draft, {
      machineId: MACHINE_ID,
      ownerId: userId,
      kind: "PERSONAL",
      signers: entry.pins,
      chain,
    });
  }

  test("enrollment approval: accepted bundles open, rebuild byte for byte, head = genesis hash", async () => {
    let accepted = 0;
    for (const entry of approvals()) {
      if (entry.expect.accept !== true) continue;
      const opened = await open(entry);
      const rebuilt = await signingInput(approvalBundle(opened.genesis, opened.machineLink));
      expect(rebuilt.payload, entry.name).toBe(entry.envelope.payload);
      expect(await genesisHeadHash(opened.genesis), entry.name).toBe(String(entry.expect.headHash));
      expect(entry.envelope.signatures, entry.name).toHaveLength(1);
      accepted++;
    }
    expect(accepted).toBeGreaterThanOrEqual(2);
  });

  test("enrollment approval: drafts that break a document rule are refused before signing", async () => {
    let refused = 0;
    for (const entry of approvals()) {
      if (!draftRejects.some((fragment) => entry.name.includes(fragment))) continue;
      await expect(open(entry), entry.name).rejects.toThrow();
      refused++;
    }
    expect(refused).toBe(draftRejects.length);
  });

  test("enrollment approval: `chains` is the whole owner chain sorted by chainSeq (T-B6)", async () => {
    for (const entry of approvals().filter((item) => item.expect.accept === true)) {
      const links = entry.envelope.chains[0]!.links;
      // Connect returns the chain once; the replay orders it, so any order works.
      const keys = links.map((_, index) => ({
        kind: "PASSKEY",
        revokedAt: null,
        proofLength: index + 1,
      })) as unknown as DeviceKey[];
      const chain = { userId: entry.pins[0]!.userId, links: [...links].reverse(), keys };
      expect(await ownerChainProof(chain, { whole: true }), entry.name).toEqual(
        entry.envelope.chains,
      );
      // Any other document carries the prefix that proves the active Passkeys (Connect 12.27).
      const prefix = (await ownerChainProof({ ...chain, keys: keys.slice(0, 1) })) as {
        links: unknown[];
      }[];
      expect(prefix[0]!.links, entry.name).toEqual(entry.envelope.chains[0]!.links.slice(0, 1));
    }
  });

  type RootCase = {
    name: string;
    userId: string;
    links: Envelope[];
    expect: { accept?: boolean; reject?: string; length?: number; headHash?: string };
  };
  const roots = () => load("passkey-root.json").cases as unknown as RootCase[];

  test("passkey roots: the chain head after an implicit or a signed root", async () => {
    let checked = 0;
    for (const entry of roots()) {
      if (entry.expect.accept !== true) continue;
      const { head } = await ownerChain(entry.userId, entry.links);
      expect(head.chainSeq, entry.name).toBe(entry.expect.length!);
      expect(head.prevHash, entry.name).toBe(entry.expect.headHash!);
      checked++;
    }
    expect(checked).toBe(3);
  });

  test("passkey roots: a broken position is refused (prevHash after an implicit root)", async () => {
    for (const entry of roots().filter(
      (item) =>
        item.expect.reject === "device_prev_hash_mismatch" ||
        item.name.includes("unsigned implicit root that carries issuedAt"),
    ))
      await expect(ownerChain(entry.userId, entry.links), entry.name).rejects.toThrow();
  });

  test("chain root: the dashboard writes the same canonical hsulab.chain-root/1", async () => {
    const entry = roots().find((item) => item.name.includes("signed passkey root document alone"))!;
    const signed = parseStrict(decode(entry.links[0]!.payload)) as JsonObject;
    const document = chainRootDocument(
      String(signed.userId),
      { credentialId: String(signed.credentialId), publicKey: String(signed.publicKey) },
      new Date(String(signed.issuedAt)),
    );
    expect((await signingInput(document)).payload).toBe(entry.links[0]!.payload);
  });

  test("pending device link: link 1 after an implicit root opens only for an empty chain", async () => {
    const entry = roots().find((item) => item.name.startsWith("accepted: implicit passkey root"))!;
    const link = entry.links[1]!;
    const document = parseStrict(decode(link.payload)) as JsonObject;
    const publicKey = String((document.newKey as JsonObject).publicKey);
    const draft = {
      payload: link.payload,
      challenge: await challengeOf(fromBase64Url(link.payload)),
      chainSeq: 1,
      prevHash: "",
      userId: entry.userId,
      emptyChain: true,
    };
    expect(
      (await openDeviceLinkDraft(draft, { userId: entry.userId, publicKey, head: null })).chainSeq,
    ).toBe(1);
    // Another key than the one compared, another person, or a chain that exists: refused.
    const other = String(
      ((parseStrict(decode(entry.links[0]!.payload)) as JsonObject).publicKey as string) ?? "",
    );
    await expect(
      openDeviceLinkDraft(draft, { userId: entry.userId, publicKey: other, head: null }),
    ).rejects.toThrow();
    await expect(
      openDeviceLinkDraft(draft, { userId: MACHINE_ID, publicKey, head: null }),
    ).rejects.toThrow();
    await expect(
      openDeviceLinkDraft(draft, {
        userId: entry.userId,
        publicKey,
        head: { userId: entry.userId, chainSeq: 1, prevHash: "" },
      }),
    ).rejects.toThrow();
  });
});

describe("requester device (BE-1)", () => {
  // The 32 zero bytes of the wordlist vector ("all zero bytes"), read as an Ed25519 key; words
  // from hsulab-connect pkg/wordlist, key ID = sha256 of the same bytes (policy.KeyIDFor).
  const device = {
    keyId: "sha256:66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925",
    publicKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    words: "gut jolt salsa tiara uncle rice",
    label: "ThinkPad X1",
  };

  test("key ID and words are recomputed from the public key", async () => {
    expect(await checkRequesterDevice(device)).toEqual({
      ok: true,
      keyId: device.keyId,
      words: device.words.split(" "),
    });
    expect(await boundDeviceKey(device)).toBe(device.keyId);
  });

  test("server words or key ID that do not match the key are refused before signing", async () => {
    const wrongWords = { ...device, words: "acid acorn acre acts afar affix" };
    const wrongId = { ...device, keyId: `sha256:${"ab".repeat(32)}` };
    expect(await checkRequesterDevice(wrongWords)).toEqual({ ok: false, reason: "mismatch" });
    expect(await checkRequesterDevice(wrongId)).toEqual({ ok: false, reason: "mismatch" });
    await expect(boundDeviceKey(wrongWords)).rejects.toThrow(deviceMismatchMessage);
  });

  test("a key that is not 32 raw bytes is refused", async () => {
    expect(await checkRequesterDevice({ ...device, publicKey: "AAAA" })).toEqual({
      ok: false,
      reason: "key",
    });
    expect(await checkRequesterDevice({ ...device, publicKey: "not base64!" })).toEqual({
      ok: false,
      reason: "key",
    });
  });
});
