import { awaitAccountRemoval, getDeviceChain, submitAccountRemoval } from "../api/client";
import type { AccountRemovalStatus, MachineDetail } from "../api/types";
import { chainPasskeys, chainProofs, type Envelope } from "../signing/ceremony";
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
    const [input, passkeys, chainsFor] = await Promise.all([
      signingInput(document),
      chainPasskeys(chain.keys),
      chainProofs(chain.keys),
    ]);
    return { input, chain: passkeys, chainsFor, review: review(usernames) };
  };
}

export type RemovalOutcome =
  | { state: "done" }
  | { state: "queued"; expiresAt: string }
  | { state: "failed"; code: string | null };

/**
 * Queues the signed removal and, while the machine is online, waits for the daemon's result
 * (about 20 s at most). An offline machine gets it on its next connection, within 24 h.
 */
export async function runRemoval(machineId: string, envelope: Envelope): Promise<RemovalOutcome> {
  const accepted = await submitAccountRemoval(machineId, envelope);
  if (!accepted.online) return { state: "queued", expiresAt: accepted.expiresAt };
  const status: AccountRemovalStatus = await awaitAccountRemoval(machineId, accepted.removalId);
  if (status.status === "succeeded") return { state: "done" };
  if (status.status === "queued") return { state: "queued", expiresAt: status.expiresAt };
  return { state: "failed", code: status.status === "expired" ? "expired" : status.errorCode };
}

/** 「刪除失敗（code）」 in words people can act on. */
export function removalFailure(code: string | null): string {
  if (code === "expired") return "機器 24 小時內沒有連線，刪除已取消。";
  if (code === "removal_replayed") return "這份刪除已經執行過。";
  if (code === "signer_not_in_previous_set") return "機器不接受這把簽名裝置。";
  return `機器沒有刪除帳號${code ? `（${code}）` : ""}。`;
}
