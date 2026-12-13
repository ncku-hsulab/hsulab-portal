import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import test from "node:test";
import { canonicalBytes, type Json } from "../../../packages/connect-jcs.ts";
import {
  CONNECT_RP_ID,
  CONNECT_RP_ORIGIN,
  DEVICE_LINK_TYPE,
  deviceLinkChallenge,
  passkeyKeyId,
} from "../src/features/connect-bridge/device-link.ts";
import { verifyMeshChain } from "../src/features/connect-bridge/mesh-chain.ts";
import { meshApproval, meshApprovalRequest } from "../src/features/connect-bridge/mesh-approval.ts";
import {
  meshGroupApproval,
  meshGroupApprovalRequest,
} from "../src/features/connect-bridge/mesh-group-approval.ts";
import type { Db } from "../src/lib/db.ts";

const userId = randomUUID();
const issuedAt = "2026-12-13T00:00:00Z";
const bytes = (doc: Json) => Buffer.from(canonicalBytes(doc));
const hash = (doc: Json) => deviceLinkChallenge(bytes(doc));
const passkey = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = passkey.publicKey.export({ format: "jwk" });
const cose = Buffer.concat([
  Buffer.from("a5010203262001215820", "hex"),
  Buffer.from(jwk.x!, "base64url"),
  Buffer.from("225820", "hex"),
  Buffer.from(jwk.y!, "base64url"),
]);
const rootKeyId = passkeyKeyId(cose);
const root = {
  type: "hsulab.chain-root/1",
  userId,
  publicKey: cose.toString("base64url"),
  credentialId: randomBytes(32).toString("base64url"),
};
const implicit = { payload: bytes(root).toString("base64url"), signatures: [] };

function approve(doc: Json, flags = 5, origin = CONNECT_RP_ORIGIN) {
  const client = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge: hash(doc), origin }),
  );
  const auth = Buffer.concat([
    createHash("sha256").update(CONNECT_RP_ID).digest(),
    Buffer.from([flags, 0, 0, 0, 0]),
  ]);
  const message = Buffer.concat([auth, createHash("sha256").update(client).digest()]);
  return {
    payload: bytes(doc).toString("base64url"),
    signatures: [
      {
        type: "webauthn",
        keyId: rootKeyId,
        clientDataJSON: client.toString("base64url"),
        authenticatorData: auth.toString("base64url"),
        signature: sign("sha256", message, passkey.privateKey).toString("base64url"),
      },
    ],
  };
}

function device(chainSeq: number, prevHash: string) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const value = publicKey.export({ format: "jwk" }).x!;
  const keyId = passkeyKeyId(Buffer.from(value, "base64url"));
  const link = {
    type: DEVICE_LINK_TYPE,
    userId,
    chainSeq,
    prevHash,
    label: "Mac",
    newKey: { type: "ed25519", keyId, publicKey: value },
    noiseKey: randomBytes(32).toString("base64url"),
  };
  const authorize = (doc: Json) => ({
    payload: bytes(doc).toString("base64url"),
    signatures: [
      {
        type: "ed25519",
        keyId,
        signature: sign(null, bytes(doc), privateKey).toString("base64url"),
      },
    ],
  });
  return { link, keyId, authorize };
}

const check = (keyId: string, links: unknown[], revoked: string[] = []) =>
  verifyMeshChain({ userId, rootKeyId, keyId, links }, cose, new Set(revoked));

test("a Portal Passkey must approve the first CLI, including user verification and the exact origin", async () => {
  const { link, keyId } = device(1, "");
  const first = approve(link);
  assert.equal(await check(keyId, [implicit, first]), true);
  assert.equal(await check(keyId, [implicit, first], [keyId]), false);
  assert.equal(await check(keyId, [implicit, first], [rootKeyId]), false);
  assert.equal(await check(keyId, [implicit, approve(link, 1)]), false);
  assert.equal(await check(keyId, [implicit, approve(link, 5, "https://other.example")]), false);
  assert.equal(await check(keyId, [implicit, approve({ ...link, userId: randomUUID() })]), false);
  assert.equal(await check(keyId, [implicit, approve({ ...link, kind: "UNKNOWN" })]), false);
  assert.equal(
    await check(keyId, [
      implicit,
      approve({ ...link, newKey: { ...link.newKey, keyId: rootKeyId } }),
    ]),
    false,
  );
  assert.equal(
    await check(keyId, [
      implicit,
      { ...first, payload: bytes({ ...link, label: "changed" }).toString("base64url") },
    ]),
    false,
  );
  assert.equal(
    await verifyMeshChain(
      { userId, rootKeyId, keyId, links: [implicit, first] },
      randomBytes(32),
      new Set(),
    ),
    false,
  );
});

