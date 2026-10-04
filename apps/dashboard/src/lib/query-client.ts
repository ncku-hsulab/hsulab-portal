import { QueryCache, QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

export const SESSION_EXPIRED = "hsulab:session-expired";

function status(error: unknown): number | undefined {
  return typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : undefined;
}

/** Private, memory-only data for the current signed-in browser session. */
export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError(error, query) {
      const httpStatus = status(error);
      if (httpStatus === 401) {
        queryClient.clear();
        window.dispatchEvent(new Event(SESSION_EXPIRED));
      } else if (query.state.data !== undefined && httpStatus !== 403) {
        toast.error("更新暫時失敗，仍顯示上次取得的資料。請稍後重新整理。", {
          id: "background-refresh-failed",
        });
      }
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      retry: (attempt, error) =>
        attempt < 1 && (status(error) === 0 || (status(error) ?? 0) >= 500),
    },
  },
});
