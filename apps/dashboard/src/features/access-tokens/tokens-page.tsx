import { KeyRound, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import type { Crumb } from "@/components/breadcrumbs";
import { ListToolbar } from "@/components/list-toolbar";
import {
  DataState,
  EmptyState,
  NavButton,
  Notice,
  PageHeader,
  RefreshButton,
} from "@/components/page-layout";
import { Rows } from "@/components/rows";
import { Group } from "@/components/settings-page";
import { TabIntro } from "@/components/tab-intro";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { useListQuery } from "@/hooks/use-list-query";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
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

type View =
  | { name: "overview" }
  | { name: "new" }
  | { name: "created" }
  | { name: "token"; id: string; page: TokenPage };

/** The URL scheme of one scope's pages; module-level, so `useNestedPages` gets stable functions. */
function router(base: string) {
  const parse = (pathname: string): View => {
    const parts = pathname.slice(base.length).split("/").filter(Boolean);
    if (parts[0] === "new") return parts[1] === "done" ? { name: "created" } : { name: "new" };
    if (parts[0] === "t" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1]))
      return {
        name: "token",
        id: parts[1],
        page: parts[2] === "activity" ? "activity" : "overview",
      };
    return { name: "overview" };
  };
  const toPath = (view: View) =>
    view.name === "overview"
      ? base
      : view.name === "new"
        ? `${base}/new`
        : view.name === "created"
          ? `${base}/new/done`
          : `${base}/t/${view.id}${view.page === "activity" ? "/activity" : ""}`;
  return { parse, toPath };
}
const routers = { me: router("/security/tokens"), admin: router("/admin/tokens") };

/** Where the list sits: 我的工作區 › 帳號安全 › 存取權杖, or 管理主控台 › 存取權杖. */
const listCrumbs: Record<TokenScope, Crumb[]> = {
  me: [
    { label: "我的工作區", href: "/" },
    { label: "帳號安全", href: "/security" },
    { label: "存取權杖", href: "/security/tokens" },
  ],
  admin: [
    { label: "管理主控台", href: "/admin" },
    { label: "存取權杖", href: "/admin/tokens" },
  ],
};

/**
 * Access tokens: the person's own (`me`, a tab of 帳號安全) or everyone's plus service tokens
 * (`admin`). The list, 建立權杖 (fill in → review → the one-time secret → the new token) and one
 * page per token with 概覽 · 活動.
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
  const [created, setCreated] = useState<CreatedToken | null>(null);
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

  if (resource.status !== "ready") {
    const state = (
      <DataState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
      />
    );
    return admin ? (
      <>
        <PageHeader phoneTitle="bar" breadcrumbs={listCrumbs.admin} title="存取權杖" />
        {state}
      </>
    ) : (
      state
    );
  }
  const data = resource.value;
  const token = view.name === "token" ? data.items.find((item) => item.id === view.id) : undefined;
  const here = (label: string) => ({ label, href: toPath(view) });
  let content: React.ReactNode;
  if (view.name === "new")
    content = (
      <NewTokenView
        scope={scope}
        data={data}
        crumbs={crumbs(here(admin ? "建立服務權杖" : "建立權杖"))}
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
  else if (view.name === "token")
    content = token ? (
      <TokenView
        scope={scope}
        token={token}
        page={view.page}
        crumbs={crumbs({ label: token.name, href: toPath({ ...view, page: "overview" }) })}
        pageHref={(page) => toPath({ ...view, page })}
        onPage={(page) => replace({ ...view, page })}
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
        refreshing={resource.refreshing}
        reload={reload}
        open={(id) => go({ name: "token", id, page: "overview" })}
        create={() => go({ name: "new" })}
        href={(id) => toPath({ name: "token", id, page: "overview" })}
      />
    );
  // A token's two tabs share one key: switching keeps its header and tabs, with no slide.
  const viewKey = view.name === "token" ? `token/${view.id}` : toPath(view);
  return (
    <ViewTransition
      viewKey={viewKey}
      depth={view.name === "overview" ? 0 : view.name === "created" ? 2 : 1}
    >
      {content}
    </ViewTransition>
  );
}

export const MyTokensPage = () => <TokensPage scope="me" />;
export const AdminTokensPage = () => <TokensPage scope="admin" />;

function Gone({ crumbs, text, back }: { crumbs: Crumb[]; text: string; back: () => void }) {
  return (
    <>
      <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title="存取權杖" />
      <EmptyState
        title={text}
        action={
          <Button variant="outline" className="rounded-full" onClick={back}>
            回到存取權杖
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
  refreshing,
  reload,
  open,
  create,
  href,
}: {
  scope: TokenScope;
  data: AccessTokenList;
  refreshing: boolean;
  reload: () => void;
  open: (id: string) => void;
  create: () => void;
  href: (id: string) => string;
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
  const createButton = admin ? (
    <NavButton strong={false} disabled={!data.routes.length} onClick={create}>
      新增
    </NavButton>
  ) : (
    <Button className="rounded-full" disabled={!data.routes.length} onClick={create}>
      <Plus />
      建立權杖
    </Button>
  );
  const intro = admin ? (
    <PageHeader
      phoneTitle="bar"
      breadcrumbs={listCrumbs.admin}
      title="存取權杖"
      info="所有人的個人權杖與服務權杖。服務權杖不屬於任何人，只能用在建立時選的應用。"
      refreshing={refreshing}
      actions={createButton}
    />
  ) : (
    <TabIntro actions={createButton}>讓工具與腳本直接呼叫應用的 API。</TabIntro>
  );
  const rows = (items: typeof shown, label: string) => (
    <Rows label={label}>
      {items.map((item, index) => (
        <TokenRow
          key={item.id}
          token={item}
          admin={admin}
          href={href(item.id)}
          onOpen={() => open(item.id)}
          index={index}
          appear={!settled}
        />
      ))}
    </Rows>
  );
  return (
    <>
      {intro}
      {!data.routes.length && <Notice className="mb-6">還沒有應用開放權杖。</Notice>}
      {data.items.length >= TOOLBAR_FROM && (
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
          trailing={<RefreshButton onClick={reload} refreshing={refreshing} />}
        />
      )}
      {data.items.length === 0 ? (
        <EmptyState
          icon={<KeyRound />}
          title="還沒有權杖"
          description={
            admin
              ? "服務權杖給實驗室的服務或排程使用，不屬於任何人。"
              : "建立一個權杖，讓腳本或工具（例如 Open WebUI）呼叫應用的 API。"
          }
          action={data.routes.length > 0 && createButton}
        />
      ) : shown.length === 0 ? (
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
          {live.length > 0 && (
            <Group title={`使用中 · ${live.length}`}>{rows(live, "使用中的權杖")}</Group>
          )}
          {gone.length > 0 && (
            <Group title={`已失效 · ${gone.length}`}>{rows(gone, "已失效的權杖")}</Group>
          )}
        </>
      )}
    </>
  );
}
