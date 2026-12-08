import { describe, expect, test } from "bun:test";
import type { AuthorityChange } from "../src/features/connect/api/types";
import { toBase64Url, sha256 } from "../src/features/connect/signing/bytes";
import {
  acceptanceDocument,
  AUTHORITY_ACCEPT_TYPE,
  finalVersionInput,
  handoverFailure,
} from "../src/features/connect/handover/document";
import { canonicalize } from "../src/features/connect/signing/jcs";
import { ConnectError } from "../src/features/connect/api/request";

const change = {
  machineId: "m-1",
  version: 12,
  prevHash: "sha256:prev",
  offerHash: "sha256:offer",
} as Pick<AuthorityChange, "machineId" | "version" | "prevHash" | "offerHash">;

describe("acceptance document", () => {
  test("carries exactly the fields the protocol signs, with the offer's own hash", () => {
    const doc = acceptanceDocument(change, "user-9", new Date("2026-12-09T01:02:03.456Z"));
    expect(Object.keys(doc).sort()).toEqual(
      ["acceptedAt", "machineId", "offerHash", "ownerUserId", "prevHash", "type", "version"].sort(),
    );
    expect(doc).toEqual({
      type: AUTHORITY_ACCEPT_TYPE,
      machineId: "m-1",
      version: 12,
      prevHash: "sha256:prev",
      offerHash: "sha256:offer",
      ownerUserId: "user-9",
      acceptedAt: "2026-12-09T01:02:03Z",
    });
  });
});

describe("final version", () => {
  const payloadBytes = new TextEncoder().encode(
    canonicalize({ type: "hsulab.machine-policy/1", version: 12 }),
  );
  const payload = toBase64Url(payloadBytes);

  test("the challenge is the SHA-256 of the server's payload", async () => {
    const challenge = toBase64Url(await sha256(payloadBytes));
    const input = await finalVersionInput(payload, challenge);
    expect(input.payload).toBe(payload);
    expect(input.challenge).toBe(challenge);
  });

  test("a version whose challenge does not match the payload is refused before any Passkey prompt", async () => {
    await expect(finalVersionInput(payload, "not-the-hash")).rejects.toThrow("與伺服器記錄不符");
  });

  test("a payload that is not an object is refused", async () => {
    await expect(
      finalVersionInput(toBase64Url(new TextEncoder().encode("[1]")), undefined),
    ).rejects.toThrow("不是有效的機器設定");
  });
});

describe("handover failures", () => {
  test("a known Connect code reads as a sentence, never as the raw code", () => {
    const pending = new ConnectError("raw", 409, "authority_change_pending");
    expect(handoverFailure(pending, "fallback")).toContain("進行中的移交");
  });

  test("an unknown failure keeps the caller's sentence", () => {
    expect(handoverFailure(new Error("x"), "fallback")).toBe("fallback");
  });
});
