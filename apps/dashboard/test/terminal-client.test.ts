import { describe, expect, test } from "bun:test";
import { sshPublicKeyLine } from "../src/features/terminal/client/keys";
import { genesisOwner, portalMemberKeys } from "../src/features/terminal/client/genesis";
import { reasonOfDetail, reasonOfFailure } from "../src/features/terminal/client/reasons";

describe("terminal client", () => {
  test("an Ed25519 key becomes the OpenSSH line ssh-keygen prints", () => {
    // RFC 8032 test 1 public key; `ssh-keygen -y` prints the same blob for it.
    const key = Uint8Array.from(
      Buffer.from("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "hex"),
    );
    const line = sshPublicKeyLine(key);
    const blob = Buffer.from(line.split(" ")[1]!, "base64");
    expect(line.startsWith("ssh-ed25519 ")).toBe(true);
    expect(blob.readUInt32BE(0)).toBe(11);
    expect(blob.subarray(4, 15).toString()).toBe("ssh-ed25519");
    expect(blob.readUInt32BE(15)).toBe(32);
    expect(Buffer.from(blob.subarray(19)).equals(Buffer.from(key))).toBe(true);
  });

  test("relay and client close details map to the page's reasons", () => {
    expect(reasonOfDetail("closed")).toBe("closed");
    expect(reasonOfDetail("browser_key_closed")).toBe("expired");
    expect(reasonOfDetail("revoked")).toBe("revoked");
    expect(reasonOfDetail("target_offline")).toBe("offline");
    expect(reasonOfDetail("host_key")).toBe("host-key");
    expect(reasonOfDetail("host_keys_unsupported")).toBe("host-keys-unsupported");
    expect(reasonOfDetail("target_unverified")).toBe("target-unverified");
    expect(reasonOfDetail("something_new")).toBe("refused");
    expect(reasonOfDetail(undefined)).toBe("refused");
  });
});

describe("terminal genesis", () => {
  const bundleOf = (document: unknown) => ({
    payload: Buffer.from(JSON.stringify(document)).toString("base64url"),
    signatures: [],
  });
  const approval = (kind: string) => ({
    type: "hsulab.enrollment-approval/1",
    genesis: { ownerUserId: "11111111-1111-4111-8111-111111111111", kind },
    machineLink: {},
  });

  test("the owner and kind come from the signed genesis payload", () => {
    expect(genesisOwner(bundleOf(approval("LAB")))).toEqual({
      ownerUserId: "11111111-1111-4111-8111-111111111111",
      kind: "LAB",
    });
    expect(genesisOwner(bundleOf(approval("PERSONAL"))).kind).toBe("PERSONAL");
  });

  test("a missing, malformed or wrong-typed genesis is target_unverified, never opened", () => {
    const refused = (value: unknown) => {
      try {
        genesisOwner(value);
        return "accepted";
      } catch (failure) {
        return reasonOfFailure(failure);
      }
    };
    expect(refused(undefined)).toBe("target-unverified");
    expect(refused({ payload: "%%%" })).toBe("target-unverified");
    expect(refused(bundleOf({ ...approval("LAB"), type: "hsulab.machine-policy/1" }))).toBe(
      "target-unverified",
    );
    expect(refused(bundleOf(approval("OTHER")))).toBe("target-unverified");
  });

  test("Portal's member keys reach the terminal as Portal lists them", async () => {
    const original = globalThis.fetch;
    const memberKeys = [
      { kty: "OKP", crv: "Ed25519", x: "AA", kid: "sha256:aa", alg: "EdDSA", use: "sig" },
    ];
    let asked = "";
    globalThis.fetch = (async (url: string) => {
      asked = url;
      return new Response(JSON.stringify({ keys: [], memberKeys }), {
        headers: { "content-type": "application/jwk-set+json" },
      });
    }) as unknown as typeof fetch;
    try {
      expect(await portalMemberKeys()).toEqual(memberKeys);
      expect(asked).toBe("/api/v1/connect-bridge/stream-keys");
    } finally {
      globalThis.fetch = original;
    }
  });

  test("the target_unverified detail maps to target-unverified", () => {
    expect(reasonOfDetail("target_unverified")).toBe("target-unverified");
  });
});

import { terminalBinding, needsNewChallenge } from "../src/features/terminal/client/freshness";

test("a retired key is replaced, then the same sign-in can open more terminals for ten minutes", () => {
  const now = Date.parse("2026-12-13T10:00:00Z");
  const cached = {
    keyId: "local",
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 3600000).toISOString(),
  };
  const active = [{ keyId: "local", current: true }];
  expect(terminalBinding(undefined, [], now)).toBe("new");
  expect(terminalBinding(cached, [], now)).toBe("new");
  expect(terminalBinding(cached, [{ keyId: "local", current: false }], now)).toBe("new");
  expect(terminalBinding(cached, [{ keyId: "other", current: true }], now)).toBe("new");
  expect(terminalBinding(cached, active, now + 599999)).toBe("reuse");
  expect(terminalBinding(cached, active, now + 600001)).toBe("renew");
  expect(terminalBinding({ ...cached, expiresAt: cached.issuedAt }, active, now)).toBe("renew");
});

test("a terminal left open before verification requests a new challenge", () => {
  expect(needsNewChallenge(100, 101)).toBe(false);
  expect(needsNewChallenge(100, 90_100)).toBe(true);
  expect(needsNewChallenge(100, 100 + 48 * 60_000)).toBe(true);
  expect(needsNewChallenge(100, 99)).toBe(true);
});

import { ConnectError } from "../src/features/connect/api/request";
import { browserKeyUnavailable, isNotSigner } from "../src/features/terminal/client/reasons";

test("losing a browser delegation does not imply the Passkey cannot sign", () => {
  for (const code of ["session_key_unknown", "session_key_other_session", "session_key_revoked"]) {
    const error = new ConnectError("", 422, code);
    expect(browserKeyUnavailable(error)).toBe(true);
    expect(isNotSigner(error)).toBe(false);
    expect(reasonOfFailure(error)).toBe("expired");
  }
  const missing = new ConnectError("", 422, "passkey_not_in_chain");
  expect(isNotSigner(missing)).toBe(true);
  expect(browserKeyUnavailable(missing)).toBe(false);
});
