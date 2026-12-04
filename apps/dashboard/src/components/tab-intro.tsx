import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { InfoTip } from "./info-tip";
import { setSubPageInfo, useNavBarState } from "./nav-bar-state";
import { type } from "./tokens";

/**
 * The sub-page a `SectionLayout` shows, and whether its title is visible: on phones the
 * sub-page's own large title names it; on wide screens only the tab or the split view's list
 * does, so the content has no title of its own.
 */
export const SubPage = createContext<{ title: string; wide: boolean } | null>(null);

/**
 * The top line of a section's sub-page (帳號安全 › 簽名裝置): its ⓘ (`info`) and its own
 * actions. An ⓘ always follows a visible title (docs/UI-PATTERNS.md §6), so:
 *
 * - phones (and pages outside a section): the ⓘ joins the page's title, wherever it is (the
 *   large title or the phone bar), and only the actions, if any, take a line here;
 * - tablets and desktops in a section: the sub-page's title shows here as a small heading, the
 *   ⓘ after it and the actions on the right.
 *
 * With neither an explanation nor an action, only a given `title` renders, for screen readers.
 */
export function TabIntro({
  info: infoProp,
  children,
  actions,
  title,
  className,
}: {
  /** An explanation, shown behind the ⓘ. */
  info?: ReactNode;
  /** The same as `info`, for sub-pages not yet moved to it. */
  children?: ReactNode;
  actions?: ReactNode;
  /** The sub-page's name; by default the section's current sub-page. */
  title?: string;
  className?: string;
}) {
  const info = infoProp ?? children;
  const page = useContext(SubPage);
  const bar = useNavBarState();
  const name = title ?? page?.title ?? "這一頁";
  const ownHeading = Boolean(page?.wide) || !bar.owned || Boolean(bar.headerInfo);
  useLayoutEffect(() => {
    if (ownHeading || !info) return;
    setSubPageInfo({ label: name, content: info });
    return () => setSubPageInfo(undefined);
  }, [ownHeading, info, name]);
  // A given title is also the sub-page's heading for screen readers (a machine's tabs).
  const srHeading = title ? <h2 className="sr-only">{name}</h2> : null;
  if (!info && !actions) return srHeading;
  if (ownHeading && (page?.wide || info))
    return (
      <div className={cn("mb-3 flex min-h-10 items-center justify-between gap-3", className)}>
        <h2 className={cn("min-w-0 font-semibold tracking-tight", type.barTitle)}>
          {name}
          {info && <InfoTip label={name}>{info}</InfoTip>}
        </h2>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    );
  return (
    <>
      {srHeading}
      {actions && (
        <div className={cn("mb-3 flex min-h-10 items-center justify-end gap-2", className)}>
          {actions}
        </div>
      )}
    </>
  );
}
