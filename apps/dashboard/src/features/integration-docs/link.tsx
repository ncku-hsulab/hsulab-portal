import type { MouseEvent } from "react";

export const GATEWAY_DOCS_PATH = "/docs/gateway";

/** Opens 應用整合 in place (the shell follows popstate); a modified click opens a new tab. */
export function openGatewayDocs(event?: MouseEvent<HTMLElement>) {
  if (
    event &&
    (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
  )
    return;
  event?.preventDefault();
  window.history.pushState(null, "", GATEWAY_DOCS_PATH);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
