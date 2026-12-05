import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { eventStream } from "./event-stream";
import type { EventHandler, EventKind } from "./kinds";
import { bridgeQueries } from "./query-bridge";

/**
 * Opens the tab's stream while signed in and feeds it into React Query. Mount once, in the
 * signed-in shell.
 */
export function useEventStream(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const unbridge = bridgeQueries(eventStream, queryClient);
    eventStream.start();
    return () => {
      unbridge();
      eventStream.stop();
    };
  }, [queryClient]);
}

/** Calls `handler` for each event of `kind` while mounted (the latest handler, no re-subscribe). */
export function useRealtimeEvent<K extends EventKind>(kind: K, handler: EventHandler<K>): void {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => eventStream.subscribe(kind, (data, meta) => latest.current(data, meta)), [kind]);
}

/** Whether the stream is up; while it is down, pages fall back to slow polling. */
export function useEventStreamConnected(): boolean {
  return useSyncExternalStore(
    (onChange) => eventStream.onStatus(() => onChange()),
    () => eventStream.connected,
    () => false,
  );
}
