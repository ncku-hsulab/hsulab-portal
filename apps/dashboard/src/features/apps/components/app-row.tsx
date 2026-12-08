import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { ArrowUpRight, Star } from "lucide-react";
import { useId } from "react";
import type { DirectoryApp } from "@/api/contract";
import { ApplicationIcon } from "@/components/application-icon";
import { cn } from "@ncku-hsulab/ui/lib/utils";

/** What an app is, in the three kinds members know (書籤 · 單一登入 · 自架服務), not protocols. */
export const kindNames: Record<DirectoryApp["type"], string> = {
  OIDC: "單一登入",
  SAML: "單一登入",
  FORWARD_AUTH: "自架服務",
  BOOKMARK: "書籤",
};

const hostOf = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
};

const trailingButton =
  "relative z-10 grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-inset disabled:opacity-50 data-[state=open]:bg-muted data-[state=open]:text-foreground";

/**
 * One app as a row of the launcher's groups (docs/UI-PATTERNS.md §3, §7): icon · name · one
 * short line · star · open. The whole row is a normal new-tab link; the star is a separate button
 * on top of it. Other addresses (and a maintenance alternative) follow as rows of their own.
 */
export function AppRow({
  app,
  saving,
  onFavorite,
  onOpen,
  showOwner = false,
}: {
  app: DirectoryApp;
  saving: boolean;
  /** 成員的應用: whose app it is, before its line. */
  showOwner?: boolean;
  onFavorite: () => void;
  onOpen: () => void;
}) {
  const noteId = useId();
  // favorite() refuses a second save at once; the star greys out only past 300 ms.
  const slow = useDelayedPending(saving);
  const open = {
    target: "_blank",
    rel: "noopener noreferrer",
    onClick: onOpen,
    onAuxClick: (event: React.MouseEvent) => {
      if (event.button === 1) onOpen();
    },
  } as const;
  // The maintenance page's alternative first, then the app's other addresses.
  const extra = [
    ...(app.maintenance?.alternativeUrl
      ? [{ id: "alternative", label: "替代入口", url: app.maintenance.alternativeUrl }]
      : []),
    ...app.links,
  ];
  const opener = (
    <span className="grid size-10 shrink-0 place-items-center" aria-hidden>
      <ArrowUpRight className="size-4 text-muted-foreground/70 transition-colors group-hover/open:text-foreground" />
    </span>
  );
  return (
    <li>
      <div className="group/open relative flex items-center gap-3 pl-4 transition-colors has-[a.app-open:hover]:bg-muted/50 has-[a.app-open:focus-visible]:rounded-[20px] has-[a.app-open:focus-visible]:bg-muted/70 has-[a.app-open:focus-visible]:outline-2 has-[a.app-open:focus-visible]:-outline-offset-2 has-[a.app-open:focus-visible]:outline-ring">
        <ApplicationIcon app={app} />
        <span className="flex min-h-[3.75rem] min-w-0 flex-1 items-center gap-1 py-2.5 pr-2 [li+li_&]:border-t [li+li_&]:border-border/80">
          <span className="min-w-0 flex-1">
            <a
              href={app.url}
              {...open}
              aria-label={`開啟${app.name}（新分頁）`}
              aria-describedby={app.maintenance ? noteId : undefined}
              className="app-open block truncate text-[15px] font-medium outline-none after:absolute after:inset-0 after:content-['']"
            >
              {app.name}
            </a>
            {app.maintenance ? (
              <span id={noteId} className="block truncate text-[13px] text-warning">
                維護中 · {app.maintenance.reason}
              </span>
            ) : (
              <span className="block truncate text-[13px] text-muted-foreground">
                {[showOwner && app.owner?.name, app.description || kindNames[app.type]]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </span>
          <button
            type="button"
            data-tour="app-favorite"
            aria-label={`${app.favorite ? "取消收藏" : "收藏"}${app.name}`}
            aria-pressed={app.favorite}
            disabled={slow}
            onClick={onFavorite}
            className={trailingButton}
          >
            <Star
              className={cn("size-[18px]", app.favorite && "fill-warning text-warning")}
              aria-hidden
            />
          </button>
          {opener}
        </span>
      </div>
      {/* Other addresses stay in view, as rows under the app lined up with its name. */}
      {extra.length > 0 && (
        <ul aria-label={`${app.name}的其他連結`}>
          {extra.map((link) => (
            <li key={link.id} className="pl-[4.25rem]">
              <a
                href={link.url}
                {...open}
                className="group/open flex min-h-11 items-center gap-3 border-t border-border/80 pr-2 transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="flex min-w-0 flex-1 items-baseline gap-2 py-2">
                  <span className="shrink-0 text-[14px] font-medium">{link.label}</span>
                  <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">
                    {hostOf(link.url)}
                  </span>
                </span>
                <span className="sr-only">（新分頁）</span>
                {opener}
              </a>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
