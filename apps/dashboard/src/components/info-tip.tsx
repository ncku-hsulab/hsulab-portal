import { Info } from "lucide-react";
import { Popover } from "radix-ui";
import type { ReactNode } from "react";

/**
 * The ⓘ after a label. Feature pages never place it by hand: they pass `info` to PageHeader,
 * Section, a row or TabIntro, which put it here (docs/UI-PATTERNS.md §6). A test fails when a
 * feature file imports this module.
 *
 * Geometry, whatever the label's size:
 * - the icon is sized from the label's font (`em`), at least 14 px;
 * - its circle sits max(4 px, 0.2em) after the label's last character: 4 px beside body text,
 *   6 px beside a large title (CJK glyphs fill their box, so less reads as touching; the
 *   icon's own margin is 1/12 of its size);
 * - it is centred on the label's text, not its line box: `vertical-align: middle` (baseline +
 *   half the x-height), raised 0.115em to the CJK glyphs' centre, so a taller neighbour (a
 *   menu button in a caption) or a loose line height does not move it (2026-12-07);
 * - the tap target grows invisibly to 44 px.
 *
 * It must be rendered inside the same element as the label's text, so `em` and `lh` are the
 * label's. A WORD JOINER keeps it from wrapping onto a line of its own.
 */
export function InfoTip({
  label,
  children,
}: {
  /** What the explanation is about, for screen readers ("關於…"). */
  label: string;
  children: ReactNode;
}) {
  return (
    <>
      {"⁠"}
      <span
        className="ml-[calc(max(4px,0.2em)_-_max(14px,0.64em)/12)] inline-flex h-[1lh] -translate-y-[0.115em] items-center align-middle"
        data-info-tip=""
      >
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              aria-label={`關於${label}`}
              className="relative inline-grid size-[max(14px,0.64em)] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 before:content-[''] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none data-[state=open]:text-foreground"
            >
              <Info className="size-full" strokeWidth={2.2} aria-hidden />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="start"
              sideOffset={6}
              collisionPadding={12}
              className="z-50 max-w-[min(18rem,calc(100vw-1.5rem))] rounded-xl bg-foreground px-3.5 py-2.5 text-[13px] leading-relaxed font-normal tracking-normal text-background shadow-lg outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
            >
              {children}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </span>
    </>
  );
}
