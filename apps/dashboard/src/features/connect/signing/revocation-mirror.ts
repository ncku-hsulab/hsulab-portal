import { request } from "@/api/client";
import type { Envelope } from "./ceremony";

/**
 * The second delivery path for signed revocations (review E-1). Once HsuLab Connect has accepted the signed
 * `hsulab.key-revocation/1` documents, the same documents go to Portal (POST /me/key-revocations), which
 * stores them in its own copy of the revocations. Quiet by design: a failed post shows nothing. It is retried
 * a few times, later, and then dropped; Connect's own push carries the same revocations to Portal, so the
 * copy catches up either way.
 */

const RETRY_DELAYS_MS = [10_000, 60_000, 300_000] as const;

export async function postKeyRevocations(documents: readonly Envelope[]): Promise<void> {
  await request("/me/key-revocations", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body: JSON.stringify({ documents }),
  });
}

/** Mirrors the documents in the background; never throws and never waits for the post. */
export function mirrorRevocationsToPortal(documents: readonly Envelope[]): void {
  void attempt(documents, RETRY_DELAYS_MS);
}

async function attempt(documents: readonly Envelope[], delays: readonly number[]): Promise<void> {
  try {
    await postKeyRevocations(documents);
  } catch {
    const [delay, ...later] = delays;
    if (delay !== undefined) window.setTimeout(() => void attempt(documents, later), delay);
  }
}
