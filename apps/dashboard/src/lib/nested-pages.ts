import { useEffect, useState } from "react";
import { LOCATION_CHANGED, PATH_CHANGED } from "@/app/routes";
import { scrollContentTo } from "@/lib/scroll-root";

/**
 * A section's own sub-pages in the URL (e.g. /admin/routes/r/<id>/access): follows browser
 * back/forward and the app's navigation. `go` pushes a page, `replace` swaps the current one
 * (after creating or deleting), `back` returns to the parent through history when we came from
 * it. `parse` and `toPath` must be stable (module-level) functions.
 */
export function useNestedPages<V>(parse: (pathname: string) => V, toPath: (view: V) => string) {
  const [view, setView] = useState<V>(() => parse(window.location.pathname));
  useEffect(() => {
    const sync = () => setView(parse(window.location.pathname));
    window.addEventListener("popstate", sync);
    window.addEventListener(LOCATION_CHANGED, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(LOCATION_CHANGED, sync);
    };
  }, [parse]);
  const move = (next: V, replace: boolean) => {
    const path = toPath(next);
    // Entries pushed here know the previous entry is a page of this section.
    // Paths may carry a query (e.g. a chosen period), which is part of the page.
    if (window.location.pathname + window.location.search !== path)
      window.history[replace ? "replaceState" : "pushState"](
        { inSection: !replace || Boolean(window.history.state?.inSection) },
        "",
        path,
      );
    setView(next);
    window.dispatchEvent(new Event(PATH_CHANGED));
    scrollContentTo(0);
  };
  return {
    view,
    go: (next: V) => move(next, false),
    replace: (next: V) => move(next, true),
    back: (parent: V) => {
      if (window.history.state?.inSection) window.history.back();
      else move(parent, true);
    },
  };
}
