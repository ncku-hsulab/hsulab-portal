import { ArrowUpRight } from "lucide-react";
import type { DirectoryApp } from "@/api/contract";

export const kindNames: Record<DirectoryApp["type"], string> = {
  OIDC: "OIDC 單一登入",
  SAML: "SAML 單一登入",
  FORWARD_AUTH: "前置驗證",
  BOOKMARK: "外部連結",
};

/** One app in the directory: the whole card opens it in a new tab. */
export function AppCard({ app }: { app: DirectoryApp }) {
  return (
    <a
      href={app.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`開啟${app.name}（新分頁）`}
      className="group relative flex h-full flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-soft transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-primary/25 hover:shadow-float active:scale-[0.99] motion-reduce:hover:translate-y-0"
    >
      <span className="flex items-start justify-between gap-3">
        <span
          aria-hidden
          className="grid size-12 place-items-center rounded-2xl bg-accent text-lg font-semibold text-accent-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground"
        >
          {app.name.slice(0, 1)}
        </span>
        <ArrowUpRight
          className="size-5 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
          aria-hidden
        />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold">{app.name}</span>
        {app.description && (
          <span className="mt-1 line-clamp-2 block text-sm text-muted-foreground">
            {app.description}
          </span>
        )}
      </span>
      <span className="mt-auto text-xs text-muted-foreground">{kindNames[app.type]}</span>
    </a>
  );
}
