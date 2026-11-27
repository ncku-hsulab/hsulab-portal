import { Check, ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { noFilter, type CatalogFilter, type KindFilter } from "./model";

type Props = {
  filter: CatalogFilter;
  onChange: (filter: CatalogFilter) => void;
  kinds: { value: KindFilter; label: string }[];
  categories: string[];
  /** Administrators see everyone's entries and may narrow to their own. */
  canFilterMine: boolean;
};

/**
 * One filter bar for 應用目錄: search, kind, category and 只看我的 on one line; on phones the
 * search stays and the rest moves behind one button.
 */
export function CatalogFilters(props: Props) {
  const { filter, onChange } = props;
  const set = (patch: Partial<CatalogFilter>) => onChange({ ...filter, ...patch });
  const narrowed = filter.kind !== "all" || filter.category !== null || filter.mine;
  const mineId = useId();
  return (
    <div className="mb-5 flex items-center gap-2 md:gap-4">
      <SearchField value={filter.query} onChange={(query) => set({ query })} />
      <div className="hidden min-w-0 flex-1 items-center gap-4 md:flex">
        <KindTabs {...props} />
        <span className="flex-1" />
        <CategorySelect {...props} />
        {props.canFilterMine && (
          <span className="inline-flex h-9 shrink-0 items-center gap-2">
            <Switch
              id={mineId}
              size="sm"
              checked={filter.mine}
              onCheckedChange={(mine) => set({ mine })}
            />
            <label
              htmlFor={mineId}
              className="cursor-pointer text-sm text-muted-foreground hover:text-foreground"
            >
              只看我的
            </label>
          </span>
        )}
      </div>
      <FilterSheet {...props} narrowed={narrowed} />
    </div>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="relative flex h-10 min-w-0 flex-1 items-center md:h-9 md:max-w-64">
      <span className="sr-only">搜尋名稱或網址</span>
      <Search
        className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
        aria-hidden
      />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="搜尋名稱或網址"
        className="h-full w-full min-w-0 rounded-full bg-foreground/[0.045] pr-9 pl-9 text-[15px] outline-none placeholder:text-muted-foreground focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring/40 md:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          aria-label="清除搜尋"
          onClick={() => onChange("")}
          className="absolute right-1 grid size-8 place-items-center rounded-full text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </label>
  );
}

/** Kinds as plain words; the chosen one is darker with a short line under it. */
function KindTabs({ filter, onChange, kinds }: Props) {
  const id = useId();
  const reduced = useReducedMotion();
  if (kinds.length <= 2) return null;
  return (
    <fieldset className="m-0 flex min-w-0 items-center border-0 p-0">
      <legend className="sr-only">類型</legend>
      {kinds.map((kind) => {
        const on = filter.kind === kind.value;
        return (
          <button
            key={kind.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange({ ...filter, kind: kind.value })}
            className={cn(
              "relative h-9 shrink-0 rounded-md px-2.5 text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
              on ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {kind.label}
            {on && (
              <motion.span
                layoutId={`kind-${id}`}
                className="absolute inset-x-2.5 bottom-0.5 h-0.5 rounded-full bg-foreground"
                transition={
                  reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 40 }
                }
              />
            )}
          </button>
        );
      })}
    </fieldset>
  );
}

function CategorySelect({ filter, onChange, categories }: Props) {
  if (categories.length < 2) return null;
  return (
    <label className="relative inline-flex h-9 shrink-0 items-center text-sm text-muted-foreground hover:text-foreground has-focus-visible:rounded-md has-focus-visible:ring-2 has-focus-visible:ring-ring/50">
      <span className="sr-only">類別</span>
      <select
        value={filter.category ?? ""}
        onChange={(event) => onChange({ ...filter, category: event.target.value || null })}
        className={cn(
          "h-9 max-w-48 cursor-pointer appearance-none truncate bg-transparent pr-6 pl-1 outline-none",
          filter.category !== null && "font-medium text-foreground",
        )}
      >
        <option value="">所有類別</option>
        {categories.map((category) => (
          <option key={category} value={category}>
            {category}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-0 size-4" aria-hidden />
    </label>
  );
}

/** Phones: kind, category and 只看我的 in a bottom sheet behind one button. */
function FilterSheet({
  filter,
  onChange,
  kinds,
  categories,
  canFilterMine,
  narrowed,
}: Props & { narrowed: boolean }) {
  const [open, setOpen] = useState(false);
  const mineId = useId();
  const set = (patch: Partial<CatalogFilter>) => onChange({ ...filter, ...patch });
  const option = (on: boolean, label: string, pick: () => void) => (
    <li key={label}>
      <button
        type="button"
        aria-pressed={on}
        onClick={pick}
        className={cn(
          "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] hover:bg-muted",
          on && "font-medium",
        )}
      >
        <span className="flex-1">{label}</span>
        {on && <Check className="size-4 text-primary" aria-hidden />}
      </button>
    </li>
  );
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label={narrowed ? "篩選（已套用）" : "篩選"}
          className="relative grid size-10 shrink-0 place-items-center rounded-full text-foreground hover:bg-muted md:hidden"
        >
          <SlidersHorizontal className="size-[18px]" aria-hidden />
          {narrowed && (
            <span className="absolute top-2 right-2 size-2 rounded-full bg-primary ring-2 ring-background" />
          )}
        </button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] gap-0 rounded-t-[28px] border-0 px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" aria-hidden />
        <SheetTitle className="px-3 pt-4 text-base">篩選</SheetTitle>
        <SheetDescription className="sr-only">依類型、類別篩選應用目錄</SheetDescription>
        <div className="mt-2 min-h-0 overflow-y-auto">
          {kinds.length > 2 && (
            <>
              <p className="mt-3 mb-1 px-3 text-xs font-medium text-muted-foreground">類型</p>
              <ul className="grid gap-0.5">
                {kinds.map((kind) =>
                  option(filter.kind === kind.value, kind.label, () => set({ kind: kind.value })),
                )}
              </ul>
            </>
          )}
          {categories.length > 1 && (
            <>
              <p className="mt-4 mb-1 px-3 text-xs font-medium text-muted-foreground">類別</p>
              <ul className="grid gap-0.5">
                {option(filter.category === null, "所有類別", () => set({ category: null }))}
                {categories.map((category) =>
                  option(filter.category === category, category, () => set({ category })),
                )}
              </ul>
            </>
          )}
          {canFilterMine && (
            <div className="mt-4 flex min-h-11 items-center justify-between rounded-xl px-3 text-[15px]">
              <label htmlFor={mineId} className="flex-1 cursor-pointer">
                只看我的
              </label>
              <Switch id={mineId} checked={filter.mine} onCheckedChange={(mine) => set({ mine })} />
            </div>
          )}
        </div>
        <div className="mt-4 flex gap-2 px-3">
          <Button
            variant="ghost"
            className="h-11 flex-1 rounded-full"
            disabled={!narrowed}
            onClick={() => onChange({ ...noFilter, query: filter.query })}
          >
            清除
          </Button>
          <Button className="h-11 flex-1 rounded-full" onClick={() => setOpen(false)}>
            完成
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