test("signed roots advance the chain and only an active earlier signer can add a CLI", async () => {
  const signed = { ...root, issuedAt };
  const first = device(1, hash(signed));
  const next = device(2, hash(first.link));
  const prefix = [approve(signed), approve(first.link)];
  const proof = [...prefix, first.authorize(next.link)];
  assert.equal(await check(next.keyId, proof), true);
  assert.equal(await check(next.keyId, proof, [first.keyId]), false);
  assert.equal(await check(next.keyId, [...prefix, next.authorize(next.link)]), false);
  assert.equal(
    await check(next.keyId, [...prefix, first.authorize({ ...next.link, prevHash: hash(signed) })]),
    false,
  );
  assert.equal(
    await check(next.keyId, [...prefix, first.authorize({ ...next.link, chainSeq: 3 })]),
    false,
  );
  assert.equal(await check(first.keyId, [implicit, approve(first.link)]), false);
});

test("a bundled MACHINE advances by its inner hash but is never a CLI or a signer", async () => {
  const machine = device(1, "");
  const machineLink = { ...machine.link, kind: "MACHINE" };
  const genesis = {
    type: "hsulab.machine-policy/1",
    machineId: randomUUID(),
    machineKeyId: machine.keyId,
    noiseKeyId: passkeyKeyId(Buffer.from(machineLink.noiseKey, "base64url")),
    ownerUserId: userId,
    kind: "PERSONAL",
    version: 1,
    prevHash: "",
    issuedAt,
    signers: [{ userId, rootKeyId }],
    grants: [],
    services: [],
    adminsAllowed: { tunnel: false, sshAccounts: [] },
    ssh: { enabled: false, portalCert: false, accountMap: [], sharedServer: { groups: [] } },
    ownerAnyPort: false,
  };
  const bundle = { type: "hsulab.enrollment-approval/1", genesis, machineLink };
  const next = device(2, hash(machineLink));
  const prefix = [implicit, approve(bundle)];
  assert.equal(await check(next.keyId, [...prefix, approve(next.link)]), true);
  assert.equal(await check(machine.keyId, prefix), false);
  assert.equal(await check(next.keyId, [...prefix, machine.authorize(next.link)]), false);
  assert.equal(
    await check(next.keyId, [...prefix, approve({ ...next.link, prevHash: hash(bundle) })]),
    false,
  );
  assert.equal(
    await check(next.keyId, [implicit, approve(machineLink), approve(next.link)]),
    false,
  );
});

test("a second Passkey needs a registered key and exactly its own authenticated chain prefix", async () => {
  const second = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" });
  const publicKey = Buffer.concat([
    Buffer.from("a4010103272006215820", "hex"),
    Buffer.from(second.x!, "base64url"),
  ]);
  const keyId = passkeyKeyId(publicKey);
  const link = {
    type: DEVICE_LINK_TYPE,
    userId,
    chainSeq: 1,
    prevHash: "",
    label: "Second Passkey",
    newKey: { type: "webauthn", keyId, publicKey: publicKey.toString("base64url") },
  };
  const first = approve(link);
  const anchor = { ...implicit, signatures: null };
  const active = new Set([rootKeyId, keyId]);
  const verify = (links: unknown[], registered = active, revoked = new Set<string>()) =>
    verifyMeshChain({ userId, rootKeyId, keyId, links }, cose, revoked, registered);
  assert.equal(await verify([anchor, first]), true);
  assert.equal(await verify([implicit, first], new Set([rootKeyId])), false);
  assert.equal(await verify([implicit, first], active, new Set([keyId])), false);
  assert.equal(await verify([implicit, { ...first, signatures: null }]), false);
  assert.equal(await verify([implicit, { ...first, chains: [{ links: [implicit] }] }]), false);
  assert.equal(await verify([implicit, first, approve(device(2, hash(link)).link)]), false);
  const wrong = { ...link, newKey: { ...link.newKey, publicKey: root.publicKey } };
  assert.equal(await verify([implicit, approve(wrong)]), false);
});

function approvalDirectory(admin: () => boolean, revoked: () => string[]) {
  return {
    connectChainRoot: { findUnique: async () => ({ rootKeyId }) },
    user: {
      findFirst: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, {
          id: userId,
          kind: "PERSON",
          roles: { some: { role: { key: "admin" } } },
        });
        return admin()
          ? { status: "ACTIVE", mfaRecoveryRequired: false, passkeys: [{ publicKey: cose }] }
          : null;
      },
    },
    connectKeyRevocation: { findMany: async () => revoked().map((keyId) => ({ keyId })) },
  };
}

