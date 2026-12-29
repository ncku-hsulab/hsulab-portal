import { AppWindow, Plus } from "lucide-react";
import { TourLink } from "@/features/tours";
import type { AdminApp } from "@/api/contract";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { NavigationRow, RowIcon, Section } from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import { Button } from "@ncku-hsulab/ui/button";
import { useListQuery } from "@/hooks/use-list-query";
import { groupBySection } from "@/lib/application-category";
import type { CatalogRow } from "./catalog-rows";
import {
  catalogEntries,
  directoryDefaults,
  directorySorts,
  filterApps,
  hostOf,
  isFiltered,
  kindFilters,
  kindLabel,
  kindMeta,
  kindOf,
  ownerFilters,
  type DirectoryQuery,
} from "./model";

/** One entry as a list row: kind as a quiet column, its address, then what needs noticing. */
export function entryRow(
  app: AdminApp,
  /** `hideMine`: leave out the owner on one's own rows. */
  options: {
    href: string;
    hideMine: boolean;
    showOwner: boolean;
    /** Its machine has yet to allow the URL: it does not open. */
    unfinished?: boolean;
  },
): CatalogRow {
  const kind = kindOf(app);
  const status: CatalogRow["status"] = [];
  if (options.unfinished) status.push({ label: "還差一步", tone: "warn" });
  if (app.maintenance) status.push({ label: "維護中", tone: "warn" });
  if (!app.enabled) status.push({ label: "未啟用" });
  else if (!app.listed) status.push({ label: "不在「應用」頁" });
  return {
    id: app.id,
    href: options.href,
    icon: kindMeta[kind].icon,
    iconClass: kindMeta[kind].text,
    title: app.name,
    address: hostOf(app.url),
    detail: options.showOwner && !(options.hideMine && app.mine) ? app.owner.name : undefined,
    columns: [
      kind === "sso" ? { label: kindMeta.sso.label, sub: app.type } : { label: kindLabel(app) },
    ],
    status,
    muted: !app.enabled,
    ...(kind === "route" && { tour: "app-route-row" }),
  };
}

/** Unknown values in a shared URL fall back to the defaults instead of hiding everything. */
function normalize(
  query: DirectoryQuery,
  kinds: { value: string }[],
  owners: { value: string }[],
): DirectoryQuery {
  const known = (value: string, options: readonly { value: string }[], fallback: string) =>
    options.some((option) => option.value === value) ? value : fallback;
  return {
    ...query,
    kind: known(query.kind, kinds, "all"),
    sso: known(query.sso, ssoOptions, "all"),
    owner: known(query.owner, owners, "all"),
    sort: known(query.sort, directorySorts, "category"),
  };
}

const listDefaults = { ...directoryDefaults, scope: "" };

const ssoOptions = [
  { value: "all", label: "所有登入方式" },
  { value: "yes", label: "用 HsuLab 登入" },
  { value: "no", label: "不用 HsuLab 登入" },
];

/**
 * 應用目錄 (管理主控台, every entry) and 我的應用 (我的工作區, one's own): 書籤, 單一登入, 路由
 * and NAS in one list with search, type / 登入 / 負責人 filters and sort, all in the URL. Sorted
 * by category: the categories, then 成員的應用 (with owners), then 未分類. Every row opens the same entry page.
 */
