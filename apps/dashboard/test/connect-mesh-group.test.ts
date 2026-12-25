import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import * as portal from "../src/api/client";
import type { Passkey } from "../src/api/contract";
import * as api from "../src/features/connect/api/client";
import * as ceremony from "../src/features/connect/signing/ceremony";
import { prepareMeshGroup, signMeshGroup } from "../src/features/connect/signing/mesh-group";
import { signingInput, CHAIN_ROOT_TYPE } from "../src/features/connect/signing/document";
import { keyIdOf, toBase64Url } from "../src/features/connect/signing/bytes";

const groupId = crypto.randomUUID();
const name = "實驗室 GPU";
const [a, b, c] = Array.from({ length: 3 }, () => crypto.randomUUID()).sort();
const draft = { groupId, name, version: 1, members: [c, a, b] };
const hash = (s: string) => createHash("sha256").update(s).digest("base64url");
const leaf = (id: string, salt: string) =>
  hash(JSON.stringify({ machineId: id, salt, type: "hsulab.mesh-group-member/1" }));
const pair = (left: string, right: string) =>
  hash(JSON.stringify({ left, right, type: "hsulab.mesh-group-node/1" }));

async function fixture() {
  const userId = crypto.randomUUID(),
    publicKey = "YWJj",
    keyId = await keyIdOf(publicKey);
  const { payload } = await signingInput({ type: CHAIN_ROOT_TYPE, userId, publicKey });
  const links = [{ payload, signatures: [] }];
  const chain = {
    userId,
    chainRootKeyId: keyId,
    links,
    sessionKeys: [],
    retiredKeyIds: [],
    keys: [
      {
        id: crypto.randomUUID(),
        kind: "PASSKEY" as const,
        label: "Passkey",
        chainSeq: 0,
        publicKey,
        signedById: null,
        revokedAt: null,
        createdAt: new Date().toISOString(),
        credentialId: "YWJj",
        proofLength: 1,
      },
    ],
  };
  spyOn(portal, "getPasskeys").mockResolvedValue([{ credentialId: "YWJj" }] as Passkey[]);
  const load = spyOn(api, "getDeviceChain").mockResolvedValue(chain);
  const signature = {
    type: "webauthn" as const,
    keyId,
    authenticatorData: "data",
    clientDataJSON: "client",
    signature: "signed",
  };
  const sign = spyOn(ceremony, "requestSignature").mockResolvedValue(signature);
  return { chain, load, sign, signature };
}

afterEach(() => mock.restore());

test("one Passkey confirms the canonical commitment, with a sorted odd tree and no private fields in its payload", async () => {
  const { chain, sign, signature } = await fixture();
  const ready = await prepareMeshGroup(draft);
  expect(sign).not.toHaveBeenCalled();
  const result = signMeshGroup(draft, ready);
  expect(sign).toHaveBeenCalledTimes(1);
  const { group, salts, envelope } = await result;
  expect(group).toEqual({ ...draft, type: "hsulab.machine-group/1", signers: [signature.keyId] });
  expect(envelope.chains).toEqual([{ links: chain.links }]);
  expect(envelope.signatures).toEqual([signature]);
  const all = [salts.name, ...Object.values(salts.members)];
  expect(new Set(all).size).toBe(4);
  for (const s of all) expect(Buffer.from(s, "base64url").length).toBe(32);
  const [x, y, z] = [a, b, c].map((id) => leaf(id, salts.members[id]));
  const membersRoot = pair(pair(x, y), z);
  const nameHash = hash(
    JSON.stringify({ name, salt: salts.name, type: "hsulab.mesh-group-name/1" }),
  );
  const bytes = JSON.stringify({
    groupId,
    membersRoot,
    nameHash,
    type: "hsulab.mesh-group-commitment/1",
    version: 1,
  });
  expect(envelope.payload).toBe(Buffer.from(bytes).toString("base64url"));
  expect(ready.headHash).toBe(hash(bytes));
  expect(toBase64Url(sign.mock.calls[0][0])).toBe(ready.headHash);
  const next = { ...draft, version: 2, prevHash: ready.headHash, members: [] };
  const newer = await signMeshGroup(next, await prepareMeshGroup(next));
  expect(newer.salts.name).not.toBe(salts.name);
  const updated = JSON.parse(Buffer.from(newer.envelope.payload, "base64url").toString());
  expect(updated.prevHash).toBe(ready.headHash);
  expect(updated.membersRoot).toBe(hash('{"type":"hsulab.mesh-group-empty/1"}'));
});

test("changed, malformed or cancelled groups never produce a submission", async () => {
  const { load, chain, signature, sign } = await fixture();
  for (const change of [
    { version: 2 },
    { prevHash: hash("fork") },
    { version: 2, prevHash: "bad" },
    { members: [a, a] },
    { members: ["bad"] },
    { name: " " },
  ]) {
    await expect(prepareMeshGroup({ ...draft, ...change })).rejects.toThrow();
  }
  expect(load).not.toHaveBeenCalled();
  const ready = await prepareMeshGroup(draft);
  await expect(signMeshGroup({ ...draft, members: [a] }, ready)).rejects.toThrow();
  expect(sign).not.toHaveBeenCalled();
  const op = new AbortController();
  sign.mockImplementationOnce(async () => {
    op.abort();
    return signature;
  });
  await expect(signMeshGroup(draft, ready, op.signal)).rejects.toThrow();
  load.mockResolvedValueOnce({ ...chain, retiredKeyIds: [signature.keyId] });
  await expect(prepareMeshGroup(draft)).rejects.toThrow();
});
