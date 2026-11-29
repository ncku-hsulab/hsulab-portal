import { BookOpen } from "lucide-react";
import type { MouseEvent } from "react";
import { Button } from "@/components/ui/button";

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

/** The 應用整合 link in 應用路由's header. */
export function GatewayDocsButton() {
  return (
    <Button asChild variant="ghost" className="rounded-full">
      <a href={GATEWAY_DOCS_PATH} onClick={openGatewayDocs} aria-label="應用整合">
        <BookOpen />
        <span className="hidden sm:inline">應用整合</span>
      </a>
    </Button>
  );
}
