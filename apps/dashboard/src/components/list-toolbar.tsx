import { ListFilter, Search, X } from "lucide-react";
import { Bleed } from "@/components/bleed";
import { Popover } from "radix-ui";
import { useEffect, useId, useRef, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { ChoiceRows } from "./choice-rows";
import { ActionRow, Section } from "./list";
import { setToolbarSlot } from "./nav-bar-state";
import { Segmented, type SegmentedOption } from "./segmented";
import { controlHeight, toolbarGap, toolbarPad } from "./tokens";

export type ToolbarOption = { value: string; label: string };
export type ToolbarFilter = {
  /** The group's name, e.g. 「狀態」. */
  label: string;
  /** The first option means "no filter", e.g. `{ value: "all", label: "全部" }`. */
  options: ToolbarOption[];
  value: string;
  onChange: (value: string) => void;
  /** A row after the choices that opens a picker (「選擇成員…」); the panel closes first. */
  more?: { label: string; onSelect: () => void };
};
/** A filter set elsewhere (a link, a row): only its chip, with a ×. */
export type ToolbarChip = { label: string; onClear: () => void };

/**
 * The bar above a list (docs/UI-PATTERNS.md §1a), one row: a search field and a 「篩選」
 * button that shows how many filters are on. Filter groups and the sort order open in a bottom
 * sheet on phones and a popover on wider screens. While any filter is on, its chips (each
 * removable) follow on one sideways line. Sticky: render it as a direct child of the page.
 *
 * - `scopes`: 2–4 primary scopes (收件匣 / 已加星號 / 封存) as a segmented control in the bar.
 *   More choices than that are a filter.
 * - `chips`: filters set elsewhere, shown and counted with the others.
 * - On phones, a page whose title is in the nav bar puts its actions (新增) at the bar's end.
 *
 * Keep the state in the URL with `useListQuery`. Refresh is automatic; there is no refresh
 * button.
 */
export function ListToolbar<S extends string = string>({
  search,
  filters = [],
  sort,
  scopes,
  chips = [],
  tour,
  placement = "page",
  className,
}: {
  search?: { value: string; onChange: (value: string) => void; placeholder: string };
  filters?: ToolbarFilter[];
  sort?: { value: string; options: ToolbarOption[]; onChange: (value: string) => void };
  scopes?: {
    label: string;
    value: S;
    options: readonly SegmentedOption<S>[];
    onChange: (value: S) => void;
  };
  chips?: ToolbarChip[];
  /** A `data-tour` anchor on the bar. */
  tour?: string;
  /**
   * `bar`: inside a split view pane's bar (`Pane`), which already stays put: not sticky, no
   * backdrop of its own, the pane's padding.
   */
  placement?: "page" | "bar";
  className?: string;
}) {
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setToolbarSlot(slot.current);
    return () => setToolbarSlot(null);
  }, []);
  const active: ToolbarChip[] = [
    ...filters
      .filter((filter) => filter.value !== filter.options[0]?.value)
      .map((filter) => ({
        label: filter.options.find((option) => option.value === filter.value)?.label ?? "",
        onClear: () => filter.onChange(filter.options[0]!.value),
      })),
    ...chips,
  ];
  const hasPanel = filters.length > 0 || Boolean(sort);
  return (
    <div
      data-tour={tour}
      className={cn(
        placement === "bar"
          ? "grid min-w-0 flex-1 gap-2 py-1.5"
          : [
              "sticky top-[var(--sticky-top)] isolate z-20 -mx-4 grid gap-2 px-4 sm:mx-0 sm:px-0",
              toolbarPad,
              toolbarGap,
            ],
        className,
      )}
    >
      {/* The bar's backdrop spans the content area; its controls stay on the column. */}
      {placement === "page" && <Bleed />}
      {scopes && (
        <Segmented
          label={scopes.label}
          value={scopes.value}
          options={scopes.options}
          onChange={scopes.onChange}
          className="w-full sm:hidden [&>button]:flex-1 [&>button]:justify-center"
        />
      )}
      <div className="flex min-w-0 items-center gap-2">
        {scopes && (
          <Segmented
            label={scopes.label}
            value={scopes.value}
            options={scopes.options}
            onChange={scopes.onChange}
            className="hidden sm:inline-flex"
          />
        )}
        {search && <SearchField {...search} />}
        {hasPanel && <FilterButton filters={filters} sort={sort} count={active.length} />}
        <div ref={slot} className="flex shrink-0 items-center gap-1 empty:hidden" />
      </div>
      {active.length > 0 && (
        <ul aria-label="已套用的篩選" className="rail -mx-4 flex gap-1.5 px-4 sm:mx-0 sm:px-0">
          {active.map((chip) => (
            <li key={chip.label} className="shrink-0">
              <ActiveChip {...chip} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label
      className={cn(
        "relative flex min-w-0 flex-1 items-center rounded-full bg-muted/70 focus-within:ring-2 focus-within:ring-ring/40",
        controlHeight,
      )}
    >
      <Search
        className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
        aria-hidden
      />
      <span className="sr-only">{placeholder}</span>
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        enterKeyHint="search"
        className="h-full w-full min-w-0 rounded-full bg-transparent pr-9 pl-9 text-base outline-none placeholder:text-muted-foreground sm:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          aria-label="清除搜尋"
          onClick={() => onChange("")}
          className="absolute right-0.5 grid size-8 place-items-center rounded-full text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      )}
    </label>
  );
}

function ActiveChip({ label, onClear }: ToolbarChip) {
  return (
    <span className="inline-flex h-8 items-center gap-0.5 rounded-full bg-accent pr-0.5 pl-3 text-[13px] font-medium whitespace-nowrap text-accent-foreground">
      {label}
      <button
        type="button"
        onClick={onClear}
        aria-label={`移除篩選：${label}`}
        className="relative grid size-7 place-items-center rounded-full before:absolute before:-inset-1.5 before:content-[''] hover:bg-foreground/10"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}

/** 「篩選」 and the count of filters on; the panel holds the groups and the sort order. */
function FilterButton({
  filters,
  sort,
  count,
}: {
  filters: ToolbarFilter[];
  sort?: { value: string; options: ToolbarOption[]; onChange: (value: string) => void };
  count: number;
}) {
  const wide = useMediaQuery("(min-width: 640px)");
  const [open, setOpen] = useState(false);
  const button = (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={count ? `篩選（${count} 個條件）` : "篩選"}
      onClick={wide ? undefined : () => setOpen(true)}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 text-[14px] transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
        controlHeight,
        count
          ? "bg-accent font-medium text-accent-foreground"
          : "bg-muted/70 text-foreground hover:bg-muted",
      )}
    >
      <ListFilter className="size-4" aria-hidden />
      <span className="max-[359px]:sr-only">篩選</span>
      {count > 0 && (
        <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[12px] leading-5 font-semibold text-primary-foreground tabular-nums">
          {count}
        </span>
      )}
    </button>
  );
  const panel = (
    <FilterPanel filters={filters} sort={sort} onDone={() => setOpen(false)} inPopover={wide} />
  );
  if (wide)
    return (
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>{button}</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={8}
            collisionPadding={12}
            className="z-50 max-h-[min(70vh,var(--radix-popover-content-available-height))] w-80 overflow-y-auto overscroll-contain rounded-2xl bg-background p-3 shadow-xl ring-1 ring-border outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
          >
            {panel}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    );
  return (
    <>
      {button}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="max-h-[85dvh] gap-0 rounded-t-[28px] border-0 p-0 pb-[env(safe-area-inset-bottom)]"
        >
          <SheetHeader className="flex-row items-center justify-between gap-2 px-4 pt-3 pb-2">
            <span
              aria-hidden
              className="absolute top-2 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-muted"
            />
            <ResetButton filters={filters} />
            <SheetTitle className="text-[17px]">篩選</SheetTitle>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="-mr-1 inline-flex min-h-11 items-center rounded-full px-3 text-[17px] font-semibold text-link hover:bg-muted"
            >
              完成
            </button>
            <SheetDescription className="sr-only">選擇要顯示的項目與排序</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-4">
            {panel}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function ResetButton({ filters }: { filters: ToolbarFilter[] }) {
  const on = filters.some((filter) => filter.value !== filter.options[0]?.value);
  return (
    <button
      type="button"
      disabled={!on}
      onClick={() => filters.forEach((filter) => filter.onChange(filter.options[0]!.value))}
      className="-ml-1 inline-flex min-h-11 items-center rounded-full px-3 text-[17px] text-link hover:bg-muted disabled:text-muted-foreground/60 disabled:hover:bg-transparent"
    >
      重設
    </button>
  );
}

/** The groups as choice rows in sections, then the sort order. */
function FilterPanel({
  filters,
  sort,
  onDone,
  inPopover,
}: {
  filters: ToolbarFilter[];
  sort?: { value: string; options: ToolbarOption[]; onChange: (value: string) => void };
  onDone: () => void;
  inPopover: boolean;
}) {
  const id = useId();
  return (
    <div className="grid">
      {inPopover && (
        <div className="mb-1 flex min-h-9 items-center justify-between px-1">
          <span className="text-[15px] font-semibold">篩選</span>
          <span className="flex items-center gap-1">
            <ResetButton filters={filters} />
            <button
              type="button"
              onClick={onDone}
              className="-mr-1 inline-flex min-h-9 items-center rounded-full px-2.5 text-[15px] font-semibold text-link hover:bg-muted"
            >
              完成
            </button>
          </span>
        </div>
      )}
      {filters.map((filter) => (
        <Section key={filter.label} caption={filter.label} inset className="mb-4 last:mb-0">
          <ChoiceRows
            name={`${id}-${filter.label}`}
            value={filter.value}
            options={filter.options}
            onChange={filter.onChange}
          />
          {filter.more && (
            <ActionRow
              label={filter.more.label}
              onClick={() => {
                onDone();
                filter.more?.onSelect();
              }}
            />
          )}
        </Section>
      ))}
      {sort && (
        <Section caption="排序" inset className="mb-0">
          <ChoiceRows
            name={`${id}-sort`}
            value={sort.value}
            options={sort.options}
            onChange={sort.onChange}
          />
        </Section>
      )}
    </div>
  );
}
