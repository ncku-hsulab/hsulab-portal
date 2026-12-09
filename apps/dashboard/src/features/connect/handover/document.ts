import { errorMessage } from "@/lib/errors";
import { isConnectError } from "../api/request";
import type { AuthorityChange } from "../api/types";
import { fromBase64Url, sha256, toBase64Url } from "../signing/bytes";
import { policyTime, SigningError, type SigningInput } from "../signing/document";
import type { Review } from "../signing/describe";
import { isObject, parseStrict, type JsonObject } from "@/lib/connect-jcs";

/**
 * The browser's part of a change of authority (PROTOCOL.md 12.1b). Connect stores offers and the
 * final version; the browser builds the acceptance a new owner signs and checks the final
 * version it is asked to sign. Pure, so the rules can be tested without the network.
 */

export const AUTHORITY_ACCEPT_TYPE = "hsulab.machine-authority-accept/1";

/**
 * The acceptance the target signs: exactly the fields `AuthorityAccept` carries, with the offer's
 * own hash so the new owner accepts the contents shown to them and nothing else.
 */
export function acceptanceDocument(
  change: Pick<AuthorityChange, "machineId" | "version" | "prevHash" | "offerHash">,
  targetUserId: string,
  now = new Date(),
): JsonObject {
  return {
    type: AUTHORITY_ACCEPT_TYPE,
    machineId: change.machineId,
    version: change.version,
    prevHash: change.prevHash,
    offerHash: change.offerHash,
    ownerUserId: targetUserId,
    acceptedAt: policyTime(now),
  };
}

/**
 * The signing input for the final version a current signer submits. The bytes are the server's
 * `payload` exactly; the challenge is recomputed here and must equal the server's, so a changed
 * document is refused before any Passkey prompt.
 */
export async function finalVersionInput(
  payload: string,
  challenge: string | undefined,
): Promise<SigningInput> {
  const bytes = fromBase64Url(payload);
  const document = parseStrict(new TextDecoder().decode(bytes));
  if (!isObject(document))
    throw new SigningError("document_invalid", "移交的內容不是有效的機器設定，沒有任何變更。");
  const digest = await sha256(bytes);
  const digestText = toBase64Url(digest);
  if (challenge !== undefined && challenge !== digestText)
    throw new SigningError("document_invalid", "移交的內容與伺服器記錄不符，沒有任何變更。");
  return { document, payload, challenge: digestText, challengeBytes: digest };
}

/** The target that a change names, in the words the page shows. */
export function targetLabel(change: Pick<AuthorityChange, "target">): string {
  if (change.target.type === "lab") return "實驗室";
  return change.target.username ? `@${change.target.username}` : "成員";
}

/** The review under the ceremony: one sentence, the facts, and the consequence for the old owner. */
export function handoverReview(input: {
  sentence: string;
  rows: { label: string; value: string }[];
  previousOwner: "keep" | "remove";
  version: number;
}): Review {
  const keep =
    input.previousOwner === "keep"
      ? "原擁有者保留為成員，維持目前的存取與 SSH 帳號。"
      : "原擁有者的所有分享與 SSH 帳號會被移除。";
  return {
    sentence: [{ text: input.sentence, strong: true }],
    note: keep,
    rows: input.rows,
    also: [],
    risks: [],
    from: input.version - 1,
    to: input.version,
  };
}

/** The Connect error codes a handover can meet, in the words the person sees (never the raw code). */
const handoverFailures: Record<string, string> = {
  authority_change_pending: "這台機器已有一個進行中的移交，請先取消或完成它。",
  authority_change_stale: "機器的設定已變更，這次移交已失效。請取消後重新移交。",
  authority_not_accepted: "對方還沒有接受，不能完成移交。",
  authority_invalid: "這次移交的內容不符合規則，沒有任何變更。",
  not_a_signer: "你沒有移交這台機器的權限。",
  policy_version_conflict: "機器的設定剛被更新。請回到機器頁重新檢視後再簽署。",
};

/** The message for a failed handover step; unknown codes fall back to the caller's sentence. */
export function handoverFailure(failure: unknown, fallback: string): string {
  if (isConnectError(failure) && failure.code && handoverFailures[failure.code])
    return handoverFailures[failure.code];
  return errorMessage(failure, fallback);
}
