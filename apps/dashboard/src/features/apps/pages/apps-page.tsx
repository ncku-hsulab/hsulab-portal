import { applicationCategory } from "@/lib/application-category";
import { LayoutGrid, Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  getApps,
  getDirectorySettings,
  recordAppOpen,
  setAppFavorite,
  setShowRecentApps,
} from "@/api/client";
import type { DirectoryApp } from "@/api/contract";
import { CardItem, FilterTabs } from "@/components/filter-tabs";
import { DataState, EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { AppCard } from "../components/app-card";

const all = "全部";

/** The signed-in person's apps, grouped by category, with search. */
export function AppsPage() {
  const [resource, reload] = useResource(getApps, ["apps"]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(all);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [settings, reloadSettings] = useResource(getDirectorySettings, [
    "me",
    "directory-settings",
  ]);
  const [recentOverride, setRecentOverride] = useState<boolean | null>(null);
  const showRecent =
    recentOverride ?? (settings.status === "ready" ? settings.value.showRecent : true);
  const apps = (resource.status === "ready" ? resource.value : []).map((app) => ({
    ...app,
    category: applicationCategory(app.category),
  }));
  const categories = [all, ...new Set(apps.map((app) => app.category))];
  const term = query.trim().toLocaleLowerCase();
  const filtered = apps.filter(
    (app) =>
      (category === all || app.category === category) &&
      (!term ||
        `${app.name} ${app.description} ${app.category}`.toLocaleLowerCase().includes(term)),
  );
  const groups = categories.filter(
    (name) => name !== all && filtered.some((app) => app.category === name),
  );
  const favorites = filtered.filter((app) => app.favorite);
  const recent = filtered
    .filter((app) => app.lastOpenedAt !== null)
    .sort((a, b) => b.lastOpenedAt!.localeCompare(a.lastOpenedAt!))
    .slice(0, 6);

  async function toggleRecent(next: boolean) {
    setRecentOverride(next);
    try {
      await setShowRecentApps(next);
      reloadSettings();
    } catch (error) {
      setRecentOverride(null);
      toast.error(errorMessage(error, "設定未儲存，請重試。"));
    }
  }

  async function favorite(app: DirectoryApp) {
    if (savingId) return;
    setSavingId(app.id);
    try {
      await setAppFavorite(app.id, !app.favorite);
      reload();
    } catch (error) {
      toast.error(errorMessage(error, "收藏未儲存，請重試。"));
    } finally {
      setSavingId(null);
    }
  }

  function cards(items: DirectoryApp[]) {
    return (
      <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((app, index) => (
          <CardItem key={app.id} index={index}>
            <AppCard
              app={app}
              saving={savingId !== null}
              onFavorite={() => void favorite(app)}
              onOpen={() => {
                void recordAppOpen(app.id)
                  .then(reload)
                  .catch(() => toast.error("最近使用未儲存；應用仍可正常開啟。"));
              }}
            />
          </CardItem>
        ))}
      </ul>
    );
  }

  return (
    <>
      <PageHeader
        title="我的應用"
        actions={
          <>
            <label
              htmlFor="show-recent-apps"
              data-tour="apps-recent"
              className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground"
            >
              <Switch
                id="show-recent-apps"
                checked={showRecent}
                onCheckedChange={(next) => void toggleRecent(next)}
                aria-label="顯示最近使用"
              />
              <span className="max-sm:sr-only">最近使用</span>
            </label>
            <RefreshButton
              onClick={reload}
              refreshing={resource.status === "ready" && resource.refreshing}
            />
          </>
        }
      />
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : (
        <>
          <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center">
            <div data-tour="apps-search" className="relative block w-full lg:max-w-xs">
              <label htmlFor="apps-search" className="sr-only">
                搜尋應用
              </label>
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="apps-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜尋應用名稱或用途"
                className="h-10 rounded-full bg-card pl-10"
              />
            </div>
            {categories.length > 2 && (
              <FilterTabs
                label="依類別篩選"
                className="min-w-0 flex-1"
                value={category}
                options={categories.map((name) => ({ value: name, label: name }))}
                onChange={setCategory}
              />
            )}
          </div>
          <p className="sr-only" aria-live="polite">
            顯示 {filtered.length} 個應用
          </p>
          {apps.length === 0 ? (
            <EmptyState
              icon={<LayoutGrid />}
              title="目前沒有可用的應用"
              description="管理員尚未發佈應用，或目前帳號尚未獲得目錄存取權。"
            />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<Search />}
              title="沒有符合的應用"
              description="試著更換關鍵字或類別。"
            />
          ) : (
            <div className="grid gap-8">
              {favorites.length > 0 && (
                <section aria-labelledby="favorite-apps">
                  <h2
                    id="favorite-apps"
                    className="mb-3 text-sm font-semibold text-muted-foreground"
                  >
                    收藏
                  </h2>
                  {cards(favorites)}
                </section>
              )}
              {showRecent && recent.length > 0 && (
                <section aria-labelledby="recent-apps">
                  <h2 id="recent-apps" className="mb-3 text-sm font-semibold text-muted-foreground">
                    最近使用
                  </h2>
                  {cards(recent)}
                </section>
              )}
              {groups.map((name) => (
                <section key={name} aria-labelledby={`category-${name}`}>
                  <h2
                    id={`category-${name}`}
                    className="mb-3 text-sm font-semibold text-muted-foreground"
                  >
                    {name}
                  </h2>
                  {cards(filtered.filter((app) => app.category === name))}
                </section>
              ))}
            </div>
          )}
          {apps.some((app) => app.type === "BOOKMARK") && (
            <p className="mt-8 text-xs text-muted-foreground">外部連結的存取權由目的網站管理。</p>
          )}
        </>
      )}
    </>
  );
}
