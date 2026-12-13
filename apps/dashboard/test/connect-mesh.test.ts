import { expect, test } from "bun:test";
import { signingInput } from "../src/features/connect/signing/document";
import { prepareMeshJoin } from "../src/features/connect/signing/mesh";
import { fromBase64Url } from "../src/features/connect/signing/bytes";
import type { JsonObject } from "@/lib/connect-jcs";

const machine = {
  id: "a",
  kind: "PERSONAL",
  mine: true,
  name: "laptop",
  machineKeyId: "key",
  ownerUserId: "alice",
} as const;
const enrollment = {
  name: "laptop",
  keyId: "key",
  address: "10.77.1.20",
  kind: "PERSONAL",
  owner: "alice",
};
const owner = {
  id: "g",
  grantee: { type: "owner-machines" },
  ports: "all",
  startsAt: "2026-12-12T00:00:00Z",
};
async function draft(changes: JsonObject = {}) {
  const doc = {
    type: "hsulab.machine-policy/2",
    version: 1,
    machine: "a",
    enrollment,
    grants: [owner],
    ...changes,
  };
  return { machineId: "a", version: 1, prevHash: "", ...(await signingInput(doc)) };
}
test("personal enrollment opts out without changing the lease", async () => {
  const original = await draft();
  const review = await prepareMeshJoin(machine, original);
  const card = await signingInput({ type: "hsulab.mesh-card/1", machine: "a", enrollment });
  expect(review.allow.document.salt).not.toBe(review.deny.document.salt);
  for (const entry of [review.allow, review.deny]) {
    const { salt, ...fields } = entry.document;
    expect(typeof salt === "string" && fromBase64Url(salt).length).toBe(32);
    expect(fields).toEqual(
      entry === review.allow ? original.document : { ...original.document, grants: [] },
    );
    const policy = await signingInput(entry.document);
    expect(entry.payload).toEqual(policy.payload);
    expect(entry.headHash).toEqual(policy.challenge);
    const signed = await signingInput({
      type: "hsulab.mesh-commitment/1",
      cardHash: card.challenge,
      policyHash: policy.challenge,
    });
    expect(entry.challengeBytes).toEqual(signed.challengeBytes);
  }
});
test("never confirm an unreviewed account, extra grant, other owner or reserved address", async () => {
  for (const bad of [
    { salt: "supplied-by-server" },
    { grants: [{ ...owner, sshAccounts: ["root"] }] },
    { grants: [owner, owner] },
    { enrollment: { ...enrollment, owner: "bob" } },
    { enrollment: { ...enrollment, address: "10.77.0.53" } },
  ]) {
    await expect(prepareMeshJoin(machine, await draft(bad))).rejects.toThrow();
  }
});
