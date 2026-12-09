import { useEffect, useState } from "react";
import { followApplied, type Applied } from "../api/client";

/**
 * After this long without the daemon's report, the result says it is fine to leave. A healthy
 * machine reports within about a second (Connect PROTOCOL.md 12.27).
 */
export const SLOW_APPLY_MS = 5_000;

/**
 * A signed version as the result screen shows it: a "sent" one is followed until the machine
 * reports it (已生效) or goes offline (上線後生效). `slow` turns on after 5 s of waiting.
 */
export function useLiveApplied(initial: Applied | void) {
  const [applied, setApplied] = useState(initial);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- a new result starts over
    setApplied(initial);
    setSlow(false);
    if (!initial || initial.applied !== "sent") return;
    const stop = new AbortController();
    const timer = window.setTimeout(() => setSlow(true), SLOW_APPLY_MS);
    void followApplied(initial, { signal: stop.signal }).then((next) => {
      if (stop.signal.aborted) return;
      window.clearTimeout(timer);
      setApplied(next);
      if (next.applied !== "sent") setSlow(false);
    });
    return () => {
      stop.abort();
      window.clearTimeout(timer);
    };
  }, [initial]);
  return { applied, slow: slow && applied?.applied === "sent" };
}
