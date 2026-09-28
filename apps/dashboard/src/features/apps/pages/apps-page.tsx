import { LayoutGrid, Search } from "lucide-react";
import { useState } from "react";
import { getApps } from "@/api/client";
import type { Me } from "@/api/contract";
import { CardItem, FilterTabs } from "@/components/filter-tabs";
import { DataState, EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { AppCard } from "../components/app-card";

const all = "全部";

function greeting(hour: number) {
  return hour < 5 ? "夜深了" : hour < 11 ? "早安" : hour < 18 ? "午安" : "晚安";
}

/** The signed-in person's apps, grouped by category, with search. */
export function AppsPage({ me }: { me: Me }) {
  const [resource, reload] = useResource(getApps);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(all);
  const apps = resource.status === "ready" ? resource.value : [];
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

  return (
    <>
      <PageHeader
        eyebrow={`${greeting(new Date().getHours())}，${me.displayName}`}
        title="我的應用"
        description="用同一個帳號登入實驗室的服務。"
        actions={<RefreshButton onClick={reload} />}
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
            <div className="relative block w-full lg:max-w-xs">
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
              {groups.map((name) => (
                <section key={name} aria-labelledby={`category-${name}`}>
                  <h2
                    id={`category-${name}`}
                    className="mb-3 text-sm font-semibold text-muted-foreground"
                  >
                    {name}
                  </h2>
                  <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {filtered
                      .filter((app) => app.category === name)
                      .map((app, index) => (
                        <CardItem key={app.id} index={index}>
                          <AppCard app={app} />
                        </CardItem>
                      ))}
                  </ul>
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
