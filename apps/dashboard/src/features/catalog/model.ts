import { Bookmark, HardDrive, KeyRound, Route, Waypoints, type LucideIcon } from "lucide-react";
import type { AdminApp } from "@/api/contract";
import { DEFAULT_CATEGORY, sortCategories } from "@/lib/application-category";

/**
 * 應用目錄 and 應用路由 list the same things: every entry is an app, and some of them are
 * served by a route or owned by the NAS settings. The kind says which, wherever it is shown.
 */
export type ItemKind = "bookmark" | "sso" | "route" | "nas" | "gateway";

export const kindMeta: Record<
  ItemKind,
  { label: string; icon: LucideIcon; text: string; tile: string }
> = {
  bookmark: {
    label: "書籤",
    icon: Bookmark,
    text: "text-kind-bookmark",
    tile: "bg-kind-bookmark/10 text-kind-bookmark",
  },
  sso: {
    label: "單一登入",
    icon: KeyRound,
    text: "text-kind-sso",
    tile: "bg-kind-sso/10 text-kind-sso",
  },
  route: {
    label: "路由",
    icon: Route,
    text: "text-kind-route",
    tile: "bg-kind-route/10 text-kind-route",
  },
  nas: {
    label: "NAS",
    icon: HardDrive,
    text: "text-kind-nas",
    tile: "bg-kind-nas/10 text-kind-nas",
  },
  gateway: {
    label: "前置驗證",
    icon: Waypoints,
    text: "text-kind-gateway",
    tile: "bg-kind-gateway/10 text-kind-gateway",
  },
};

type KindSource = Pick<AdminApp, "type" | "managedBy">;

export function kindOf(app: KindSource): ItemKind {
  if (app.managedBy === "nas") return "nas";
  // A route's app is a bookmark (public) or forward-auth entry; the route decides which.
  if (app.managedBy === "app-route") return "route";
  if (app.type === "OIDC" || app.type === "SAML") return "sso";
  return app.type === "FORWARD_AUTH" ? "gateway" : "bookmark";
}

/** The label shown next to the name: 單一登入 says which protocol. */
export function kindLabel(app: KindSource): string {
  const kind = kindOf(app);
  return kind === "sso" ? `單一登入 · ${app.type}` : kindMeta[kind].label;
}

export type KindFilter = "all" | Exclude<ItemKind, "nas">;
/** The NAS app signs in with OIDC, so it is found under 單一登入. */
const filterOf = (kind: ItemKind): Exclude<KindFilter, "all"> => (kind === "nas" ? "sso" : kind);

export type CatalogFilter = {
  /** Matches the name or the address, ignoring case. */
  query: string;
  kind: KindFilter;
  category: string | null;
  mine: boolean;
};
export const noFilter: CatalogFilter = { query: "", kind: "all", category: null, mine: false };

/** Whether anything narrows the list (the search box included). */
export const isFiltered = (filter: CatalogFilter) =>
  filter.query.trim() !== "" || filter.kind !== "all" || filter.category !== null || filter.mine;

/** 全部 plus each kind that has at least one entry, in a fixed order. */
export function kindFilters(apps: KindSource[]): { value: KindFilter; label: string }[] {
  const present = new Set(apps.map((app) => filterOf(kindOf(app))));
  const order: Exclude<KindFilter, "all">[] = ["bookmark", "sso", "route", "gateway"];
  return [
    { value: "all", label: "全部" },
    ...order
      .filter((kind) => present.has(kind))
      .map((kind) => ({ value: kind, label: kindMeta[kind].label })),
  ];
}

export function filterApps<
  T extends KindSource & Pick<AdminApp, "category" | "owner" | "name" | "url">,
>(apps: T[], filter: CatalogFilter, viewerId: string): T[] {
  const term = filter.query.trim().toLocaleLowerCase();
  return apps.filter(
    (app) =>
      (filter.kind === "all" || filterOf(kindOf(app)) === filter.kind) &&
      (filter.category === null || app.category === filter.category) &&
      (!filter.mine || app.owner?.id === viewerId) &&
      (!term || `${app.name} ${hostOf(app.url)}`.toLocaleLowerCase().includes(term)),
  );
}

/**
 * One category list for every picker and filter: the server's shared list plus any category
 * still in use, by name, with 未分類 (where new entries go) always offered and last.
 */
export function mergeCategories(
  shared: readonly string[],
  apps: readonly Pick<AdminApp, "category">[],
): string[] {
  return sortCategories([...shared, ...apps.map((app) => app.category), DEFAULT_CATEGORY]);
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
