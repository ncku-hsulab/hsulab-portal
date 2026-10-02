import { ArrowUpRight, Star } from "lucide-react";
import type { DirectoryApp } from "@/api/contract";

export const kindNames: Record<DirectoryApp["type"], string> = {
  OIDC: "OIDC",
  SAML: "SAML",
  FORWARD_AUTH: "前置驗證",
  BOOKMARK: "外部連結",
};

/** A normal new-tab link, with a separate keyboard-accessible favorite button. */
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
  return (
    <div className="relative h-full">
      <a
        href={app.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`開啟${app.name}（新分頁）`}
        onClick={onOpen}
        onAuxClick={(event) => {
          if (event.button === 1) onOpen();
        }}
        className="group flex h-full items-center gap-3.5 rounded-xl border border-border bg-card p-4 pr-14 transition-colors hover:border-foreground/20"
      >
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-sm font-semibold"
        >
          {app.name.slice(0, 1)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{app.name}</span>
          <span className="block truncate text-[13px] text-muted-foreground">
            {app.description || kindNames[app.type]}
          </span>
        </span>
        <ArrowUpRight
          className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
          aria-hidden
        />
      </a>
      <button
        type="button"
        aria-label={`${app.favorite ? "取消收藏" : "收藏"}${app.name}`}
        aria-pressed={app.favorite}
        disabled={saving}
        onClick={onFavorite}
        className="absolute top-1/2 right-2 grid size-9 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
      >
        <Star className={`size-4 ${app.favorite ? "fill-warning text-warning" : ""}`} aria-hidden />
      </button>
    </div>
  );
}
