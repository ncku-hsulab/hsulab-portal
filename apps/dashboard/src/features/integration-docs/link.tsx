import { BookOpen, Ellipsis } from "lucide-react";
import type { MouseEvent } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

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

/** 應用路由's ⋯ menu: 應用整合 as its item, so the header keeps one icon and 新增. */
export function RoutesMoreMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="應用路由選項"
        className="grid size-10 place-items-center rounded-full text-link hover:bg-muted data-[state=open]:bg-muted"
      >
        <Ellipsis className="size-5" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem asChild>
          <a href={GATEWAY_DOCS_PATH} onClick={openGatewayDocs}>
            <BookOpen aria-hidden />
            應用整合
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
