import { KeyRound, Plus } from "lucide-react";
import { NavAddButton } from "@ncku-hsulab/ui/nav-actions";
import { useEffect, useState } from "react";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { EmptyState, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Section } from "@ncku-hsulab/ui/list";
import { TabIntro } from "@ncku-hsulab/ui/tab-intro";
import { Button } from "@ncku-hsulab/ui/button";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useListQuery } from "@/hooks/use-list-query";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import {
  getApiTokens,
  apiTokenEnded,
  type ApiTokenList,
  type CreatedApiToken,
} from "@/features/api-tokens/client";
import {
  ApiTokenRow,
  ApiTokenView,
  ChooseKindView,
  CreatedApiTokenView,
  NewApiTokenView,
} from "@/features/api-tokens/views";
import { getTokens, type AccessTokenList, type CreatedToken, type TokenScope } from "./client";
import {
  ended,
  filterTokens,
  isNarrowed,
  normalizeTokenQuery,
  tokenQueryDefaults,
  type TokenQuery,
} from "./filter";
import { CreatedView, NewTokenView } from "./new-token";
import { TokenView, type TokenPage } from "./token-detail";
import { TokenRow } from "./token-rows";
import { DocLink } from "@/features/docs/doc-link";

type View =
  | { name: "overview" }
  /** 新增 on the person's own page: which kind. */
  | { name: "choose" }
  /** A route access token (a service token for administrators). */
  | { name: "new" }
  | { name: "created" }
  | { name: "token"; id: string; page: TokenPage }
  /** A route access token right after 輪替: its new secret, once. */
  | { name: "rotated"; id: string }
  | { name: "new-api" }
  | { name: "created-api" }
  | { name: "api"; id: string }
  | { name: "rotated-api"; id: string };

/** The URL scheme of one scope's pages; module-level, so `useNestedPages` gets stable functions. */
function router(base: string) {
  const own = base === "/security/tokens";
  const uuid = /^[0-9a-f-]{36}$/;
  const parse = (pathname: string): View => {
    const parts = pathname.slice(base.length).split("/").filter(Boolean);
    if (parts[0] === "new") {
      if (own && parts[1] === "api")
        return parts[2] === "done" ? { name: "created-api" } : { name: "new-api" };
      if (own && parts[1] === "route") return { name: "new" };
      if (parts[1] === "done") return { name: "created" };
      return own ? { name: "choose" } : { name: "new" };
    }
    if (parts[0] === "a" && parts[1] && uuid.test(parts[1]))
      return own && parts[2] === "new"
        ? { name: "rotated-api", id: parts[1] }
        : { name: "api", id: parts[1] };
    if (parts[0] === "t" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1]))
      return parts[2] === "new"
        ? { name: "rotated", id: parts[1] }
        : {
            name: "token",
            id: parts[1],
            page: parts[2] === "activity" ? "activity" : "overview",
          };
    return { name: "overview" };
  };
  const toPath = (view: View): string => {
    switch (view.name) {
      case "overview":
        return base;
      case "choose":
        return `${base}/new`;
      case "new":
        return own ? `${base}/new/route` : `${base}/new`;
      case "created":
        return `${base}/new/done`;
      case "new-api":
        return `${base}/new/api`;
      case "created-api":
        return `${base}/new/api/done`;
      case "api":
        return `${base}/a/${view.id}`;
      case "rotated-api":
        return `${base}/a/${view.id}/new`;
      case "token":
        return `${base}/t/${view.id}${view.page === "activity" ? "/activity" : ""}`;
      case "rotated":
        return `${base}/t/${view.id}/new`;
    }
  };
  return { parse, toPath };
}
const routers = { me: router("/security/tokens"), admin: router("/admin/tokens") };

/** Where the list sits: 我的工作區 › 帳號安全 › 權杖, or 管理主控台 › 權杖. */
const listCrumbs: Record<TokenScope, Crumb[]> = {
  me: [
    { label: "我的工作區", href: "/" },
    { label: "帳號安全", href: "/security" },
    { label: "權杖", href: "/security/tokens" },
  ],
  admin: [
    { label: "管理主控台", href: "/admin" },
    { label: "權杖", href: "/admin/tokens" },
  ],
};

/**
 * 權杖: two kinds, kept apart. API 權杖 call the Portal API as their owner (scoped); 路由存取權杖
 * pass a route's gateway (personal, or service tokens for administrators). The person's own
 * page (`me`, a tab of 帳號安全) or everyone's (`admin`): the list in two groups, 新增 (which
 * kind → fill in → review → the one-time secret → the new token) and one page per token.
 */
