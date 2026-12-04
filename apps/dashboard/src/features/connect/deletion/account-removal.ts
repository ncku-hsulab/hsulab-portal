import { awaitAccountRemoval, getDeviceChain, submitAccountRemoval } from "../api/client";
import { sessionFor } from "../session/daemon-gate";
import type { AccountRemovalStatus, MachineDetail } from "../api/types";
import { chainPasskeys, ownerChainProof, type Envelope } from "../signing/ceremony";
import { accountRemovalDocument, signingInput } from "../signing/document";
import type { Review } from "../signing/describe";
import type { Prepared } from "../signing/use-signing";

/**
 * Deleting local accounts and home directories destroys data, so it is a signed
 * `hsulab.account-removal/1` (design §1). The dashboard writes the document itself with a fresh
 * single-use `removalId`; the daemon verifies it against its signed policy before it deletes.
 */
export function removalPreparer(
  machine: Pick<MachineDetail, "id" | "name">,
  usernames: string[],
  review: (usernames: string[]) => Review,
): () => Promise<Prepared> {
  return async () => {
    const chain = await getDeviceChain();
    const document = accountRemovalDocument(
      machine.id,
      usernames.map((username) => ({ username, removeHome: true })),
    );
    const [input, passkeys, chains] = await Promise.all([
      signingInput(document),
      chainPasskeys(chain.keys),
      ownerChainProof(chain),
    ]);
    return {
      input,
      chain: passkeys,
      chains,
      review: review(usernames),
      // Removing accounts reduces access: this browser's key may sign it (PROTOCOL.md 12.3).
      session: await sessionFor([machine.id], { highRisk: false }),
      documentKind: "account-removal",
      machineId: machine.id,
    };
  };
}

export type RemovalOutcome =
  | { state: "done"; removalId: string }
  | { state: "queued"; removalId: string; expiresAt: string }
  | { state: "failed"; removalId: string; code: string | null };

/**
 * Queues the signed removal and, while the machine is online, waits for the daemon's result
 * (about 20 s at most). An offline machine gets it on its next connection, within 24 h.
 */
export async function runRemoval(machineId: string, envelope: Envelope): Promise<RemovalOutcome> {
  const accepted = await submitAccountRemoval(machineId, envelope);
  const removalId = accepted.removalId;
  if (!accepted.online) return { state: "queued", removalId, expiresAt: accepted.expiresAt };
  const status: AccountRemovalStatus = await awaitAccountRemoval(machineId, removalId);
  if (status.status === "succeeded") return { state: "done", removalId };
  if (status.status === "queued")
    return { state: "queued", removalId, expiresAt: status.expiresAt };
  return {
    state: "failed",
    removalId,
    code: status.status === "expired" ? "expired" : status.errorCode,
  };
}

/** 「刪除失敗（code）」 in words people can act on. */
export function removalFailure(code: string | null): string {
  if (code === "expired") return "機器 24 小時內沒有連線，刪除已取消。";
  if (code === "removal_replayed") return "這份刪除已經執行過。";
  if (code === "signer_not_in_previous_set") return "機器不接受這個裝置的簽署。";
  return `機器沒有刪除帳號${code ? `（${code}）` : ""}。`;
}
