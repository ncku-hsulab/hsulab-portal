import { sortCategories } from "@/lib/application-category";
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
import { CardItem } from "@/components/filter-tabs";
import { ListToolbar } from "@/components/list-toolbar";
import { DataState, EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useListQuery } from "@/hooks/use-list-query";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { AppCard } from "../components/app-card";

const all = "全部";
/** Search and category in the URL (`/apps?q=git&category=研究工具`), so back keeps them. */
const launcherDefaults = { q: "", category: all };

/**
 * 應用: the signed-in person's launcher. Pinned (收藏) and recent apps first, then every app by
 * category; search and the category filter live in the URL.
 */
export function AppsPage() {
  const [resource, reload] = useResource(getApps, ["apps"], true);
  const [list, setList] = useListQuery(launcherDefaults);
  const query = list.q;
  const [savingId, setSavingId] = useState<string | null>(null);
  const [settings, reloadSettings] = useResource(getDirectorySettings, [
    "me",
    "directory-settings",
  ]);
  const [recentOverride, setRecentOverride] = useState<boolean | null>(null);
  const showRecent =
    recentOverride ?? (settings.status === "ready" ? settings.value.showRecent : true);
  const apps = resource.status === "ready" ? resource.value : [];
  const categories = [all, ...sortCategories(apps.map((app) => app.category))];
  // A category that is gone (or a mistyped link) shows everything.
  const category = categories.includes(list.category) ? list.category : all;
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
        title="應用"
        description="你可以使用的實驗室服務。收藏常用的，最近開過的列在前面。"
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
          <div data-tour="apps-search">
            <ListToolbar
              className="mb-6"
              search={{
                value: query,
                onChange: (q) => setList({ q }),
                placeholder: "搜尋應用名稱或用途",
              }}
              filters={
                categories.length > 2
                  ? [
                      {
                        label: "依類別篩選",
                        value: category,
                        options: categories.map((name) => ({ value: name, label: name })),
                        onChange: (next) => setList({ category: next }),
                      },
                    ]
                  : []
              }
            />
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
              title={term ? `找不到「${query.trim()}」` : "沒有符合的應用"}
              description="試著更換關鍵字或類別。"
              action={
                <Button
                  variant="ghost"
                  className="rounded-full"
                  onClick={() => setList(launcherDefaults)}
                >
                  清除篩選
                </Button>
              }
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
