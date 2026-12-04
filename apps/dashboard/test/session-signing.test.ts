import { describe, expect, test } from "bun:test";
import { createPublicKey, verify } from "node:crypto";
import { fromBase64Url, toBase64Url } from "../src/features/connect/signing/bytes";
import { isHighRisk } from "../src/features/connect/signing/high-risk";
import { canonicalBytes, parseStrict, type JsonObject } from "../src/features/connect/signing/jcs";
import {
  browserLabel,
  delegationChallenge,
  delegationDocument,
  newSessionKey,
  signWithSessionKey,
  withinHighRiskWindow,
} from "../src/features/connect/session/key";
import { sessionMaySign, withDelegation } from "../src/features/connect/session/signer";
import type { SessionRecord } from "../src/features/connect/session/store";

/** A P-256 point as a Node public key, to check WebCrypto's r‖s signature independently. */
function nodeKey(point: string) {
  const bytes = fromBase64Url(point);
  return createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(bytes.slice(1, 33)),
      y: toBase64Url(bytes.slice(33)),
    },
    format: "jwk",
  });
}

describe("session key (PROTOCOL.md 12.3)", () => {
  test("a non-extractable P-256 key signs r‖s that Node verifies", async () => {
    const record = await newSessionKey("Safari · Mac");
    expect(record.keyPair.privateKey.extractable).toBe(false);
    expect(fromBase64Url(record.point)).toHaveLength(65);
    const payload = toBase64Url(canonicalBytes({ type: "hsulab.machine-policy/1", version: 2 }));
    const signature = await signWithSessionKey(record, payload);
    expect(signature.type).toBe("p256");
    expect(fromBase64Url(signature.signature)).toHaveLength(64);
    const ok = verify(
      "sha256",
      fromBase64Url(payload),
      { key: nodeKey(record.point), dsaEncoding: "ieee-p1363" },
      fromBase64Url(signature.signature),
    );
    expect(ok).toBe(true);
  });

  test("the delegation binds the nonce, lasts 30 days, and the challenge is SHA-256 of its bytes", async () => {
    const record = await newSessionKey("Chrome · Windows");
    const now = new Date("2026-12-03T10:00:00.400Z");
    const document = delegationDocument(record, "c2VydmVyLWNoYWxsZW5nZQ", now);
    expect(document).toMatchObject({
      type: "hsulab.session-key/1",
      keyId: record.keyId,
      nonce: "c2VydmVyLWNoYWxsZW5nZQ",
      issuedAt: "2026-12-03T10:00:00Z",
      expiresAt: "2027-01-02T10:00:00Z",
    });
    const { payload, challenge } = await delegationChallenge(document);
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", fromBase64Url(payload) as BufferSource),
    );
    expect(challenge).toBe(toBase64Url(digest));
    expect(parseStrict(new TextDecoder().decode(fromBase64Url(payload)))).toEqual(document);
  });

  test("a re-bind never outlives the session it belongs to (step-up, 2026-12-04)", async () => {
    const record = await newSessionKey("Safari · Mac");
    const now = new Date("2026-12-04T06:00:00.000Z");
    // The session ends in 25 days; 30 days would be refused by Portal.
    const sessionEnd = new Date("2026-12-29T23:56:15.738Z");
    const document = delegationDocument(record, "bm9uY2U", now, sessionEnd);
    expect(document.expiresAt).toBe("2026-12-29T23:56:15Z");
    expect(Date.parse(String(document.expiresAt))).toBeLessThanOrEqual(sessionEnd.getTime());
  });

  test("labels say Passkey-free browser and platform names", () => {
    const mac = {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605 Version/18 Safari/605",
    };
    expect(browserLabel(mac, false)).toBe("Safari · Mac");
    const iphone = {
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Mobile Safari/605",
    };
    expect(browserLabel(iphone, true)).toBe("HsuLab App · iPhone");
  });

  test("high-risk only within 10 minutes of the sign-in", () => {
    const record = { issuedAt: new Date(Date.now() - 5 * 60_000).toISOString() } as SessionRecord;
    expect(sessionMaySign(record, { highRisk: true })).toBe(true);
    const old = { issuedAt: new Date(Date.now() - 11 * 60_000).toISOString() } as SessionRecord;
    expect(sessionMaySign(old, { highRisk: true })).toBe(false);
    expect(sessionMaySign(old, { highRisk: false })).toBe(true);
    expect(sessionMaySign(old, undefined)).toBe(false);
    expect(withinHighRiskWindow(undefined)).toBe(false);
  });

  test("the delegation joins the proof that holds its Passkey, and nothing else", async () => {
    const link = (doc: JsonObject) => ({
      payload: toBase64Url(canonicalBytes(doc)),
      signatures: [],
    });
    const passkeyLink = link({ type: "hsulab.device-link/1", newKey: { keyId: "sha256:pk" } });
    const otherLink = link({ type: "hsulab.device-link/1", newKey: { keyId: "sha256:other" } });
    const record = {
      payload: "ZGVsZWdhdGlvbg",
      passkeyKeyId: "sha256:pk",
      assertion: { credentialId: "c", authenticatorData: "a", clientDataJSON: "j", signature: "s" },
    } as SessionRecord;
    const proofs = await withDelegation([{ links: [otherLink] }, { links: [passkeyLink] }], record);
    expect(proofs?.[0]).not.toHaveProperty("delegation");
    expect(proofs?.[1]).toHaveProperty("delegation.payload", "ZGVsZWdhdGlvbg");
    expect(await withDelegation([{ links: [otherLink] }], record)).toBeNull();
    expect(await withDelegation([], record)).toBeNull();
  });
});

