import { useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import { errorMessage } from "@/lib/errors";

type Resource<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "error"; message: string; httpStatus?: number };

export function useResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
): [Resource<T>, () => void] {
  const [resource, setResource] = useState<Resource<T>>({ status: "loading" });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setResource({ status: "ready", value });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResource({
            status: "error",
            message: errorMessage(error, "資料暫時無法載入。"),
            httpStatus: error instanceof ApiError ? error.status : undefined,
          });
        }
      });
    return () => controller.abort();
  }, [load, revision]);

  return [
    resource,
    () => {
      setResource({ status: "loading" });
      setRevision((current) => current + 1);
    },
  ];
}