test("LAB approvals persist the verified public signer and survive removal without allowing new writes", async () => {
  const cli = device(1, "");
  const ref = { machineId: randomUUID(), version: 1, policyHash: hash("private policy") };
  const commitment = {
    type: "hsulab.mesh-commitment/1",
    cardHash: hash("card"),
    policyHash: ref.policyHash,
  };
  const approval = {
    userId,
    rootKeyId,
    keyId: cli.keyId,
    links: [implicit, approve(cli.link)],
    commitment,
    signature: cli.authorize(commitment).signatures[0],
  };
  const input = meshApprovalRequest.parse({ ...ref, approval });
  let admin = true;
  let revoked: string[] = [];
  type RecordRow = {
    machineId: string;
    version: bigint;
    userId: string;
    rootKeyId: string;
    keyId: string;
    policyHash: string;
    publicKey: string;
  };
  const rows: RecordRow[] = [];
  const tx = {
    ...approvalDirectory(
      () => admin,
      () => revoked,
    ),
    connectMeshApproval: {
      createMany: async ({
        data: [row],
        skipDuplicates,
      }: {
        data: [RecordRow];
        skipDuplicates: boolean;
      }) => {
        assert.equal(skipDuplicates, true);
        assert.deepEqual(
          Object.keys(row).sort(),
          [
            "machineId",
            "version",
            "policyHash",
            "userId",
            "rootKeyId",
            "keyId",
            "publicKey",
            "commitment",
            "signature",
          ].sort(),
        );
        if (!rows.some((r) => r.machineId === row.machineId && r.version === row.version))
          rows.push(row);
      },
      findUnique: async ({
        where: { machineId_version: id },
      }: {
        where: { machineId_version: Pick<RecordRow, "machineId" | "version"> };
      }) => {
        const row = rows.find((r) => r.machineId === id.machineId && r.version === id.version);
        if (!row) return null;
        const { policyHash, rootKeyId, userId, keyId, publicKey } = row;
        return { policyHash, rootKeyId, userId, keyId, publicKey };
      },
    },
  };
  const db = {
    ...tx,
    $transaction: (run: (t: typeof tx) => Promise<unknown>) => run(tx),
  } as unknown as Db;
  assert.equal(await meshApproval(db, ref), "denied");
  const tampered = meshApprovalRequest.parse({
    ...ref,
    approval: { ...approval, commitment: { ...commitment, cardHash: hash("wrong") } },
  });
  assert.equal(await meshApproval(db, tampered), "denied");
  assert.equal(await meshApproval(db, { ...input, policyHash: hash("wrong") }), "denied");
  assert.equal(
    meshApprovalRequest.safeParse({ ...ref, approval: { ...approval, grants: [] } }).success,
    false,
  );
  assert.equal(meshApprovalRequest.safeParse({ ...ref, version: 0 }).success, false);
  revoked = [cli.keyId];
  assert.equal(await meshApproval(db, input), "denied");
  revoked = [];
  const expected = {
    type: "hsulab.mesh-approval/1",
    ...ref,
    userId,
    rootKeyId,
    keyId: cli.keyId,
    publicKey: cli.link.newKey.publicKey,
  };
  assert.deepEqual(await meshApproval(db, input), expected);
  assert.deepEqual(await meshApproval(db, input), expected);
  assert.equal(rows.length, 1);
  assert.equal(await meshApproval(db, { ...ref, policyHash: hash("fork") }), "conflict");
  admin = false;
  assert.equal(await meshApproval(db, input), "denied");
  assert.deepEqual(await meshApproval(db, ref), expected);
  assert.equal(await meshApproval(db, { ...ref, version: 2 }), "denied");
  assert.equal(await meshApproval(db, { ...ref, machineId: randomUUID() }), "denied");
  admin = true;
  const direct = meshApprovalRequest.parse({
    ...ref,
    version: 2,
    approval: {
      userId,
      rootKeyId,
      keyId: rootKeyId,
      links: [],
      commitment,
      signature: approve(commitment).signatures[0],
    },
  });
  assert.deepEqual(await meshApproval(db, direct), {
    ...expected,
    version: 2,
    keyId: rootKeyId,
    publicKey: cose.toString("base64url"),
  });
});

