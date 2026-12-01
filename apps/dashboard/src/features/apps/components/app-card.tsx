import { ArrowUpRight, ChevronDown, Star } from "lucide-react";
import { useId } from "react";
import type { DirectoryApp } from "@/api/contract";
import { StatusBadge } from "@/components/status-badge";
import { ApplicationIcon } from "@/components/application-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const kindNames: Record<DirectoryApp["type"], string> = {
  OIDC: "OIDC",
  SAML: "SAML",
  FORWARD_AUTH: "前置驗證",
  BOOKMARK: "外部連結",
};

const hostOf = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
};

/**
 * A normal new-tab link, with a separate keyboard-accessible favorite button. Apps with more
 * addresses (區網, 外部網址, …) get a small menu next to the star.
 */
export function AppCard({
  app,
  saving,
  onFavorite,
  onOpen,
}: {
  app: DirectoryApp;
  saving: boolean;
  onFavorite: () => void;
  onOpen: () => void;
}) {
  const noteId = useId();
  const hasLinks = app.links.length > 0;
  return (
    <div className="flex flex-col">
      <div className="relative flex-1">
        <a
          href={app.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`開啟${app.name}（新分頁）`}
          aria-describedby={app.maintenance ? noteId : undefined}
          onClick={onOpen}
          onAuxClick={(event) => {
            if (event.button === 1) onOpen();
          }}
          className={`group flex h-full min-h-20 items-center gap-3.5 rounded-xl bg-card p-4 shadow-[0_1px_0_rgb(0_0_0/0.04)] transition-[background-color,box-shadow] hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none ${hasLinks ? "pr-[5.5rem]" : "pr-14"} ${app.maintenance ? "rounded-b-none" : ""}`}
        >
          <ApplicationIcon app={app} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{app.name}</span>
            <span className="block truncate text-[13px] text-muted-foreground">
              {app.description || kindNames[app.type]}
            </span>
          </span>
          {!hasLinks && (
            <ArrowUpRight
              className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
              aria-hidden
            />
          )}
        </a>
        {hasLinks && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${app.name}的其他連結`}
              className="absolute top-1/2 right-11 grid size-9 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:bg-muted data-[state=open]:text-foreground"
            >
              <ChevronDown className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-64 max-w-[calc(100vw-2rem)] rounded-xl border-0 p-1.5 shadow-lg"
            >
              <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
                {app.name}
              </DropdownMenuLabel>
              {app.links.map((link) => (
                <DropdownMenuItem key={link.id} asChild className="min-h-11 rounded-lg px-2.5">
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={onOpen}
                    onAuxClick={(event) => {
                      if (event.button === 1) onOpen();
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{link.label}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">
                        {hostOf(link.url)}
                      </span>
                    </span>
                    <ArrowUpRight className="size-3.5" aria-hidden />
                    <span className="sr-only">（新分頁）</span>
                  </a>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <button
          type="button"
          data-tour="app-favorite"
          aria-label={`${app.favorite ? "取消收藏" : "收藏"}${app.name}`}
          aria-pressed={app.favorite}
          disabled={saving}
          onClick={onFavorite}
          className="absolute top-1/2 right-2 grid size-9 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
        >
          <Star
            className={`size-4 ${app.favorite ? "fill-warning text-warning" : ""}`}
            aria-hidden
          />
        </button>
      </div>
      {app.maintenance && (
        <div id={noteId} className="grid gap-2 rounded-b-xl bg-warning-soft/40 px-4 py-3">
          <StatusBadge label="維護中" tone="warn" />
          <p className="whitespace-pre-wrap break-words text-sm leading-6">
            {app.maintenance.reason}
          </p>
          {app.maintenance.alternativeUrl && (
            <a
              href={app.maintenance.alternativeUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${app.name}的替代入口（新分頁）`}
              className="inline-flex w-fit items-center gap-1 text-sm font-medium underline underline-offset-4"
            >
              替代入口 <ArrowUpRight className="size-3.5" aria-hidden />
            </a>
          )}
        </div>
      )}
    </div>
  );
}
