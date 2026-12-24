import { expect, test } from "bun:test";
import { openMeshPolicy, type MeshGrant } from "../src/features/connect/signing/mesh";
import { signingInput } from "../src/features/connect/signing/document";
import {
  newGrant,
  parseRanges,
  withPorts,
  withAccounts,
  setIngress,
} from "../src/features/connect/machines/mesh-rules";
import type { Json } from "@/lib/connect-jcs";

const id = "11437d6c-ef3c-4b66-930a-d3f2146200a9";
const owner = "65066148-cddc-4335-9fbc-88b2a6b17e06";
const root = "sha256:" + "a".repeat(64);
const lab = {
  id,
  kind: "LAB",
  mine: false,
  name: "lab-node",
  ownerUserId: owner,
  machineKeyId: root,
} as const;
const enrollment = { owner, kind: lab.kind, name: lab.name, keyId: root };
const prevHash = "A".repeat(43);
async function draft(grants: Json, changes: Record<string, Json> = {}) {
  const doc = {
    type: "hsulab.machine-policy/2",
    machine: id,
    version: 3,
    prevHash,
    enrollment,
    grants,
    ...changes,
  };
  return { machineId: id, version: 3, prevHash, ...(await signingInput(doc)) };
}
const user: MeshGrant = {
  ...newGrant({ type: "user", id: owner, chainRootKeyId: root }),
  deviceKey: root,
  ports: parseRanges("TCP 22, UDP 500-505"),
  sshAccounts: ["alice"],
};
const group = newGrant({ type: "group", id });
const role = newGrant({ type: "role", id: owner });
const terminal = setIngress([], [], "web-terminal", ["alice"])[0]!;
const gateway = setIngress([], [], "gateway", ["8080"])[0]!;

function withoutIdle({ idleExpiry: _, ...grant }: typeof role) {
  return grant;
}

test("LAB admin can review a successor with all existing permissions, without becoming its owner", async () => {
  const grants = [terminal, user, role, group, gateway];
  const data = await draft(grants);
  await expect(openMeshPolicy(lab, data, false)).rejects.toThrow();
  const review = await openMeshPolicy(lab, data, true);
  expect(review.grants).toEqual(grants);
  const edit = withPorts(group, parseRanges("tcp:443、UDP 53"));
  const updated = [terminal, user, role, edit, gateway];
  const result = await review.prepare(updated);
  updated.pop();
  expect(result.document.grants).toEqual([terminal, user, role, edit, gateway]);
  expect(result.document.prevHash).toBe(prevHash);
  expect(result.document.version).toBe(3);
  expect(result.grants[3]?.id).toBe(group.id);
  expect(result.grants[3]?.startsAt).toBe(group.startsAt);
  expect(result.grants[3]?.idleExpiry).toBe(30);
  const card = await signingInput({ type: "hsulab.mesh-card/1", machine: id, enrollment });
  const policy = await signingInput(result.document);
  const commitment = await signingInput({
    type: "hsulab.mesh-commitment/1",
    cardHash: card.challenge,
    policyHash: policy.challenge,
  });
  expect(result.challengeBytes).toEqual(commitment.challengeBytes);
  expect(result.headHash).toBe(policy.challenge);
});

test("a role grant without an idle expiry opens and keeps it through an edit", async () => {
  const lasting = withoutIdle(role);
  const review = await openMeshPolicy(lab, await draft([lasting]), true);
  expect(review.grants).toEqual([lasting]);
  const result = await review.prepare([withPorts(lasting, parseRanges("TCP 445"))]);
  expect(result.grants[0]).not.toHaveProperty("idleExpiry");
});

test("new personal/group access defaults and explicit read-only are separate from SSH accounts", () => {
  expect(newGrant({ type: "owner-machines" })).toMatchObject({ ports: "all" });
  expect(group.ports).toBe("all");
  expect(role.ports).toEqual([]);
  expect(() => withPorts(user, [])).toThrow("TCP 22");
  expect(() => withPorts(user, parseRanges("UDP 22"))).toThrow("TCP 22");
  const status = withPorts(withAccounts(user, []), []);
  expect(status.sshAccounts).toBeUndefined();
  expect(status.ports).toEqual([]);
  expect(status.deviceKey).toBe(root);
  expect(status.grantee).toEqual(user.grantee);
  expect(user.sshAccounts).toEqual(["alice"]);
});

test("explicit edits keep inbound identities and cannot remove other grants", () => {
  const original = [user, gateway, terminal];
  const next = setIngress(original, original, "web-terminal", []);
  expect(next).toEqual([user, gateway]);
  const restored = setIngress(next, original, "web-terminal", ["bob"]);
  expect(restored[2]).toEqual({ ...terminal, sshAccounts: ["bob"] });
  const changed = setIngress(original, original, "gateway", ["443", "8080"]);
  expect(changed.at(-1)).toEqual({ ...gateway, ports: parseRanges("TCP 443, TCP 8080") });
});

