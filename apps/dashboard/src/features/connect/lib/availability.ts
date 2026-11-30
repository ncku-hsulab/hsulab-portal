import { useSyncExternalStore } from "react";
import { CONNECT_ORIGIN } from "../api/token";

/*
 * Whether HsuLab Connect answers, for the places outside the section that should not appear while
 * it does not: the nav entry and 帳號安全 › 簽名裝置 (user decision, 2026-11-30: production is in
 * unannounced internal testing, so members never see an "unavailable" section). /connect/** itself
 * keeps its own unavailable state for direct visits.
 *
 * One unauthenticated request per app lifetime. Connect has no health route, so the probe is
 * `GET /api/v1/machines` without a token: any answer below 500 (the expected 401 included) means
 * Connect is up; a network error, a timeout or a 5xx means it is not. No token exchange happens,
 * so a down Connect costs Portal nothing. A positive answer is kept for the browser session, so
 * later loads show the entry at once; a negative one only until the app reloads.
 */

export type Availability = "unknown" | "up" | "down";

const STORAGE_KEY = "hsulab:connect-available";
const TIMEOUT_MS = 5_000;

export async function probeConnect(
  fetcher: typeof fetch = fetch,
  origin: string = CONNECT_ORIGIN,
): Promise<boolean> {
  try {
    const response = await fetcher(`${origin}/api/v1/machines`, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.status < 500;
  } catch {
    return false;
  }
}

function remembered(): boolean {
  try {
    return sessionStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function remember() {
  try {
    sessionStorage.setItem(STORAGE_KEY, "1");
  } catch {
    // Private mode or blocked storage: the in-memory answer still holds for this load.
  }
}

/** The app-lifetime store; `createAvailability` is exported for tests. */
export function createAvailability(probe: () => Promise<boolean> = () => probeConnect()) {
  let state: Availability = "unknown";
  let started = false;
  const listeners = new Set<() => void>();
  const set = (next: Availability) => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const start = () => {
    if (started) return;
    started = true;
    if (remembered()) {
      state = "up";
      return;
    }
    void probe().then((up) => {
      if (up) remember();
      set(up ? "up" : "down");
    });
  };
  return {
    get: () => {
      start();
      return state;
    },
    subscribe: (listener: () => void) => {
      start();
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

const store = createAvailability();

/** "up" once Connect has answered in this app (or browser session); "unknown" or "down" otherwise. */
export function useConnectAvailability(): Availability {
  return useSyncExternalStore(store.subscribe, store.get, () => "unknown");
}
