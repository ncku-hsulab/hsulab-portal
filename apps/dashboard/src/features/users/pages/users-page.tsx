import { ChevronRight, Loader2, Plus, Search, UserX, UsersRound } from "lucide-react";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { getUsers } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { CardItem } from "@/components/filter-tabs";
import { InitialAvatar } from "@/components/initial-avatar";
import { DataState, EmptyState, Notice, PageHeader, RefreshButton } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { queryClient } from "@/lib/query-client";
import {
  NewUserView,
  statusLabel,
  UserSectionView,
  UserView,
  useUser,
} from "../components/user-views";
import { useUserPages, viewDepth, viewPath, type View } from "../lib/views";

/** 帳號與角色: the account list, one page per account, one page per change, and new account. */
export function UsersPage({
  currentUserId,
  onMeChanged,
}: {
  currentUserId: string;
  onMeChanged: () => Promise<void>;
}) {
  const { view, go, replace, back } = useUserPages();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["admin"] });
  let content: React.ReactNode;
  if (view.name === "user" || view.name === "section")
    content = (
      <AccountPages
        key={view.id}
        view={view}
        currentUserId={currentUserId}
        go={go}
        replace={replace}
        back={back}
        onChanged={refresh}
        onMeChanged={onMeChanged}
      />
    );
  else if (view.name === "new")
    content = (
      <NewUserView
        back={() => back({ name: "list" })}
        onCreated={(user) => {
          refresh();
          replace({ name: "user", id: user.id });
        }}
      />
    );
  else content = <UserList go={go} />;
  return (
    <ViewTransition viewKey={viewPath(view)} depth={viewDepth(view)} className="max-w-3xl">
      {content}
    </ViewTransition>
  );
}

function AccountPages({
  view,
  currentUserId,
  go,
  replace,
  back,
  onChanged,
  onMeChanged,
}: {
  view: Extract<View, { id: string }>;
  currentUserId: string;
  go: (view: View) => void;
  replace: (view: View) => void;
  back: (parent: View) => void;
  onChanged: () => void;
  onMeChanged: () => Promise<void>;
}) {
  const [resource, reload] = useUser(view.id);
  if (resource.status !== "ready")
    return resource.status === "error" ? (
      <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
        <UserX className="mb-3 size-8 text-muted-foreground" aria-hidden />
        <p className="mb-5 font-medium">{resource.message}</p>
        <Button
          variant="outline"
          className="rounded-full"
          onClick={() => replace({ name: "list" })}
        >
          回到帳號與角色
        </Button>
      </div>
    ) : (
      <DataState status="loading" onRetry={reload} rows={3} />
    );
  const user = resource.value;
  if (view.name === "section")
    return (
      <UserSectionView
        key={`${user.id}:${view.section}`}
        user={user}
        section={view.section}
        currentUserId={currentUserId}
        onMeChanged={onMeChanged}
        back={() => back({ name: "user", id: user.id })}
        onChanged={() => {
          reload();
          onChanged();
        }}
      />
    );
  return (
    <UserView
      user={user}
      currentUserId={currentUserId}
      go={go}
      back={() => back({ name: "list" })}
    />
  );
}

/** Search and page through accounts; one line each, state first. */
function UserList({ go }: { go: (view: View) => void }) {
  const [appliedQuery, setAppliedQuery] = useState("");
  const [resource, reloadFirst] = useResource(
    useCallback(
      async (signal: AbortSignal) => ({
        query: appliedQuery,
        page: await getUsers(appliedQuery, undefined, signal),
      }),
      [appliedQuery],
    ),
    ["admin", "users", appliedQuery],
    true,
  );
  const [extra, setExtra] = useState<{
    query: string;
    items: AdminUser[];
    nextCursor: string | null;
  } | null>(null);
  const [pageBusy, setPageBusy] = useState(false);
  const [pageError, setPageError] = useState("");
  const listRevision = useRef(0);
  const [query, setQuery] = useState("");

  function reload() {
    listRevision.current++;
    setExtra(null);
    setPageBusy(false);
    setPageError("");
    reloadFirst();
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    listRevision.current++;
    setExtra(null);
    setPageError("");
    const next = query.trim();
    if (next === appliedQuery) reloadFirst();
    else setAppliedQuery(next);
  }

  const firstPage = resource.status === "ready" ? resource.value.page : null;
  const more = extra?.query === appliedQuery ? extra : null;
  const users = firstPage ? [...firstPage.items, ...(more?.items ?? [])] : [];
  const nextCursor =
    resource.status === "ready" && resource.value.query === appliedQuery
      ? more
        ? more.nextCursor
        : (firstPage?.nextCursor ?? null)
      : null;

  async function loadMore() {
    if (!nextCursor || pageBusy) return;
    const revision = listRevision.current;
    const cursor = nextCursor;
    setPageBusy(true);
    setPageError("");
    try {
      const page = await getUsers(appliedQuery, cursor);
      if (revision !== listRevision.current) return;
      setExtra((current) => ({
        query: appliedQuery,
        items: [...(current?.query === appliedQuery ? current.items : []), ...page.items],
        nextCursor: page.nextCursor,
      }));
    } catch (error) {
      if (revision === listRevision.current)
        setPageError(errorMessage(error, "無法載入更多帳號。"));
    } finally {
      if (revision === listRevision.current) setPageBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="帳號與角色"
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button className="rounded-full" onClick={() => go({ name: "new" })}>
              <Plus />
              新增帳號
            </Button>
          </>
        }
      />
      <form onSubmit={search} className="relative mb-5">
        <label htmlFor="users-search" className="sr-only">
          搜尋帳號
        </label>
        <Search
          className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          id="users-search"
          type="search"
          enterKeyHint="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜尋姓名、帳號或 Email"
          maxLength={100}
          className="h-12 rounded-full bg-card pl-11 text-[15px]"
        />
      </form>
      {resource.status !== "ready" || !firstPage ? (
        <DataState
          status={resource.status === "ready" ? "loading" : resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : users.length === 0 ? (
        <EmptyState
          icon={<UsersRound />}
          title={appliedQuery ? "沒有符合的帳號" : "尚無帳號"}
          description={appliedQuery ? "換個關鍵字試試。" : "新增帳號後會出現在這裡。"}
        />
      ) : (
        <ul
          aria-busy={resource.refreshing}
          aria-label={`帳號，已載入 ${users.length} 筆`}
          className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card"
        >
          {users.map((user, index) => (
            <CardItem key={user.id} index={index}>
              <a
                href={viewPath({ name: "user", id: user.id })}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
                    return;
                  event.preventDefault();
                  go({ name: "user", id: user.id });
                }}
                className="group flex min-h-16 w-full items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-accent/60"
              >
                <InitialAvatar name={user.displayName} className="size-10" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{user.displayName}</span>
                  <span className="block truncate text-[13px] text-muted-foreground">
                    @{user.username}
                  </span>
                </span>
                {user.status !== "ACTIVE" && (
                  <StatusBadge label={statusLabel[user.status]} tone="warn" />
                )}
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
              </a>
            </CardItem>
          ))}
        </ul>
      )}
      {nextCursor && firstPage && (
        <div className="mt-5 flex justify-center">
          <Button
            variant="outline"
            className="rounded-full"
            disabled={pageBusy}
            onClick={() => void loadMore()}
          >
            {pageBusy && <Loader2 className="animate-spin" />}
            {pageBusy ? "載入中…" : "載入更多"}
          </Button>
        </div>
      )}
      {pageError && (
        <Notice tone="error" className="mt-3">
          {pageError}
        </Notice>
      )}
    </>
  );
}