export function DirectoryList({
  apps,
  unfinished,
  viewer,
  hrefOf,
  open,
  create,
}: {
  apps: AdminApp[];
  /** Entries whose URL cannot open yet, by application ID. */
  unfinished?: ReadonlySet<string>;
  /** `isAdmin`: the console's view (every entry, owners shown and filterable). */
  viewer: { id: string; isAdmin: boolean; roles: readonly string[] };
  hrefOf: (id: string) => string;
  open: (id: string) => void;
  create: () => void;
}) {
  // A route and its sign-in app are one row.
  const [raw, setQuery] = useListQuery(listDefaults);
  const catalog = catalogEntries(apps);
  const personal =
    raw.scope === "personal" ||
    (raw.scope !== "shared" && !catalog.some((item) => item.owner.kind === "role"));
  const entries = catalog.filter(
    (item) => viewer.isAdmin || item.owner.kind === (personal ? "person" : "role"),
  );
  const owners = viewer.isAdmin ? ownerFilters(entries) : [];
  const kinds = kindFilters(entries);
  const query = normalize(viewer.isAdmin ? raw : { ...raw, owner: "all" }, kinds, owners);
  const shown = filterApps(entries, query);
  // Categories, then 成員的應用 (with each owner), then 未分類: the rule every app list uses.
  const groups = query.sort === "category" ? groupBySection(shown) : null;
  const term = query.q.trim();
  const rows = (items: AdminApp[], everyOwner = false) =>
    items.map((app) => (
      <EntryRow
        key={app.id}
        row={entryRow(app, {
          href: hrefOf(app.id),
          hideMine: !everyOwner,
          showOwner: viewer.isAdmin || everyOwner,
          unfinished: unfinished?.has(app.id) ?? false,
        })}
        onOpen={open}
      />
    ));

  if (apps.length === 0)
    return (
      <div data-tour="apps-directory">
        <EmptyState
          icon={<AppWindow />}
          title={viewer.isAdmin ? "還沒有應用" : "你還沒有建立應用"}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button className="rounded-full" onClick={create}>
                <Plus />
                新增應用
              </Button>
              {!viewer.isAdmin && <TourLink id="app.add" />}
            </div>
          }
        />
      </div>
    );

  return (
    <div data-tour="apps-directory">
      <ListToolbar
        scopes={
          viewer.isAdmin
            ? undefined
            : {
                label: "應用範圍",
                value: personal ? "personal" : "shared",
                options: [
                  { value: "shared", label: "共用應用" },
                  { value: "personal", label: "我的應用" },
                ],
                onChange: (scope) => setQuery({ scope }),
              }
        }
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: "搜尋應用",
        }}
        filters={[
          ...(kinds.length > 2
            ? [
                {
                  label: "類型",
                  value: query.kind,
                  options: kinds,
                  onChange: (kind: string) => setQuery({ kind }),
                },
              ]
            : []),
          {
            label: "登入方式",
            value: query.sso,
            options: ssoOptions,
            onChange: (sso) => setQuery({ sso }),
          },
          ...(viewer.isAdmin
            ? [
                {
                  label: "負責人",
                  value: query.owner,
                  options: owners,
                  onChange: (owner: string) => setQuery({ owner }),
                },
              ]
            : []),
        ]}
        sort={{
          value: query.sort,
          options: [...directorySorts],
          onChange: (sort) => setQuery({ sort }),
        }}
      />
      <p className="sr-only" aria-live="polite">
        顯示 {shown.length} 個應用
      </p>
      {shown.length === 0 ? (
        <EmptyState
          title={
            !entries.length
              ? personal
                ? "還沒有個人應用"
                : "還沒有共用應用"
              : term
                ? `找不到「${term}」`
                : "沒有符合的應用"
          }
          action={
            !entries.length ? (
              <Button className="rounded-full" onClick={create}>
                <Plus />
                新增應用
              </Button>
            ) : (
              isFiltered(query) && (
                <Button
                  variant="ghost"
                  className="rounded-full"
                  onClick={() => setQuery({ ...directoryDefaults, sort: query.sort })}
                >
                  清除篩選
                </Button>
              )
            )
          }
        />
      ) : groups ? (
        groups.map((group, index) => (
          // The tour points at one group, not the whole (tall) directory.
          <div key={group.key} data-tour={index === 0 ? "apps-first" : undefined}>
            <Section
              caption={<Caption title={group.title} count={group.items.length} />}
              label={group.title}
            >
              {rows(group.items, group.section === "member")}
            </Section>
          </div>
        ))
      ) : (
        <div data-tour="apps-first">
          <Section
            caption={
              <Caption
                title={query.sort === "updated" ? "最近更新" : "依名稱"}
                count={shown.length}
              />
            }
            label="應用"
          >
            {rows(shown)}
          </Section>
        </div>
      )}
    </div>
  );
}

/** A group's caption: its name and how many. */
function Caption({ title, count }: { title: string; count: number }) {
  return (
    <>
      {title} <span className="font-normal tabular-nums">{count}</span>
    </>
  );
}

/**
 * One entry: its kind's icon, name and state chips, the address (and owner) under it, the kind
 * at the end on wide screens (read out on phones).
 */
function EntryRow({ row, onOpen }: { row: CatalogRow; onOpen: (id: string) => void }) {
  const kind = row.columns?.[0];
  return (
    <NavigationRow
      href={row.href}
      onNavigate={() => onOpen(row.id)}
      muted={row.muted}
      tour={row.tour}
      leading={<RowIcon icon={row.icon} />}
      title={row.title}
      badges={row.status?.map((state) => (
        <StatusBadge
          key={state.label}
          label={state.label}
          tone={state.tone === "bad" ? "bad" : state.tone === "warn" ? "warn" : "neutral"}
        />
      ))}
      subtitle={
        <>
          <span className="font-mono">{row.address}</span>
          {row.detail && <> · {row.detail}</>}
        </>
      }
      value={
        kind && (
          <span className="max-md:sr-only">
            {kind.label}
            {kind.sub && ` ${kind.sub}`}
          </span>
        )
      }
    />
  );
}