test("LAB groups require an administrator's signed successor and renew only the current membership", async () => {
  const groupId = randomUUID();
  let admin = true;
  let revoked: string[] = [];
  type Row = {
    groupId: string;
    version: bigint;
    groupHash: string;
    userId: string;
    rootKeyId: string;
    keyId: string;
    publicKey: string;
  };
  const rows: Row[] = [];
  const tx = {
    ...approvalDirectory(
      () => admin,
      () => revoked,
    ),
    connectMeshGroupApproval: {
      findFirst: async ({ where, orderBy }: { where: { groupId: string }; orderBy: unknown }) => {
        assert.deepEqual(orderBy, { version: "desc" });
        return (
          rows
            .slice()
            .reverse()
            .find((r) => r.groupId === where.groupId) ?? null
        );
      },
      createMany: async ({
        data: [row],
        skipDuplicates,
      }: {
        data: [Row];
        skipDuplicates: boolean;
      }) => {
        assert.equal(skipDuplicates, true);
        assert.deepEqual(
          Object.keys(row).sort(),
          [
            "groupId",
            "version",
            "groupHash",
            "userId",
            "rootKeyId",
            "keyId",
            "publicKey",
            "commitment",
            "signature",
          ].sort(),
        );
        rows.push(row);
      },
    },
  };
  const db = {
    ...tx,
    $transaction: (run: (t: typeof tx) => Promise<unknown>) => run(tx),
  } as unknown as Db;
  function proposal(version: number, prevHash?: string, nameHash = hash("name")) {
    const commitment = {
      type: "hsulab.mesh-group-commitment/1",
      groupId,
      version,
      ...(prevHash === undefined ? {} : { prevHash }),
      nameHash,
      membersRoot: hash("members"),
    };
    const ref = { groupId, version, groupHash: hash(commitment) };
    const approval = {
      userId,
      rootKeyId,
      keyId: rootKeyId,
      links: [],
      commitment,
      signature: approve(commitment).signatures[0],
    };
    const signed = meshGroupApprovalRequest.parse({ ...ref, approval });
    const expected = {
      type: "hsulab.mesh-group-approval/1",
      ...ref,
      userId,
      rootKeyId,
      keyId: rootKeyId,
      publicKey: cose.toString("base64url"),
    };
    return { ref, signed, approval, expected };
  }
  const first = proposal(1),
    second = proposal(2, first.ref.groupHash);
  assert.equal(await meshGroupApproval(db, first.ref), "denied");
  assert.equal(await meshGroupApproval(db, proposal(1, hash("wrong")).signed), "conflict");
  assert.equal(
    await meshGroupApproval(db, { ...first.signed, groupHash: hash("wrong") }),
    "denied",
  );
  assert.equal(await meshGroupApproval(db, { ...first.signed, groupId: randomUUID() }), "denied");
  assert.equal(await meshGroupApproval(db, { ...first.signed, version: 2 }), "denied");
  assert.equal(
    meshGroupApprovalRequest.safeParse({
      ...first.ref,
      approval: { ...first.approval, commitment: { ...first.approval.commitment, members: [] } },
    }).success,
    false,
  );
  assert.deepEqual(await meshGroupApproval(db, first.signed), first.expected);
  assert.deepEqual(await meshGroupApproval(db, first.signed), first.expected);
  const forged = meshGroupApprovalRequest.parse({
    ...first.ref,
    approval: { ...first.approval, signature: second.approval.signature },
  });
  assert.equal(await meshGroupApproval(db, forged), "denied");
  assert.equal(
    await meshGroupApproval(db, proposal(1, undefined, hash("fork")).signed),
    "conflict",
  );
  assert.equal(await meshGroupApproval(db, proposal(2, hash("fork")).signed), "conflict");
  assert.equal(await meshGroupApproval(db, proposal(3, first.ref.groupHash).signed), "conflict");
  assert.equal(rows.length, 1);
  admin = false;
  assert.equal(await meshGroupApproval(db, first.signed), "denied");
  assert.equal(await meshGroupApproval(db, second.signed), "denied");
  assert.deepEqual(await meshGroupApproval(db, first.ref), first.expected);
  admin = true;
  revoked = [rootKeyId];
  assert.equal(await meshGroupApproval(db, second.signed), "denied");
  revoked = [];
  assert.deepEqual(await meshGroupApproval(db, second.signed), second.expected);
  assert.equal(await meshGroupApproval(db, first.ref), "conflict");
  assert.equal(await meshGroupApproval(db, first.signed), "conflict");
  assert.deepEqual(await meshGroupApproval(db, second.ref), second.expected);
  assert.equal(rows.length, 2);
});
