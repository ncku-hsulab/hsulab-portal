import { Plus, UsersRound, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, createUser, getUsers, updateUser, type UpdateUserInput } from "../api/client";
import type { AdminUser } from "../api/contract";
import { useResource } from "../useResource";
import {
  ActionButton,
  DataState,
  EmptyState,
  NotConnected,
  PageHeading,
  Panel,
  RefreshButton,
  StatusPill,
} from "../ui";
import { UpdateUserPanel } from "./UpdateUserPanel";

const statusLabel = { PENDING: "待啟用", ACTIVE: "啟用", DISABLED: "停用" } as const;
type Feedback = { kind: "success" | "error"; message: string; signIn?: boolean };

function failureFeedback(error: unknown): Feedback {
  return {
    kind: "error",
    message: error instanceof Error ? error.message : "帳號變更暫時無法完成。",
    signIn: error instanceof ApiError && error.status === 401,
  };
}

export function AdminUsersPage({ currentUserId }: { currentUserId: string }) {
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
  const [showForm, setShowForm] = useState(false);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    if (editingId) document.getElementById("user-update-title")?.focus();
  }, [editingId]);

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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await createUser({
        username: username.trim(),
        email: email.trim(),
        displayName: displayName.trim(),
        roles: [role],
      });
      setFeedback({ kind: "success", message: "帳號已建立，請依後端啟用流程通知使用者。" });
      setShowForm(false);
      setUsername("");
      setEmail("");
      setDisplayName("");
      reload();
    } catch (error) {
      setFeedback(failureFeedback(error));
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
  const editingUser = users.find((user) => user.id === editingId);
  const feedbackBanner = feedback && (
    <div
      role={feedback.kind === "error" ? "alert" : "status"}
      className={`mb-5 flex flex-wrap items-center gap-4 rounded-xl border px-5 py-4 text-sm leading-6 ${feedback.kind === "error" ? "border-[#e9c5b9] bg-[#fff4f0] text-[#87412f]" : "border-[#c8d9bc] bg-[#edf5e6] text-[#355b3c]"}`}
    >
      <span className="flex-1">{feedback.message}</span>
      {feedback.signIn && (
        <a href="/login" className="font-semibold underline">
          重新登入
        </a>
      )}
    </div>
  );

  return (
    <>
      <PageHeading
        title="帳號與角色"
        description="建立與維護帳號及角色。"
        aside={
          <ActionButton
            onClick={() => {
              setShowForm((value) => !value);
              setEditingId(null);
              setFeedback(null);
            }}
          >
            <Plus size={16} aria-hidden="true" /> 新增帳號
          </ActionButton>
        }
      />
      {!editingUser && feedbackBanner}
      {showForm && (
        <Panel className="mb-7 p-6 sm:p-8">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold">新增中央帳號</h2>
              <p className="text-muted mt-2 text-sm">新帳號預設待啟用；這裡不會發送邀請信。</p>
            </div>
            <button
              type="button"
              aria-label="關閉新增帳號表單"
              onClick={() => setShowForm(false)}
              className="rounded-full p-2 hover:bg-paper"
            >
              <X size={19} aria-hidden="true" />
            </button>
          </div>
          <form onSubmit={submit} className="grid gap-5 sm:grid-cols-2">
            <label className="block text-sm font-medium">
              使用者名稱
              <input
                required
                minLength={3}
                maxLength={32}
                pattern="[a-zA-Z][a-zA-Z0-9._-]{2,31}"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="off"
                className="mt-2 w-full rounded-xl border border-line bg-white px-4 py-3 outline-none focus:border-[#8aad59]"
              />
            </label>
            <label className="block text-sm font-medium">
              顯示名稱
              <input
                required
                maxLength={120}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                className="mt-2 w-full rounded-xl border border-line bg-white px-4 py-3 outline-none focus:border-[#8aad59]"
              />
            </label>
            <label className="block text-sm font-medium">
              電子郵件
              <input
                required
                type="email"
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="off"
                className="mt-2 w-full rounded-xl border border-line bg-white px-4 py-3 outline-none focus:border-[#8aad59]"
              />
            </label>
            <label className="block text-sm font-medium">
              平台角色
              <select
                value={role}
                onChange={(event) => setRole(event.target.value as "member" | "admin")}
                className="mt-2 w-full rounded-xl border border-line bg-white px-4 py-3 outline-none focus:border-[#8aad59]"
              >
                <option value="member">member</option>
                <option value="admin">admin</option>
              </select>
            </label>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={busy}
                className="min-h-11 rounded-full bg-forest px-6 text-sm font-semibold text-white hover:bg-[#314536] disabled:opacity-50"
              >
                {busy ? "建立中…" : "建立帳號"}
              </button>
            </div>
          </form>
        </Panel>
      )}
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <form onSubmit={search} className="flex w-full max-w-lg gap-2">
          <label className="block min-w-0 flex-1">
            <span className="sr-only">搜尋帳號</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜尋姓名、帳號或郵件"
              maxLength={100}
              className="w-full rounded-full border border-line bg-surface px-5 py-3 text-sm outline-none focus:border-[#8aad59]"
            />
          </label>
          <button
            type="submit"
            className="min-h-11 rounded-full bg-forest px-5 text-sm font-semibold text-white"
          >
            搜尋
          </button>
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
          title={appliedQuery ? "沒有符合的帳號" : "尚無帳號資料"}
          description={appliedQuery ? "請調整搜尋字詞。" : "目前 API 未回傳帳號。"}
        />
      ) : (
        <section
          className="overflow-x-auto rounded-lg bg-surface"
          role="region"
          aria-label="帳號清單，可橫向捲動"
          tabIndex={0}
        >
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <caption className="sr-only">中央帳號列表，已載入 {users.length} 筆</caption>
            <thead>
              <tr className="text-muted border-b border-line text-xs">
                <th scope="col" className="px-6 py-4 font-medium">
                  成員
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  郵件
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  角色
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  狀態
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-b border-line last:border-0">
                  <th scope="row" className="px-6 py-5 font-semibold">
                    {user.displayName}
                    <span className="text-muted mt-1 block text-xs font-normal">
                      @{user.username}
                    </span>
                  </th>
                  <td className="text-muted px-6 py-5">{user.email}</td>
                  <td className="px-6 py-5">{user.roles.join(", ") || "—"}</td>
                  <td className="px-6 py-5">
                    <StatusPill
                      label={statusLabel[user.status]}
                      tone={user.status === "ACTIVE" ? "good" : "warn"}
                    />
                  </td>
                  <td className="px-6 py-5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEditingId(user.id);
                        setShowForm(false);
                        setFeedback(null);
                      }}
                      className="min-h-10 rounded-full border border-line px-4 text-sm font-semibold text-[#355b3c] hover:bg-paper disabled:opacity-50"
                    >
                      管理
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {nextCursor && firstPage && (
        <div className="mt-5 text-center">
          <button
            type="button"
            disabled={pageBusy}
            onClick={() => void loadMore()}
            className="min-h-11 rounded-full border border-line px-6 text-sm font-semibold disabled:opacity-50"
          >
            {pageBusy ? "載入中…" : "載入更多帳號"}
          </button>
        </div>
      )}
      {pageError && (
        <p role="alert" className="mt-3 text-sm text-[#87412f]">
          {pageError}
        </p>
      )}
      {editingUser && feedbackBanner}
      {editingUser && (
        <UpdateUserPanel
          key={editingUser.id}
          user={editingUser}
          busy={busy}
          onSubmit={submitUpdate}
          onCancel={() => setEditingId(null)}
        />
      )}
      <div className="mt-6">
        <NotConnected
          title="其他帳號操作尚未接入"
          description="重設驗證方式與個別 session 撤銷尚無此頁可用的管理 API；目前不提供這些操作。"
        />
      </div>
      <p className="text-muted mt-5 flex items-center gap-2 text-xs">
        <UsersRound size={14} aria-hidden="true" /> 已載入 {users.length} 筆帳號。
      </p>
    </>
  );
}
