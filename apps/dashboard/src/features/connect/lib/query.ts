import { useQueries, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useEffect } from "react";
import { errorMessage } from "@/lib/errors";
import { useEventStreamConnected } from "@/lib/realtime/use-realtime-event";
import { isConnectError } from "../api/request";
import { realtimeSince, retainConnectRealtime } from "./realtime";

export type ConnectResource<T> =
  | { status: "loading" }
  | { status: "ready"; value: T; refreshing: boolean }
  | {
      status: "error";
      message: string;
      unreachable: boolean;
      httpStatus?: number;
      /** Connect's problem code (`no_signer_chain`, …), to map states rather than show text. */
      code?: string;
    };

/** While the realtime stream is down, Connect pages read again this often. */
export const STREAM_DOWN_REFRESH_MS = 30_000;

/**
 * A Connect read in Portal's session cache. Errors keep their Connect meaning (unreachable,
 * 404, 403) instead of going through Portal's sign-out rules.
 *
 * Machine state arrives over the realtime stream (lib/realtime.ts), so reads do not poll:
 * `fallbackMs` polls only while the stream is down, `refreshMs` always (a ceremony waiting on
 * something the stream does not carry).
 */
export function useConnect<T>(
  key: QueryKey,
  load: (signal: AbortSignal) => Promise<T>,
  options: { enabled?: boolean; refreshMs?: number; fallbackMs?: number } = {},
): [ConnectResource<T>, () => void] {
  const client = useQueryClient();
  useEffect(() => retainConnectRealtime(client), [client]);
  const streaming = useEventStreamConnected();
  const query = useQuery({
    queryKey: ["connect", ...key],
    queryFn: ({ signal }) => load(signal),
    enabled: options.enabled ?? true,
    retry: (attempt, error) => attempt < 1 && isConnectError(error) && error.unreachable,
    refetchInterval: options.refreshMs ?? (streaming ? false : options.fallbackMs),
    refetchIntervalInBackground: false,
  });
  const resource: ConnectResource<T> =
    query.data !== undefined
      ? { status: "ready", value: query.data, refreshing: query.isFetching }
      : query.isError
        ? {
            status: "error",
            message: errorMessage(query.error, "資料暫時無法載入。"),
            unreachable: isConnectError(query.error) && query.error.unreachable,
            httpStatus: isConnectError(query.error) ? query.error.httpStatus : undefined,
            code: isConnectError(query.error) ? query.error.code : undefined,
          }
        : { status: "loading" };
  return [resource, () => void query.refetch()];
}

/** While the stream is down, many reads together are made again this often. */
export const MANY_REFRESH_MS = 5 * 60_000;

/**
 * How a read that is one of many is kept: the stream says which one changed (or that something was
 * missed), so coming back to the window reads none of them again. What was read before anyone
 * listened ages as usual.
 */
export const oneOfMany = (streaming: boolean, listeningSince = realtimeSince) => ({
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  refetchIntervalInBackground: false,
  refetchInterval: streaming ? (false as const) : MANY_REFRESH_MS,
  staleTime: ({ state }: { state: { dataUpdatedAt: number } }) => {
    const since = listeningSince();
    return streaming && since !== null && state.dataUpdatedAt >= since ? Infinity : 30_000;
  },
});

/**
 * Several Connect reads of one kind, each in the cache under its own key. `pending` until every one
 * answered once; one that failed is left out.
 */
export function useConnectAll<T>(
  reads: readonly { key: QueryKey; load: (signal: AbortSignal) => Promise<T> }[],
): { values: T[]; pending: boolean } {
  const streaming = useEventStreamConnected();
  return useQueries({
    queries: reads.map(({ key, load }) => ({
      queryKey: ["connect", ...key],
      queryFn: ({ signal }: { signal: AbortSignal }) => load(signal),
      ...oneOfMany(streaming),
    })),
    combine: collect,
  });
}
const collect = <T>(results: { data: T | undefined; isPending: boolean }[]) => ({
  values: results.flatMap((result) => (result.data === undefined ? [] : [result.data])),
  pending: results.some((result) => result.isPending),
});

/** Re-read every Connect query (after a change). */
export function useConnectRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ["connect"] });
}
