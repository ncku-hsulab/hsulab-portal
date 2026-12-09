import { isObject, type Json, type JsonObject } from "@/lib/connect-jcs";

/**
 * The signed key-revocation documents (`hsulab.key-revocation/1`, protocol v0.9.1). Connect's
 * revoke-preview lists one template per key a revocation removes; the browser sets `issuedAt`,
 * signs each document and posts them with the revocation. Pure, so it is tested without a server.
 */

export const KEY_REVOCATION_TYPE = "hsulab.key-revocation/1";

/** One template from revoke-preview: the key it revokes and the document to sign. */
export type RevocationTemplate = {
  keyId: string;
  document: {
    type: typeof KEY_REVOCATION_TYPE;
    userId: string;
    keyId: string;
    revokedAtChainSeq: number;
    revokedAtHeadHash: string;
    rosterVersion: number;
  };
};

const TEMPLATE_FIELDS = [
  "type",
  "userId",
  "keyId",
  "revokedAtChainSeq",
  "revokedAtHeadHash",
  "rosterVersion",
] as const;

export class RevocationTemplateError extends Error {}

/**
 * Reads the `documents` of revoke-preview. A template that is malformed, or not a revocation of its
 * own key, is refused: nothing is signed from it. Absent or not a list is refused too.
 */
export function revocationTemplates(raw: unknown): RevocationTemplate[] {
  if (!Array.isArray(raw))
    throw new RevocationTemplateError("revoke-preview documents are missing");
  return raw.map((item: Json) => {
    if (!isObject(item) || typeof item.keyId !== "string" || !isObject(item.document))
      throw new RevocationTemplateError("revoke-preview document is malformed");
    const doc = item.document;
    const ok =
      doc.type === KEY_REVOCATION_TYPE &&
      typeof doc.userId === "string" &&
      doc.keyId === item.keyId &&
      typeof doc.revokedAtChainSeq === "number" &&
      typeof doc.revokedAtHeadHash === "string" &&
      typeof doc.rosterVersion === "number";
    if (!ok) throw new RevocationTemplateError("revoke-preview document is malformed");
    return {
      keyId: item.keyId,
      document: {
        type: KEY_REVOCATION_TYPE,
        userId: doc.userId as string,
        keyId: item.keyId,
        revokedAtChainSeq: doc.revokedAtChainSeq as number,
        revokedAtHeadHash: doc.revokedAtHeadHash as string,
        rosterVersion: doc.rosterVersion as number,
      },
    };
  });
}

/** Whole seconds, UTC, `Z`: the protocol's timestamp layout. */
export function revocationTimestamp(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * The document to sign: the template's seven fields, with `issuedAt` set to `at`. Nothing else is
 * carried over, so the signed bytes are exactly the protocol's document.
 */
export function revocationDocument(template: RevocationTemplate, at: Date): JsonObject {
  const doc = template.document;
  return {
    type: doc.type,
    userId: doc.userId,
    keyId: doc.keyId,
    revokedAtChainSeq: doc.revokedAtChainSeq,
    revokedAtHeadHash: doc.revokedAtHeadHash,
    rosterVersion: doc.rosterVersion,
    issuedAt: revocationTimestamp(at),
  };
}

export const REVOCATION_FIELDS = TEMPLATE_FIELDS;

/**
 * What a person reads when Connect refuses a revocation. Codes not listed here keep Connect's own
 * message. One line each, Traditional Chinese.
 */
const REVOCATION_MESSAGES: Record<string, string> = {
  revocation_documents_required: "撤銷需要簽署確認，請重新開始。",
  revocation_document_invalid: "簽署內容不正確，沒有任何變更。",
  revocation_document_unexpected: "簽署內容和要撤銷的金鑰不一致，沒有任何變更。",
  revocation_document_duplicate: "同一把金鑰有重複的簽署，沒有任何變更。",
  revocation_documents_incomplete: "有金鑰缺少簽署，沒有任何變更。",
  revocation_position_mismatch: "簽署位置已經變動，請重新開始。",
  issued_at_not_recent: "簽署已過期，請重新開始。",
};

export function revocationMessage(code: string | undefined): string | undefined {
  return code ? REVOCATION_MESSAGES[code] : undefined;
}
