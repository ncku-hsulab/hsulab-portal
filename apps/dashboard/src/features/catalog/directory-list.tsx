import { Plus } from "lucide-react";
import { useState } from "react";
import type { AdminApp } from "@/api/contract";
import { InfoTip } from "@/components/info-tip";
import { PageHeader, RefreshButton } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { CatalogFilters } from "./catalog-filters";
import { CatalogRows, PlainEmpty, RowGroup, type CatalogRow } from "./catalog-rows";
import {
  catalogEntries,
  filterApps,
  hostOf,
  isFiltered,
  kindFilters,
  kindLabel,
  kindMeta,
  kindOf,
  noFilter,
  type CatalogFilter,
} from "./model";

/** One entry as a list row: kind as a quiet column, its address, then what needs noticing. */
export function entryRow(
  app: AdminApp,
  options: { href: string; pending: boolean; viewerId: string; showOwner: boolean },
): CatalogRow {
  const kind = kindOf(app);
  const status: CatalogRow["status"] = [];
  if (options.pending) status.push({ label: "待套用", tone: "warn" });
  if (app.maintenance) status.push({ label: "維護中", tone: "warn" });
  if (!app.enabled) status.push({ label: "未啟用" });
  else if (!app.listed) status.push({ label: "不顯示於列表" });
  return {
    id: app.id,
    href: options.href,
    icon: kindMeta[kind].icon,
    iconClass: kindMeta[kind].text,
    title: app.name,
    address: hostOf(app.url),
    detail:
      options.showOwner && app.owner && app.owner.id !== options.viewerId
        ? app.owner.name
        : undefined,
    columns: [
      kind === "sso" ? { label: kindMeta.sso.label, sub: app.type } : { label: kindLabel(app) },
    ],
    status,
    muted: !app.enabled,
  };
}

/**
 * 應用目錄: every entry (書籤, 單一登入, 路由, NAS) in one list, grouped by the shared
 * categories, with one filter bar. Every row opens the same entry page.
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
  // A route and its sign-in app are one row.
  const entries = catalogEntries(apps);
  const shown = filterApps(entries, filter, viewer.id);
  const used = categories.filter((category) => entries.some((app) => app.category === category));
  const groups = used.filter((category) => shown.some((app) => app.category === category));
  const query = filter.query.trim();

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
          <PlainEmpty
            title={viewer.isAdmin ? "還沒有項目" : "你還沒有建立項目"}
            hint="書籤、單一登入的應用和路由都從右上角的「新增」開始。"
          />
        ) : (
          <>
            <CatalogFilters
              filter={filter}
              onChange={setFilter}
              kinds={kindFilters(entries)}
              categories={used}
              canFilterMine={viewer.isAdmin}
            />
            {shown.length === 0 ? (
              <PlainEmpty
                title={query ? `找不到「${query}」` : "沒有符合的項目"}
                hint={
                  filter.mine
                    ? "你建立的項目裡沒有符合的。"
                    : query && filter.kind === "all" && filter.category === null
                      ? "名稱和網址都沒有這幾個字。"
                      : "換個關鍵字、類型或類別看看。"
                }
                action={
                  isFiltered(filter) && (
                    <Button
                      variant="ghost"
                      className="rounded-full"
                      onClick={() => setFilter(noFilter)}
                    >
                      清除篩選
                    </Button>
                  )
                }
              />
            ) : (
              groups.map((category, index) => {
                const items = shown.filter((app) => app.category === category);
                return (
                  <RowGroup
                    key={category}
                    title={category}
                    count={items.length}
                    // The tour points at one group, not the whole (tall) directory.
                    tour={index === 0 ? "apps-first" : undefined}
                  >
                    <CatalogRows
                      label={category}
                      columnWidths={["md:w-32"]}
                      onOpen={open}
                      rows={items.map((app) =>
                        entryRow(app, {
                          href: hrefOf(app.id),
                          pending: pendingAppIds.has(app.id),
                          viewerId: viewer.id,
                          showOwner: viewer.isAdmin,
                        }),
                      )}
                    />
                  </RowGroup>
                );
              })
            )}
          </>
        )}
      </div>
    </>
  );
}
