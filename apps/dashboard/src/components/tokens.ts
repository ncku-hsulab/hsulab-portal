/**
 * Spacing and type for every page (docs/UI-PATTERNS.md §2–§3). PageHeader, ListToolbar,
 * Section and the rows read these, so one change here moves every page together. Feature
 * code composes those components; it does not use these strings directly.
 */

/** Space between a page's header and its first content (toolbar, tabs, first section). */
export const headerGap = "mb-4 lg:mb-5";

/** Space between sections of one page. */
export const sectionGap = "mb-6 last:mb-0";

/** The sticky bar's vertical padding and the space under it. */
export const toolbarPad = "py-2";
export const toolbarGap = "mb-2";

/** One control height for every bar: search fields, the filter button, segmented controls. */
export const controlHeight = "h-9 pointer-coarse:h-10";

export const type = {
  /** The large title (iOS Large Title). */
  largeTitle: "text-[28px] leading-[1.2] font-bold tracking-tight lg:text-[30px]",
  /** A smaller page title, for a page shown beside a list (a mail folder). */
  title: "text-[22px] leading-[1.25] font-bold tracking-tight lg:text-[24px]",
  /** The compact title in a nav bar. */
  barTitle: "text-[17px] leading-[1.3] font-semibold",
  /** A section's caption above its rows. */
  caption: "text-[13px] leading-[1.4] font-medium text-muted-foreground",
  /** A row's main text. */
  rowLabel: "text-[15px] leading-[1.35]",
  /** A row's second line, a footnote, a subtitle. */
  secondary: "text-[13px] leading-[1.4] text-muted-foreground",
} as const;

/**
 * A row's height and padding. 48 px on touch screens, 44 px with a mouse: both meet the 44 px
 * target. Hairlines run between rows only, from the text's leading edge (iOS).
 */
export const row = {
  pad: "px-4",
  body: "flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2.5 pointer-fine:min-h-11 pointer-fine:py-2 [li+li_&]:border-t [li+li_&]:border-border/80",
  interactive:
    "transition-colors hover:bg-muted/50 active:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none",
  iconTile: "grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted text-foreground/75",
} as const;

/**
 * The two page widths (app/page-width.ts assigns one to every page). Narrow is one centred
 * column for forms, settings and reading; wide is the shell's whole content area.
 */
export type PageWidth = "narrow" | "wide";
export const pageWidth: Record<PageWidth, string> = {
  narrow: "max-w-3xl",
  wide: "max-w-none",
};
