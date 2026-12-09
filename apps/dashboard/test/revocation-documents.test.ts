import { describe, expect, test } from "bun:test";
import { signingInput } from "../src/features/connect/signing/document";
import { parseStrict, type Json } from "../src/features/connect/signing/jcs";
import {
  KEY_REVOCATION_TYPE,
  RevocationTemplateError,
  revocationDocument,
  revocationMessage,
  revocationTemplates,
  revocationTimestamp,
} from "../src/features/connect/signing/revocation-documents";

const USER = "11111111-1111-4111-8111-111111111111";
const KEY = "sha256:ca3e96bc0b413a628d7079bc9cee7b3c631027d82704a549178055b08800b99d";

// The shape revoke-preview returns (hsulab-connect internal/api/devicekeys.go revocationDocuments).
const preview = [
  {
    keyId: KEY,
    document: {
      type: KEY_REVOCATION_TYPE,
      userId: USER,
      keyId: KEY,
      revokedAtChainSeq: 2,
      revokedAtHeadHash: "n6t-XKCbB0Tn5mR6v8Pq0kR4bK8mV2Hq3Yx9Wd1Lz7Ec",
      rosterVersion: 3,
    },
  },
];

describe("revoke-preview templates", () => {
  test("a template is read into the seven protocol fields", () => {
    const [template] = revocationTemplates(preview);
    expect(template?.keyId).toBe(KEY);
    expect(template?.document).toEqual(preview[0]!.document);
  });

  test("an absent or malformed list is refused, so nothing is signed from it", () => {
    expect(() => revocationTemplates(undefined)).toThrow(RevocationTemplateError);
    expect(() => revocationTemplates("nope")).toThrow(RevocationTemplateError);
    expect(() => revocationTemplates([{ keyId: KEY }])).toThrow(RevocationTemplateError);
  });

  test("a document that revokes another key than the template names is refused", () => {
    const wrong = [{ keyId: KEY, document: { ...preview[0]!.document, keyId: "sha256:other" } }];
    expect(() => revocationTemplates(wrong)).toThrow(RevocationTemplateError);
  });

  test("a document of another type is refused", () => {
    const wrong = [{ keyId: KEY, document: { ...preview[0]!.document, type: "other/1" } }];
    expect(() => revocationTemplates(wrong)).toThrow(RevocationTemplateError);
  });
});

describe("the document to sign", () => {
  test("it carries exactly the protocol's seven fields, with issuedAt set to now", () => {
    const [template] = revocationTemplates(preview);
    const at = new Date("2026-12-09T10:00:00.789Z");
    const doc = revocationDocument(template!, at);
    expect(Object.keys(doc).sort()).toEqual(
      [
        "issuedAt",
        "keyId",
        "revokedAtChainSeq",
        "revokedAtHeadHash",
        "rosterVersion",
        "type",
        "userId",
      ].sort(),
    );
    expect(doc.issuedAt).toBe("2026-12-09T10:00:00Z");
  });

  test("the timestamp is whole seconds in UTC", () => {
    expect(revocationTimestamp(new Date("2026-12-09T18:30:05.999+08:00"))).toBe(
      "2026-12-09T10:30:05Z",
    );
  });

  test("the signed payload is the canonical JSON of that document", async () => {
    const [template] = revocationTemplates(preview);
    const doc = revocationDocument(template!, new Date("2026-12-09T10:00:00Z"));
    const input = await signingInput(doc);
    const decoded = parseStrict(
      new TextDecoder().decode(
        Uint8Array.from(atob(input.payload.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
          c.charCodeAt(0),
        ),
      ),
    ) as Json;
    expect(decoded).toEqual(doc);
    expect(input.challengeBytes.length).toBe(32);
  });
});

describe("refusals read as one line", () => {
  test("the known codes have a Traditional Chinese line", () => {
    expect(revocationMessage("issued_at_not_recent")).toBe("簽署已過期，請重新開始。");
    expect(revocationMessage("revocation_position_mismatch")).toBe(
      "簽署位置已經變動，請重新開始。",
    );
  });

  test("an unknown code keeps Connect's own message (no line of ours)", () => {
    expect(revocationMessage("something_else")).toBeUndefined();
    expect(revocationMessage(undefined)).toBeUndefined();
  });
});
