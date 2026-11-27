import { AppWindow, ChevronDown, Plus } from "lucide-react";
import { useState } from "react";
import type { AdminApp } from "@/api/contract";
import { FilterTabs } from "@/components/filter-tabs";
import { InfoTip } from "@/components/info-tip";
import { EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { ResourceList, type ResourceChip, type ResourceItem } from "@/components/resource-list";
import { Group } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  filterApps,
  hostOf,
  kindFilters,
  kindLabel,
  kindMeta,
  kindOf,
  noFilter,
  type CatalogFilter,
} from "./model";

/** One entry as a list row: kind beside the name, its address, then its state. */
export function entryRow(
  app: AdminApp,
  options: { href: string; pending: boolean; viewerId: string; showOwner: boolean },
): ResourceItem {
  const kind = kindOf(app);
  const chips: ResourceChip[] = [];
  if (options.pending) chips.push({ label: "待套用", tone: "warn" });
  if (!app.enabled) chips.push({ label: "未啟用" });
  if (app.maintenance) chips.push({ label: "維護中", tone: "warn" });
  if (!app.listed) chips.push({ label: "不顯示於列表" });
  if (options.showOwner && app.owner && app.owner.id !== options.viewerId)
    chips.push({ label: app.owner.name });
  return {
    href: options.href,
    icon: kindMeta[kind].icon,
    accent: kindMeta[kind].tile,
    tag: { label: kindLabel(app), className: kindMeta[kind].text },
    title: app.name,
    address: hostOf(app.url),
    chips,
    muted: !app.enabled,
  };
}

/**
 * 應用目錄: every entry (書籤, 單一登入, 路由, NAS) in one list, grouped by the shared
 * categories, filtered by kind and category. Every row opens the same entry page.
 */
export function DirectoryList({
  apps,
  categories,
  pendingAppIds,
  viewer,
  hrefOf,
  open,
  create,
  reload,
}: {
  apps: AdminApp[];
  categories: string[];
  pendingAppIds: ReadonlySet<string>;
  viewer: { id: string; isAdmin: boolean };
  hrefOf: (id: string) => string;
  open: (id: string) => void;
  create: () => void;
  reload: () => void;
}) {
  const [filter, setFilter] = useState<CatalogFilter>(noFilter);
  const shown = filterApps(apps, filter, viewer.id);
  const used = categories.filter((category) => apps.some((app) => app.category === category));
  const groups = used.filter((category) => shown.some((app) => app.category === category));
  const filtered = filter.kind !== "all" || filter.category !== null || filter.mine;

  return (
    <>
      <PageHeader
        title={
          <>
            應用目錄
            <InfoTip label="應用目錄" className="ml-1.5 -translate-y-0.5">
              入口上的每個項目：書籤、單一登入的應用和路由，用同一份類別。新的應用先是未啟用的草稿，路由要按「套用」才生效。
              {viewer.isAdmin ? "" : "這裡只列出你建立的。"}
            </InfoTip>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button className="rounded-full" data-tour="apps-new" onClick={create}>
              <Plus />
              新增
            </Button>
          </>
        }
      />
      <div data-tour="apps-directory">
        {apps.length === 0 ? (
          <EmptyState
            icon={<AppWindow />}
            title={viewer.isAdmin ? "還沒有項目" : "你還沒有建立項目"}
            description="書籤、單一登入的應用和路由都從「新增」開始。"
          />
        ) : (
          <>
            <FilterTabs
              label="依類型篩選"
              className="mb-2"
              value={filter.kind}
              options={kindFilters(apps)}
              onChange={(kind) => setFilter((current) => ({ ...current, kind }))}
            />
            <div className="mb-5 flex flex-wrap items-center gap-1 px-1">
              <label className="relative inline-flex h-9 items-center rounded-full text-sm text-muted-foreground hover:text-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring">
                <span className="sr-only">依類別篩選</span>
                <select
                  value={filter.category ?? ""}
                  onChange={(event) =>
                    setFilter((current) => ({
                      ...current,
                      category: event.target.value || null,
                    }))
                  }
                  className={cn(
                    "h-9 cursor-pointer appearance-none rounded-full bg-transparent pr-7 pl-3 outline-none",
                    filter.category !== null && "font-medium text-foreground",
                  )}
                >
                  <option value="">所有類別</option>
                  {used.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 size-4" aria-hidden />
              </label>
              {viewer.isAdmin && (
                <button
                  type="button"
                  aria-pressed={filter.mine}
                  onClick={() => setFilter((current) => ({ ...current, mine: !current.mine }))}
                  className={cn(
                    "h-9 rounded-full px-3 text-sm transition-colors",
                    filter.mine
                      ? "bg-accent font-medium text-accent-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  只看我的
                </button>
              )}
              {filtered && (
                <button
                  type="button"
                  onClick={() => setFilter(noFilter)}
                  className="ml-auto h-9 rounded-full px-3 text-sm text-muted-foreground hover:text-foreground"
                >
                  清除篩選
                </button>
              )}
            </div>
            {shown.length === 0 ? (
              <p className="px-1 py-8 text-center text-sm text-muted-foreground">
                {filter.mine ? "你還沒有建立符合條件的項目" : "沒有符合條件的項目"}
              </p>
            ) : (
              groups.map((category, index) => {
                const items = shown.filter((app) => app.category === category);
                return (
                  <Group key={category} title={`${category} · ${items.length}`}>
                    {/* The tour points at one group, not the whole (tall) directory. */}
                    <div data-tour={index === 0 ? "apps-first" : undefined}>
                      <ResourceList
                        label={category}
                        onOpen={(href) => open(href.split("/").at(-1)!)}
                        items={items.map((app) =>
                          entryRow(app, {
                            href: hrefOf(app.id),
                            pending: pendingAppIds.has(app.id),
                            viewerId: viewer.id,
                            showOwner: viewer.isAdmin,
                          }),
                        )}
                      />
                    </div>
                  </Group>
                );
              })
            )}
          </>
        )}
      </div>
    </>
  );
}
