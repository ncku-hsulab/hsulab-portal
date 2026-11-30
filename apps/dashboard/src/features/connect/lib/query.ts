import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { errorMessage } from "@/lib/errors";
import { isConnectError } from "../api/request";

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

/**
 * A Connect read in Portal's session cache. Errors keep their Connect meaning (unreachable,
 * 404, 403) instead of going through Portal's sign-out rules.
 */
export function useConnect<T>(
  key: QueryKey,
  load: (signal: AbortSignal) => Promise<T>,
  options: { enabled?: boolean; refreshMs?: number } = {},
): [ConnectResource<T>, () => void] {
  const query = useQuery({
    queryKey: ["connect", ...key],
    queryFn: ({ signal }) => load(signal),
    enabled: options.enabled ?? true,
    retry: (attempt, error) => attempt < 1 && isConnectError(error) && error.unreachable,
    refetchInterval: options.refreshMs,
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

/** Re-read every Connect query (after a change). */
export function useConnectRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ["connect"] });
}
