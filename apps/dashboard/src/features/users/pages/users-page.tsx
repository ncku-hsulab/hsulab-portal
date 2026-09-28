import { ChevronRight, Loader2, Plus, Search, UsersRound } from "lucide-react";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError, createUser, getUsers, updateUser, type UpdateUserInput } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { CardItem } from "@/components/filter-tabs";
import { InitialAvatar } from "@/components/initial-avatar";
import {
  DataState,
  EmptyState,
  NotConnected,
  Notice,
  PageHeader,
  RefreshButton,
} from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { CreateUserDialog } from "../components/create-user-dialog";
import { UpdateUserSheet } from "../components/update-user-sheet";

const statusLabel = { PENDING: "待啟用", ACTIVE: "啟用", DISABLED: "停用" } as const;
type Feedback = { kind: "success" | "error"; message: string; signIn?: boolean };

function failureFeedback(error: unknown): Feedback {
  return {
    kind: "error",
    message: error instanceof Error ? error.message : "帳號變更暫時無法完成。",
    signIn: error instanceof ApiError && error.status === 401,
  };
}

/** Central accounts: search, page through, create, and change status or roles. */
export function UsersPage({ currentUserId }: { currentUserId: string }) {
  const [appliedQuery, setAppliedQuery] = useState("");
  const [resource, reloadFirst] = useResource(
    useCallback(
      async (signal: AbortSignal) => ({
        query: appliedQuery,
        page: await getUsers(appliedQuery, undefined, signal),
      }),
      [appliedQuery],
    ),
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
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [createError, setCreateError] = useState<Feedback | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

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
    setPageBusy(false);
    setPageError("");
    const next = query.trim();
    if (next === appliedQuery) reloadFirst();
    else setAppliedQuery(next);
  }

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
        setPageError(error instanceof Error ? error.message : "無法載入更多帳號。");
    } finally {
      if (revision === listRevision.current) setPageBusy(false);
    }
  }

  async function create(input: Parameters<typeof createUser>[0]) {
    setBusy(true);
    setFeedback(null);
    try {
      await createUser(input);
      setCreating(false);
      toast.success("帳號已建立，請依後端啟用流程通知使用者。");
      reload();
      return true;
    } catch (error) {
      setCreateError(failureFeedback(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitUpdate(input: UpdateUserInput) {
    const target = users.find((user) => user.id === editingId);
    if (!target) return;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await updateUser(target.id, input);
      const changedSelf = updated.id === currentUserId;
      setEditingId(null);
      setFeedback({
        kind: "success",
        message: changedSelf
          ? `伺服器已更新「${updated.displayName}」並撤銷你的 sessions。請重新登入。`
          : `伺服器已更新「${updated.displayName}」並撤銷該成員的 sessions；正在重新讀取列表。`,
        signIn: changedSelf,
      });
      if (!changedSelf) reload();
    } catch (error) {
      setEditingId(null);
      setFeedback(failureFeedback(error));
    } finally {
      setBusy(false);
    }
  }

  const firstPage =
    resource.status === "ready" && resource.value.query === appliedQuery
      ? resource.value.page
      : null;
  const more = extra?.query === appliedQuery ? extra : null;
  const users = firstPage ? [...firstPage.items, ...(more?.items ?? [])] : [];
  const nextCursor = more ? more.nextCursor : (firstPage?.nextCursor ?? null);
  const editingUser = users.find((user) => user.id === editingId) ?? null;

  return (
    <>
      <PageHeader
        eyebrow="管理"
        title="帳號與角色"
        description="建立與維護中央帳號及平台角色。"
        actions={
          <Button
            className="rounded-full"
            onClick={() => {
              setCreating(true);
              setCreateError(null);
              setFeedback(null);
            }}
          >
            <Plus />
            新增帳號
          </Button>
        }
      />
      {feedback && (
        <Notice
          tone={feedback.kind === "error" ? "error" : "success"}
          className="mb-5"
          action={
            feedback.signIn && (
              <a href="/login" className="font-semibold underline underline-offset-4">
                重新登入
              </a>
            )
          }
        >
          {feedback.message}
        </Notice>
      )}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <form onSubmit={search} className="flex w-full max-w-md gap-2">
          <div className="relative block min-w-0 flex-1">
            <label htmlFor="users-search" className="sr-only">
              搜尋帳號
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="users-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜尋姓名、帳號或郵件"
              maxLength={100}
              className="h-10 rounded-full bg-card pl-10"
            />
          </div>
          <Button type="submit" variant="secondary" className="h-10 rounded-full">
            搜尋
          </Button>
        </form>
        <RefreshButton onClick={reload} />
      </div>

      {resource.status !== "ready" || !firstPage ? (
        <DataState
          status={resource.status === "ready" ? "loading" : resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : users.length === 0 ? (
        <EmptyState
          icon={<UsersRound />}
          title={appliedQuery ? "沒有符合的帳號" : "尚無帳號資料"}
          description={appliedQuery ? "請調整搜尋字詞。" : "目前 API 未回傳帳號。"}
        />
      ) : (
        <ul aria-label={`中央帳號列表，已載入 ${users.length} 筆`} className="grid gap-2">
          {users.map((user, index) => (
            <CardItem key={user.id} index={index}>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditingId(user.id);
                  setFeedback(null);
                }}
                className="group flex w-full items-center gap-4 rounded-2xl border border-border bg-card p-4 text-left shadow-soft transition-[border-color,box-shadow,transform] hover:-translate-y-px hover:border-primary/25 hover:shadow-float disabled:opacity-60 motion-reduce:hover:translate-y-0"
              >
                <InitialAvatar name={user.displayName} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{user.displayName}</span>
                    <span className="text-[13px] text-muted-foreground">@{user.username}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
                    {user.email}
                  </span>
                </span>
                <span className="hidden flex-wrap gap-1.5 sm:flex">
                  {user.roles.map((role) => (
                    <span
                      key={role}
                      className="rounded-full border border-border px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                    >
                      {role}
                    </span>
                  ))}
                </span>
                <StatusBadge
                  label={statusLabel[user.status]}
                  tone={user.status === "ACTIVE" ? "good" : "warn"}
                />
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
                <span className="sr-only">管理</span>
              </button>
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
            {pageBusy ? "載入中…" : "載入更多帳號"}
          </Button>
        </div>
      )}
      {pageError && (
        <Notice tone="error" className="mt-3">
          {pageError}
        </Notice>
      )}
      <div className="mt-8">
        <NotConnected
          title="其他帳號操作尚未接入"
          description="重設驗證方式與個別 session 撤銷尚無此頁可用的管理 API；目前不提供這些操作。"
        />
      </div>

      <CreateUserDialog
        open={creating}
        onOpenChange={setCreating}
        busy={busy}
        onSubmit={create}
        error={
          createError && (
            <Notice
              tone="error"
              action={
                createError.signIn && (
                  <a href="/login" className="font-semibold underline underline-offset-4">
                    重新登入
                  </a>
                )
              }
            >
              {createError.message}
            </Notice>
          )
        }
      />
      <UpdateUserSheet
        user={editingUser}
        busy={busy}
        onSubmit={submitUpdate}
        onClose={() => setEditingId(null)}
      />
    </>
  );
}
