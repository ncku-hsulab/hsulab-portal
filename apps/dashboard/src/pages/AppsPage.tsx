import { ArrowUpRight, Search } from "lucide-react";
import { useState } from "react";
import { getApps } from "../api/client";
import type { DirectoryApp } from "../api/contract";
import { useResource } from "../useResource";
import { DataState, EmptyState, PageHeading, RefreshButton } from "../ui";

const kindNames: Record<DirectoryApp["type"], string> = {
  OIDC: "OIDC 單一登入",
  SAML: "SAML 單一登入",
  FORWARD_AUTH: "前置驗證",
  BOOKMARK: "外部連結",
};

function AppRow({ app }: { app: DirectoryApp }) {
  return (
    <article className="flex flex-wrap items-center gap-4 py-4 sm:flex-nowrap sm:gap-5">
      <div
        className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-[#e0e7dc] text-base font-semibold text-forest"
        aria-hidden="true"
      >
        {app.name.slice(0, 1)}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold">{app.name}</h3>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted">
          {app.description && <span className="line-clamp-1">{app.description}</span>}
          <span className="text-xs">{kindNames[app.type]}</span>
        </div>
      </div>
      <a
        href={app.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`開啟${app.name}（新分頁）`}
        className="ml-auto inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm font-semibold text-[#355b3c] hover:bg-[#e9eee7] sm:ml-0"
      >
        開啟 <ArrowUpRight size={16} aria-hidden="true" />
      </a>
    </article>
  );
}

export function AppsPage() {
  const [resource, reload] = useResource(getApps);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("全部");
  const apps = resource.status === "ready" ? resource.value : [];
  const categories = ["全部", ...new Set(apps.map((app) => app.category))];
  const filtered = apps.filter((app) => {
    const matchesCategory = category === "全部" || app.category === category;
    const term = query.trim().toLocaleLowerCase();
    return (
      matchesCategory &&
      (!term || `${app.name} ${app.description} ${app.category}`.toLocaleLowerCase().includes(term))
    );
  });
  const groups = categories.filter(
    (name) => name !== "全部" && filtered.some((app) => app.category === name),
  );

  return (
    <>
      <PageHeading title="我的應用" aside={<RefreshButton onClick={reload} />} />
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : (
        <>
          <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <label className="relative block w-full lg:max-w-sm">
              <span className="sr-only">搜尋應用</span>
              <Search
                className="text-muted pointer-events-none absolute top-1/2 left-4 -translate-y-1/2"
                size={18}
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜尋應用名稱或用途"
                className="w-full rounded-md border border-line bg-surface py-3 pr-4 pl-11 text-sm focus:border-[#8aad59]"
              />
            </label>
            <fieldset className="flex min-w-0 gap-2 overflow-x-auto pb-1">
              <legend className="sr-only">依類別篩選</legend>
              {categories.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={category === name}
                  onClick={() => setCategory(name)}
                  className={`shrink-0 rounded-md px-3 py-2 text-sm font-medium transition-colors ${category === name ? "bg-[#d9e1d4] text-ink" : "text-muted hover:bg-[#e4e9e0] hover:text-ink"}`}
                >
                  {name}
                </button>
              ))}
            </fieldset>
          </div>
          <p className="mb-4 text-xs text-muted" aria-live="polite">
            顯示 {filtered.length} 個應用
          </p>
          {apps.length === 0 ? (
            <EmptyState
              title="目前沒有可用的應用"
              description="管理員尚未發佈應用，或目前帳號尚未獲得目錄存取權。"
            />
          ) : filtered.length === 0 ? (
            <EmptyState title="沒有符合的應用" description="試著更換關鍵字或類別。" />
          ) : (
            <div className="space-y-9">
              {groups.map((name) => (
                <section key={name} aria-labelledby={`category-${name}`}>
                  <h2 id={`category-${name}`} className="mb-2 text-sm font-semibold text-muted">
                    {name}
                  </h2>
                  <div className="divide-y divide-line border-y border-line">
                    {filtered
                      .filter((app) => app.category === name)
                      .map((app) => (
                        <AppRow key={app.id} app={app} />
                      ))}
                  </div>
                </section>
              ))}
            </div>
          )}
          {apps.some((app) => app.type === "BOOKMARK") && (
            <p className="mt-8 text-xs text-muted">外部連結的存取權由目的網站管理。</p>
          )}
        </>
      )}
    </>
  );
}
