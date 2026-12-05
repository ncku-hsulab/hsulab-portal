import { eventStream } from "@/lib/realtime/event-stream";
import { openApprovalRequests } from "./api";

/**
 * Live sign-in requests for a page that has Portal open. The shared `/api/v1/events` stream
 * carries them; while it is down this polls the open requests every 3 s (visible pages only),
 * and after a reconnect or a `resync` it reads them once, since an event may have been missed.
 * The service worker's messages wake it at once when a push arrives.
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

  const seen = (event: LiveEvent) => {
    if (event.type === "request") {
      if (known.has(event.id)) return;
      known.add(event.id);
    } else known.delete(event.id);
    handler(event);
  };

  /** Reads the open requests once and reports what changed. */
  async function reread() {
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
  }

  /** The fallback: polls only while the stream is down. */
  async function poll() {
    window.clearTimeout(timer);
    if (stopped || eventStream.connected) return;
    await reread();
    if (!stopped && !eventStream.connected) timer = window.setTimeout(() => void poll(), POLL_MS);
  }

  const offEvents = eventStream.subscribe("signin-approval", (data) => seen(data));
  const offResync = eventStream.subscribe("resync", () => void reread());
  const offStatus = eventStream.onStatus((connected, reconnected) => {
    if (!connected) void poll();
    else {
      window.clearTimeout(timer);
      if (reconnected) void reread();
    }
  });
  const onVisibility = () => void (eventStream.connected ? undefined : poll());
  const onMessage = (event: MessageEvent<unknown>) => {
    const data = event.data;
    if (typeof data !== "object" || data === null || !("type" in data) || !("id" in data)) return;
    if (typeof data.id !== "string") return;
    if (data.type === REQUEST_MESSAGE) seen({ type: "request", id: data.id });
    else if (data.type === CLOSED_MESSAGE) seen({ type: "closed", id: data.id });
  };
  document.addEventListener("visibilitychange", onVisibility);
  navigator.serviceWorker?.addEventListener("message", onMessage);
  // A request may already be waiting when the page opens.
  void (eventStream.connected ? reread() : poll());
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    controller?.abort();
    offEvents();
    offResync();
    offStatus();
    document.removeEventListener("visibilitychange", onVisibility);
    navigator.serviceWorker?.removeEventListener("message", onMessage);
  };
}
