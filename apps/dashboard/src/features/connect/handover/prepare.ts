import { getDeviceChain, listDeviceKeys } from "../api/client";
import type { AuthorityChange } from "../api/types";
import { chainPasskeys, ownerChainProof } from "../signing/ceremony";
import { SigningError, signingInput } from "../signing/document";
import type { Prepared } from "../signing/use-signing";
import { acceptanceDocument, finalVersionInput, handoverReview, targetLabel } from "./document";

const previousOwnerLabel = { keep: "保留為成員", remove: "移除存取" } as const;

/**
 * The target accepts the offer (PROTOCOL.md 12.1b): its own Passkey signs the acceptance, with
 * its chain as proof. Never the session key: a change of authority is high risk.
 */
export function acceptPreparer(machineName: string, change: AuthorityChange, targetUserId: string) {
  return async (): Promise<Prepared> => {
    const [chain, keys] = await Promise.all([getDeviceChain(), listDeviceKeys()]);
    const input = await signingInput(acceptanceDocument(change, targetUserId));
    return {
      input,
      review: handoverReview({
        sentence: `接受 ${machineName} 的擁有權`,
        rows: [
          { label: "機器", value: machineName },
          { label: "原擁有者", value: previousOwnerLabel[change.previousOwner] },
        ],
        previousOwner: change.previousOwner,
        version: change.version,
      }),
      chain: await chainPasskeys(keys),
      chains: await ownerChainProof(chain),
    };
  };
}

/**
 * A current signer completes the change: the server's final version, byte for byte, signed with
 * one Passkey of the signer's chain. The version carries the acceptance (for a user target).
 */
export function completePreparer(machineName: string, change: AuthorityChange) {
  return async (): Promise<Prepared> => {
    if (change.payload === null)
      throw new SigningError("document_missing", "伺服器沒有提供移交的內容，沒有任何變更。");
    const [input, keys] = await Promise.all([
      finalVersionInput(change.payload, change.challenge),
      listDeviceKeys(),
    ]);
    return {
      input,
      review: handoverReview({
        sentence: `把 ${machineName} 移交給 ${targetLabel(change)}`,
        rows: [
          { label: "新擁有者", value: targetLabel(change) },
          { label: "原擁有者", value: previousOwnerLabel[change.previousOwner] },
        ],
        previousOwner: change.previousOwner,
        version: change.version,
      }),
      chain: await chainPasskeys(keys),
    };
  };
}
