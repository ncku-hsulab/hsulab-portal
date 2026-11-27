import { Search } from "lucide-react";
import type { MouseEvent } from "react";
import { FilterTabs } from "@/components/filter-tabs";
import { InitialAvatar } from "@/components/initial-avatar";
import { statusDot } from "@/components/status-text";
import { cn } from "@/lib/utils";
import {
  matchesNasFilter,
  nasFilters,
  nasTone,
  nasViewPath,
  needsAttention,
  sortNasItems,
  type NasFilter,
  type NasItem,
} from "./admin-model";
import { nasStatus } from "./client";

const tierWord = { MEMBER: "成員", ADMIN: "管理員" } as const;

/** Everyone with a Portal-made NAS account: find one, see who needs a look. */
export function NasAccountList({
  items,
  selectedId,
  filter,
  query,
  onFilter,
  onQuery,
  onOpen,
}: {
  items: readonly NasItem[];
  selectedId: string | null;
  filter: NasFilter;
  query: string;
  onFilter: (filter: NasFilter) => void;
  onQuery: (query: string) => void;
  onOpen: (id: string) => void;
}) {
  const problems = items.filter(needsAttention).length;
  const options = nasFilters
    .filter((option) => option.value !== "problem" || problems > 0)
    .map((option) => ({
      value: option.value,
      label: option.value === "problem" ? `${option.label} ${problems}` : option.label,
    }));
  const current = options.some((option) => option.value === filter) ? filter : "all";
  const rows = sortNasItems(items).filter((item) => matchesNasFilter(item, current, query));

  function open(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    onOpen(id);
  }

  return (
    <section aria-label="NAS 帳號" className="min-w-0">
      {items.length > 0 && (
        <label className="relative mb-3 block">
          <span className="sr-only">搜尋 NAS 帳號</span>
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder="搜尋姓名或帳號"
            className="h-10 w-full rounded-full bg-muted pr-4 pl-10 text-[15px] outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 md:text-sm pointer-coarse:h-11"
          />
        </label>
      )}
      {items.length > 0 && (
        <FilterTabs
          label="篩選 NAS 帳號"
          value={current}
          options={options}
          onChange={onFilter}
          className="mb-2"
        />
      )}
      {items.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          還沒有由 Portal 開通的 NAS 帳號。
          <br />
          在「帳號與角色」替成員開通 NAS 後會出現在這裡。
        </p>
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">沒有符合的帳號</p>
      ) : (
        <ul className="-mx-4 lg:mx-0">
          {rows.map((item) => {
            const selected = item.userId === selectedId;
            return (
              <li key={item.userId}>
                <a
                  href={nasViewPath({ name: "account", id: item.userId })}
                  aria-current={selected ? "page" : undefined}
                  onClick={(event) => open(event, item.userId)}
                  className={cn(
                    "relative flex min-h-16 items-center gap-3 px-4 py-2.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset lg:rounded-xl lg:px-3",
                    "before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border/70 lg:before:hidden [li:first-child>&]:before:hidden",
                    selected ? "bg-muted" : "hover:bg-foreground/[0.035] active:bg-muted",
                  )}
                >
                  <InitialAvatar
                    name={item.displayName}
                    className={cn("size-9 text-[13px]", item.status === "DISABLED" && "opacity-45")}
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block truncate text-[15px] leading-snug font-medium",
                        item.status === "DISABLED" && "text-muted-foreground",
                      )}
                    >
                      {item.displayName}
                    </span>
                    <span className="block truncate text-[12.5px] leading-snug text-muted-foreground">
                      {tierWord[item.tier]}
                      {item.status !== "ACTIVE" && ` · ${nasStatus[item.status]}`}
                    </span>
                  </span>
                  <span
                    className={cn("size-2 shrink-0 rounded-full", statusDot[nasTone[item.status]])}
                    aria-hidden
                  />
                  {item.status === "ACTIVE" && <span className="sr-only">{nasStatus.ACTIVE}</span>}
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
