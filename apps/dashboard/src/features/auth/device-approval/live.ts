import { openApprovalRequests } from "./api";

/**
 * Live events for pages that have Portal open, behind one small interface. The shared
 * `/api/v1/events` stream (branch shared-rate-limit) will back `subscribe`:
 * `eventStream.subscribe("signin-approval", (data) => handler(data))`, with this poll running
 * only while `eventStream.connected` is false, and a `resync` event re-reading the open
 * requests. Until it lands, the poll runs every 3 s while the page is visible (it also renews
 * this device's presence) and the service worker's messages wake it at once on a push.
 */

export type LiveEvent = { type: "request" | "closed"; id: string };
type Handler = (event: LiveEvent) => void;

const POLL_MS = 3_000;
export const REQUEST_MESSAGE = "hsulab:sign-in-request";
export const CLOSED_MESSAGE = "hsulab:sign-in-closed";

export function subscribe(kind: "signin-approval", handler: Handler): () => void {
  if (kind !== "signin-approval") return () => undefined;
  let known = new Set<string>();
  let timer: number | undefined;
  let stopped = false;
  let controller: AbortController | null = null;

  async function poll() {
    window.clearTimeout(timer);
    if (stopped || document.visibilityState !== "visible") return;
    controller?.abort();
    controller = new AbortController();
    try {
      const open = new Set((await openApprovalRequests(controller.signal)).map((item) => item.id));
      for (const id of open) if (!known.has(id)) handler({ type: "request", id });
      for (const id of known) if (!open.has(id)) handler({ type: "closed", id });
      known = open;
    } catch {
      // Offline or signed out: the next round tries again.
    }
    if (!stopped) timer = window.setTimeout(() => void poll(), POLL_MS);
  }

  const onVisibility = () => void poll();
  const onMessage = (event: MessageEvent<unknown>) => {
    const data = event.data;
    if (typeof data !== "object" || data === null || !("type" in data) || !("id" in data)) return;
    if (typeof data.id !== "string") return;
    if (data.type === REQUEST_MESSAGE) {
      known.add(data.id);
      handler({ type: "request", id: data.id });
    } else if (data.type === CLOSED_MESSAGE) {
      known.delete(data.id);
      handler({ type: "closed", id: data.id });
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  navigator.serviceWorker?.addEventListener("message", onMessage);
  void poll();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    controller?.abort();
    document.removeEventListener("visibilitychange", onVisibility);
    navigator.serviceWorker?.removeEventListener("message", onMessage);
  };
}