function TokensPage({ scope }: { scope: TokenScope }) {
  const { parse, toPath } = routers[scope];
  const { view, go, replace, back } = useNestedPages(parse, toPath);
  const [resource, reload] = useResource(
    (signal) => getTokens(scope, signal),
    ["access-tokens", scope],
    true,
    true,
  );
  const [apiResource, reloadApi] = useResource(
    (signal) => getApiTokens(scope, signal),
    ["api-tokens", scope],
    true,
    true,
  );
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [createdApi, setCreatedApi] = useState<CreatedApiToken | null>(null);
  const admin = scope === "admin";
  // The list crumb goes back through history when we came from it.
  const crumbs = (...levels: Crumb[]): Crumb[] => {
    const list = listCrumbs[scope];
    return [
      ...list.slice(0, -1),
      { ...list.at(-1)!, onNavigate: () => back({ name: "overview" }) },
      ...levels,
    ];
  };

  const pending = resource.status !== "ready" ? resource : apiResource;
  const rows = useRememberedCount(
    `tokens/${scope}`,
    resource.status === "ready" && apiResource.status === "ready"
      ? resource.value.items.length + apiResource.value.items.length
      : undefined,
    3,
  );
  const skeleton = <ListSkeleton variant="navigation" caption rows={rows} />;
  // Both returns keep one PageState in the same place, so a placeholder that appeared keeps its
  // minimum and the list fades in over it. The admin list's header is real while loading.
  if (resource.status !== "ready" || apiResource.status !== "ready")
    return (
      <>
        {admin && <PageHeader phoneTitle="bar" breadcrumbs={listCrumbs.admin} title="權杖" />}
        <PageState
          status={pending.status === "ready" ? "loading" : pending.status}
          message={pending.status === "error" ? pending.message : undefined}
          onRetry={() => {
            reload();
            reloadApi();
          }}
          skeleton={skeleton}
        />
      </>
    );
  const data = resource.value;
  const apiData = apiResource.value;
  const token = view.name === "token" ? data.items.find((item) => item.id === view.id) : undefined;
  const apiToken =
    view.name === "api" || view.name === "rotated-api"
      ? apiData.items.find((item) => item.id === view.id)
      : undefined;
  const here = (label: string) => ({ label, href: toPath(view) });
  let content: React.ReactNode;
  if (view.name === "choose")
    content = (
      <ChooseKindView
        crumbs={crumbs(here("新增權杖"))}
        canRoute={data.routes.length > 0}
        apiHref={toPath({ name: "new-api" })}
        routeHref={toPath({ name: "new" })}
        onApi={() => go({ name: "new-api" })}
        onRoute={() => go({ name: "new" })}
      />
    );
  else if (view.name === "new-api")
    content = (
      <NewApiTokenView
        list={apiData}
        crumbs={crumbs(here("新 API 權杖"))}
        onCreated={(result) => {
          setCreatedApi(result);
          reloadApi();
          replace({ name: "created-api" });
        }}
      />
    );
  else if (view.name === "created-api" || view.name === "rotated-api")
    content =
      createdApi && (view.name === "created-api" || createdApi.item.id === view.id) ? (
        <CreatedApiTokenView
          created={createdApi}
          rotated={view.name === "rotated-api"}
          crumbs={crumbs(here(view.name === "rotated-api" ? "新權杖" : "權杖已建立"))}
          done={() => replace({ name: "api", id: createdApi.item.id })}
        />
      ) : (
        <Gone
          crumbs={crumbs(here("權杖已建立"))}
          text="權杖只在建立時顯示一次"
          back={() => replace({ name: "overview" })}
        />
      );
  else if (view.name === "api")
    content = apiToken ? (
      <ApiTokenView
        scope={scope}
        token={apiToken}
        list={apiData.scopes}
        crumbs={crumbs({ label: apiToken.name, href: toPath(view) })}
        onRotated={(result) => {
          setCreatedApi(result);
          replace({ name: "rotated-api", id: result.item.id });
        }}
        onRevoked={() => replace({ name: "api", id: apiToken.id })}
        reload={reloadApi}
      />
    ) : (
      <Gone
        crumbs={crumbs(here("找不到"))}
        text="找不到這個權杖"
        back={() => replace({ name: "overview" })}
      />
    );
  else if (view.name === "new")
    content = (
      <NewTokenView
        scope={scope}
        data={data}
        crumbs={crumbs(here(admin ? "建立服務權杖" : "建立路由存取權杖"))}
        onCreated={(result) => {
          setCreated(result);
          reload();
          replace({ name: "created" });
        }}
      />
    );
  else if (view.name === "created")
    content = created ? (
      <CreatedView
        created={created}
        crumbs={crumbs(here("權杖已建立"))}
        done={() => replace({ name: "token", id: created.item.id, page: "overview" })}
      />
    ) : (
      <Gone
        crumbs={crumbs(here("權杖已建立"))}
        text="權杖只在建立時顯示一次"
        back={() => replace({ name: "overview" })}
      />
    );
  else if (view.name === "rotated")
    content =
      created && created.item.id === view.id ? (
        <CreatedView
          created={created}
          rotated
          crumbs={crumbs(here("新權杖"))}
          done={() => replace({ name: "token", id: created.item.id, page: "overview" })}
        />
      ) : (
        <Gone
          crumbs={crumbs(here("新權杖"))}
          text="新的密鑰只在輪替後顯示一次"
          back={() => replace({ name: "token", id: view.id, page: "overview" })}
        />
      );
  else if (view.name === "token")
    content = token ? (
      <TokenView
        scope={scope}
        token={token}
        page={view.page}
        crumbs={crumbs({ label: token.name, href: toPath({ ...view, page: "overview" }) })}
        pageHref={(page) => toPath({ ...view, page })}
        onPage={(page) => replace({ ...view, page })}
        onRotated={(result) => {
          setCreated(result);
          replace({ name: "rotated", id: result.item.id });
        }}
        onRevoked={() => replace({ ...view, page: "overview" })}
        reload={reload}
      />
    ) : (
      <Gone
        crumbs={crumbs(here("找不到"))}
        text="找不到這個權杖"
        back={() => replace({ name: "overview" })}
      />
    );
  else
    content = (
      <TokenList
        scope={scope}
        data={data}
        apiData={apiData}
        refreshing={resource.refreshing || apiResource.refreshing}
        open={(id) => go({ name: "token", id, page: "overview" })}
        openApi={(id) => go({ name: "api", id })}
        create={() => go({ name: admin ? "new" : "choose" })}
        href={(id) => toPath({ name: "token", id, page: "overview" })}
        apiHref={(id) => toPath({ name: "api", id })}
      />
    );
  // A token's two tabs share one key: its SectionLayout keeps the header and tabs and moves
  // between them.
  const viewKey = view.name === "token" ? `token/${view.id}` : toPath(view);
  const depth =
    view.name === "overview"
      ? 0
      : view.name === "created" || view.name === "created-api" || view.name === "new-api"
        ? 2
        : view.name === "rotated-api" || view.name === "rotated"
          ? 2
          : view.name === "new" && !admin
            ? 2
            : 1;
  return (
    <>
      {null}
      <PageState status="ready" skeleton={skeleton}>
        <ViewTransition viewKey={viewKey} depth={depth}>
          {content}
        </ViewTransition>
      </PageState>
    </>
  );
}