test("reject hidden or invalid grants and predecessor changes before signing", async () => {
  for (const g of [
    { ...terminal, ports: "all" },
    { ...terminal, sshAccounts: [] },
    { ...terminal, deviceKey: root },
    { ...gateway, ports: parseRanges("TCP 22") },
    { ...gateway, ports: parseRanges("TCP 80-81") },
    { ...gateway, sshAccounts: ["root"] },
    { ...user, ports: [] },
    { ...user, grantee: { type: "user", id: owner } },
    { ...user, hidden: true },
    { ...group, idleExpiry: 0 },
    withoutIdle(group),
    withoutIdle(user),
    { ...role, idleExpiry: 0 },
    { ...role, ports: [{ proto: "TCP", from: 1, to: 22, more: true }] },
    newGrant({ type: "owner-machines" }),
  ])
    await expect(openMeshPolicy(lab, await draft([g]), true)).rejects.toThrow();
  const data = await draft([user]);
  await expect(openMeshPolicy(lab, { ...data, prevHash: "" }, true)).rejects.toThrow();
  await expect(
    openMeshPolicy({ ...lab, kind: "PERSONAL", mine: false }, data, true),
  ).rejects.toThrow();
  await expect(openMeshPolicy(lab, await draft([user, user]), true)).rejects.toThrow();
  await expect(
    openMeshPolicy(lab, await draft([gateway, { ...gateway, id: "other" }]), true),
  ).rejects.toThrow();
});

test("typed port ranges round-trip and malformed input cannot imply unrestricted access", () => {
  const ports = parseRanges("TCP 1，udp:65535, TCP 18080-18089");
  const typed = readPortInputs(portInputs(ports), []);
  expect(typed).toHaveLength(ports.length);
  for (const range of ports) expect(typed).toContainEqual(range);
  for (const bad of [
    "",
    "TCP",
    "80",
    "all",
    "TCP 0",
    "tcp 65536",
    "udp 2-1",
    "TCP 80,",
    "TCP 80 UDP 443",
  ])
    expect(() => parseRanges(bad)).toThrow();
});

import { ingressChoices } from "../src/features/connect/machines/mesh-rules";
import type { MachineDetail } from "../src/features/connect/api/types";

test("gateway and terminal choices require matching published services or explicit SSH account mappings", () => {
  const subject = { type: "user", id, chainRootKeyId: root };
  const machine = {
    id,
    ownerUserId: owner,
    policyVersion: 2,
    services: [
      { name: "valid", protocol: "HTTP", publicRoute: true, port: 8080 },
      { name: "blocked", protocol: "HTTP", publicRoute: true, port: 8081 },
      { name: "private", protocol: "HTTP", publicRoute: false, port: 8082 },
      { name: "ssh", protocol: "HTTP", publicRoute: true, port: 22 },
      { name: "custom", protocol: "TCP", publicRoute: true, port: 8083 },
    ],
    grants: [
      { grantee: { type: "user", id }, permissions: ["SSH"], sshAccounts: ["alice", "removed"] },
      { grantee: subject, permissions: ["SSH"], deviceKeyId: "bound", sshAccounts: ["bound"] },
      {
        grantee: subject,
        permissions: ["SSH"],
        revokedAt: "2025-01-01T00:00:00Z",
        sshAccounts: ["revoked"],
      },
    ],
    reductions: [
      { kind: "unpublish_route", target: "blocked" },
      { kind: "remove_grantee_account", target: id + ":removed" },
    ],
    policy: {
      signers: [{ userId: owner, chainRootKeyId: root }],
      adminsAllowed: { sshAccounts: ["root"] },
      ssh: {
        enabled: true,
        portalCert: true,
        sharedServer: { enabled: false },
        accountMap: [
          { grantee: subject, accounts: ["alice", "bound", "removed", "revoked"] },
          { grantee: { type: "user", id: owner, chainRootKeyId: root }, accounts: ["owner"] },
          { grantee: { type: "role", id: owner }, accounts: ["role"] },
        ],
      },
    },
  } as unknown as MachineDetail;
  const choices = ingressChoices(machine);
  expect([...choices.gateway]).toEqual([["8080", "valid"]]);
  expect(choices.accounts.sort()).toEqual(["alice", "owner", "root"]);
  expect(choices.owner).toEqual(["owner"]);
  expect(
    ingressChoices({ ...machine, reductions: [{ ...machine.reductions[0]!, kind: "disable_ssh" }] })
      .accounts,
  ).toEqual([]);
});

import { portInputs, readPortInputs } from "../src/features/connect/machines/mesh-rules";

test("separate protocol fields preserve signed order, reject blank or mixed syntax, and replace wildcard explicitly", () => {
  const original = parseRanges("UDP 53, TCP 80, UDP 9000-9010");
  expect(readPortInputs(portInputs(original), original)).toEqual(original);
  expect(readPortInputs({ TCP: "443，8000-8010", UDP: "53" }, "all")).toEqual(
    parseRanges("TCP 443,TCP 8000-8010,UDP 53"),
  );
  for (const TCP of ["", "80, UDP 53", "0", "65536", "80-70", "443,"]) {
    expect(() => readPortInputs({ TCP, UDP: "" }, [])).toThrow();
  }
});
