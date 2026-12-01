import { useEffect, useState } from "react";
import { LOCATION_CHANGED } from "@/app/routes";

/**
 * A list's search, filters and sort in the URL query (docs/CONSOLE-IA.md §3.4), so a view can
 * be shared and survives back. Values equal to the defaults are left out of the URL.
 */
export type ListQuery = Record<string, string>;

export function readListQuery<T extends ListQuery>(search: string, defaults: T): T {
  const params = new URLSearchParams(search);
  const state = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof T & string)[]) {
    const value = params.get(key);
    if (value !== null) state[key] = value as T[typeof key];
  }
  return state;
}

/** The query string for a state: other parameters kept, defaults dropped. */
export function writeListQuery<T extends ListQuery>(search: string, state: T, defaults: T): string {
  const params = new URLSearchParams(search);
  for (const key of Object.keys(defaults)) {
    const value = state[key];
    if (value === undefined || value === defaults[key]) params.delete(key);
    else params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * `[state, update]`: `update({ q: "gpu" })` replaces the history entry (typing does not stack
 * up back presses). `defaults` must be stable (module-level).
 */
export function useListQuery<T extends ListQuery>(defaults: T): [T, (patch: Partial<T>) => void] {
  const [state, setState] = useState(() => readListQuery(window.location.search, defaults));
  useEffect(() => {
    const sync = () => setState(readListQuery(window.location.search, defaults));
    window.addEventListener("popstate", sync);
    window.addEventListener(LOCATION_CHANGED, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(LOCATION_CHANGED, sync);
    };
  }, [defaults]);
  const update = (patch: Partial<T>) => {
    const next = { ...state, ...patch };
    const query = writeListQuery(window.location.search, next, defaults);
    window.history.replaceState(window.history.state, "", window.location.pathname + query);
    setState(next);
  };
  return [state, update];
}
