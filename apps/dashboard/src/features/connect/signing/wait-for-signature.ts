import type { SigningRequest } from "../session/signer";

/** One read at a time. Even a response already queued when the sheet closes is discarded. */
export function waitForSignature(
  read: (signal: AbortSignal) => Promise<SigningRequest>,
  expiresAt: string,
  settle: (request: SigningRequest | null) => void,
  intervalMs = 2_000,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  const stop = () => {
    clearTimeout(timer);
    clearTimeout(deadline);
    controller.abort();
  };
  const finish = (request: SigningRequest | null) => {
    if (signal.aborted) return;
    stop();
    settle(request);
  };
  const expiry = Date.parse(expiresAt);
  const deadline = setTimeout(() => finish(null), Math.max(0, expiry - Date.now()));
  const poll = async () => {
    const result = await read(signal).catch(() => null);
    if (signal.aborted) return;
    if (Date.now() >= expiry) return finish(null);
    if (result && result.status !== "PENDING") return finish(result);
    timer = setTimeout(poll, intervalMs);
  };
  timer = setTimeout(poll, intervalMs);
  return stop;
}
