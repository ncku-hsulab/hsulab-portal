import { ArrowUpRight } from "lucide-react";
import type { DirectoryApp } from "@/api/contract";

export const kindNames: Record<DirectoryApp["type"], string> = {
  OIDC: "OIDC",
  SAML: "SAML",
  FORWARD_AUTH: "前置驗證",
  BOOKMARK: "外部連結",
};

/** One app in the directory; the whole row opens it in a new tab. */
export function AppCard({ app }: { app: DirectoryApp }) {
  return (
    <a
      href={app.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`開啟${app.name}（新分頁）`}
      className="group flex h-full items-center gap-3.5 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/20"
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
  );
}