export const MyTokensPage = () => <TokensPage scope="me" />;
export const AdminTokensPage = () => <TokensPage scope="admin" />;

function Gone({ crumbs, text, back }: { crumbs: Crumb[]; text: string; back: () => void }) {
  return (
    <>
      <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title="權杖" />
      <EmptyState
        title={text}
        action={
          <Button variant="outline" className="rounded-full" onClick={back}>
            回到權杖
          </Button>
        }
      />
    </>
  );
}

/** Shown with search, filters and sort once a list is longer than a glance. */
const TOOLBAR_FROM = 6;

function TokenList({
  scope,
  data,
  apiData,
  refreshing,
  open,
  openApi,
  create,
  href,
  apiHref,
}: {
  scope: TokenScope;
  data: AccessTokenList;
  apiData: ApiTokenList;
  refreshing: boolean;
  open: (id: string) => void;
  openApi: (id: string) => void;
  create: () => void;
  href: (id: string) => string;
  apiHref: (id: string) => string;
}) {
  const admin = scope === "admin";
  const [raw, setQuery] = useListQuery(tokenQueryDefaults);
  const query = normalizeTokenQuery(raw);
  // Rows rise in once, on the first view; filters show them at once.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), 600);
    return () => window.clearTimeout(timer);
  }, []);
  const shown = filterTokens(data.items, query);
  const live = shown.filter((item) => !ended(item));
  const gone = shown.filter((item) => ended(item));
  const needle = query.q.trim().toLowerCase();
  const apiShown = apiData.items
    .filter(
      (item) =>
        !needle ||
        item.name.toLowerCase().includes(needle) ||
        item.prefix.toLowerCase().includes(needle) ||
        (admin && item.owner.displayName.toLowerCase().includes(needle)),
    )
    .filter((item) =>
      query.state === "ended"
        ? apiTokenEnded(item)
        : query.state === "active" || query.state === "attention"
          ? !apiTokenEnded(item)
          : true,
    );
  const apiLive = apiShown.filter((item) => !apiTokenEnded(item));
  const apiGone = apiShown.filter((item) => apiTokenEnded(item));
  const total = data.items.length + apiData.items.length;
  // Administrators create service tokens only (never someone's API token).
  const canCreate = !admin || data.routes.length > 0;
  const createButton = canCreate && (
    <NavAddButton label={admin ? "新增服務權杖" : "新增權杖"} onClick={create} />
  );
  const intro = admin ? (
    <PageHeader
      phoneTitle="bar"
      breadcrumbs={listCrumbs.admin}
      title="權杖"
      info={
        <>
          所有人的 API
          權杖與路由存取權杖，以及服務權杖。管理員可以撤銷別人的權杖，但看不到權杖內容。{" "}
          <DocLink topic="tokens" variant="info" />
        </>
      }
      refreshing={refreshing}
      actions={createButton || undefined}
    />
  ) : (
    <TabIntro
      info={
        <>
          API 權杖讓腳本呼叫 Portal API；路由存取權杖讓程式通過自架服務路由的登入保護。{" "}
          <DocLink topic="tokens" section="compare" variant="info" />
        </>
      }
      actions={createButton || undefined}
    />
  );
  const rows = (items: typeof shown) =>
    items.map((item, index) => (
      <TokenRow
        key={item.id}
        token={item}
        admin={admin}
        href={href(item.id)}
        onOpen={() => open(item.id)}
        index={index}
        appear={!settled}
      />
    ));
  const apiRows = (items: typeof apiShown) =>
    items.map((item, index) => (
      <ApiTokenRow
        key={item.id}
        token={item}
        list={apiData.scopes}
        admin={admin}
        href={apiHref(item.id)}
        onOpen={() => openApi(item.id)}
        index={index}
        appear={!settled}
      />
    ));
  const anyShown = shown.length + apiShown.length > 0;
  return (
    <>
      {intro}
      {total >= TOOLBAR_FROM && (
        <ListToolbar
          search={{
            value: query.q,
            onChange: (q) => setQuery({ q }),
            placeholder: admin ? "搜尋名稱、擁有者或應用" : "搜尋名稱或應用",
          }}
          filters={[
            {
              label: "狀態",
              value: query.state,
              onChange: (state) => setQuery({ state: state as TokenQuery["state"] }),
              options: [
                { value: "all", label: "全部" },
                { value: "active", label: "使用中" },
                { value: "attention", label: "需要留意" },
                { value: "ended", label: "已失效" },
              ],
            },
          ]}
          sort={{
            value: query.sort,
            onChange: (sort) => setQuery({ sort: sort as TokenQuery["sort"] }),
            options: [
              { value: "created", label: "最新建立" },
              { value: "used", label: "最近使用" },
              { value: "name", label: "名稱" },
            ],
          }}
        />
      )}
      {total === 0 ? (
        <EmptyState
          icon={<KeyRound />}
          title="還沒有權杖"
          info={
            admin
              ? "成員建立的權杖與服務權杖會列在這裡。"
              : "API 權杖讓腳本呼叫 Portal API；路由存取權杖讓程式通過路由的登入保護。"
          }
          action={
            canCreate && (
              <Button className="rounded-full" onClick={create}>
                <Plus />
                {admin ? "建立服務權杖" : "建立權杖"}
              </Button>
            )
          }
        />
      ) : !anyShown ? (
        <EmptyState
          title={query.q.trim() ? `找不到「${query.q.trim()}」` : "沒有符合的權杖"}
          action={
            isNarrowed(query) && (
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ q: "", state: "all" })}
              >
                清除篩選
              </Button>
            )
          }
        />
      ) : (
        <>
          {apiLive.length > 0 && (
            <Section
              caption={`API 權杖 · ${apiLive.length}`}
              info="以擁有者的身分呼叫 Portal API，只能做建立時勾選的事，沒有管理員權限。"
            >
              {apiRows(apiLive)}
            </Section>
          )}
          {live.length > 0 && (
            <Section
              caption={`路由存取權杖 · ${live.length}`}
              info="通過自架服務路由的登入保護；每個權杖只開啟它列出的路由。"
            >
              {rows(live)}
            </Section>
          )}
          {apiGone.length + gone.length > 0 && (
            <Section caption={`已失效 · ${apiGone.length + gone.length}`}>
              {apiRows(apiGone)}
              {rows(gone)}
            </Section>
          )}
        </>
      )}
    </>
  );
}