describe("high-risk changes (same rule as policy.HighRisk)", () => {
  const user = { type: "user", id: "u1", chainRootKeyId: "sha256:aa" };
  const base: JsonObject = {
    signers: [{ userId: "u1", chainRootKeyId: "sha256:aa" }],
    adminsAllowed: { tunnel: false, sshAccounts: [] },
    ssh: {
      enabled: true,
      portalCert: false,
      accountMap: [],
      sharedServer: { enabled: false, groups: [] },
    },
    grants: [{ id: "g1", grantee: user, permissions: ["VIEW"], sshAccounts: [] }],
  };
  const change = (edit: (doc: JsonObject) => void) => {
    const next = structuredClone(base);
    edit(next);
    return next;
  };
  test("sharing without SSH, removals and turning SSH off are not high-risk", () => {
    expect(isHighRisk(base, base)).toBe(false);
    expect(
      isHighRisk(
        base,
        change((d) =>
          (d.grants as JsonObject[]).push({
            id: "g2",
            grantee: user,
            permissions: ["VIEW", "FORWARD"],
            sshAccounts: [],
          }),
        ),
      ),
    ).toBe(false);
    expect(
      isHighRisk(
        base,
        change((d) => (d.grants = [])),
      ),
    ).toBe(false);
    expect(
      isHighRisk(
        base,
        change((d) => ((d.ssh as JsonObject).enabled = false)),
      ),
    ).toBe(false);
  });
  test("SSH, accounts, signers and admin access are high-risk", () => {
    expect(
      isHighRisk(
        base,
        change((d) =>
          (d.grants as JsonObject[]).push({
            id: "g2",
            grantee: user,
            permissions: ["SSH"],
            sshAccounts: [],
          }),
        ),
      ),
    ).toBe(true);
    expect(
      isHighRisk(
        base,
        change((d) => ((d.grants as JsonObject[])[0]!.sshAccounts = ["lin"])),
      ),
    ).toBe(true);
    expect(
      isHighRisk(
        base,
        change((d) =>
          (d.signers as JsonObject[]).push({ userId: "u2", chainRootKeyId: "sha256:bb" }),
        ),
      ),
    ).toBe(true);
    expect(
      isHighRisk(
        base,
        change((d) => ((d.adminsAllowed as JsonObject).tunnel = true)),
      ),
    ).toBe(true);
    expect(
      isHighRisk(
        base,
        change((d) => ((d.ssh as JsonObject).accountMap = [{ grantee: user, accounts: ["lin"] }])),
      ),
    ).toBe(true);
    expect(
      isHighRisk(
        base,
        change((d) => ((d.ssh as JsonObject).portalCert = true)),
      ),
    ).toBe(true);
    expect(isHighRisk(null, base)).toBe(true);
  });
});
