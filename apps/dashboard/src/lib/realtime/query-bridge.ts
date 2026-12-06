import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { EventStream } from "./event-stream";
import type { EventKind } from "./kinds";

/**
 * Which cached queries each kind of event makes stale. Events say only what changed; the pages
 * showing it refetch through the normal API (and inactive queries refetch when next shown).
 * `signin-approval` is left to its own subscriber.
 */
export const topicKeys: Partial<Record<EventKind, readonly QueryKey[]>> = {
  notifications: [["notifications"]],
  announcements: [["announcements"]],
  attention: [["attention"]],
  // 設定這台裝置 reads the notification settings.
  setup: [["notifications", "settings"]],
  // 接收登入請求 changed on some device: 登入裝置 and this device's own switch.
  sessions: [
    ["account", "sessions"],
    ["account", "device-approval"],
  ],
};

/**
 * Feeds the stream into React Query: each event invalidates its kind's queries; a resync or a
 * reconnect (events may have been missed in between) invalidates every bridged query. Returns
 * the function that disconnects it.
 */
export function bridgeQueries(stream: EventStream, queryClient: QueryClient): () => void {
  const invalidate = (keys: readonly QueryKey[]) => {
    for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey });
  };
  const all = () => invalidate(Object.values(topicKeys).flat());
  const offs = Object.entries(topicKeys).map(([kind, keys]) =>
    stream.subscribe(kind as EventKind, () => invalidate(keys)),
  );
  offs.push(stream.subscribe("resync", all));
  offs.push(
    stream.onStatus((connected, reconnected) => {
      if (connected && reconnected) all();
    }),
  );
  return () => {
    for (const off of offs) off();
  };
}
