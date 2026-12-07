import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { NavAddButton } from "@ncku-hsulab/ui/nav-actions";
import { Plus, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { isAutomation, type UserListItem } from "@/api/contract";
import { AutoLoadRow } from "@ncku-hsulab/ui/auto-load-row";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { ProfileRow, sectionSurface } from "@ncku-hsulab/ui/list";
import { EmptyState, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { Chip } from "@ncku-hsulab/ui/resource-list";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import { Button } from "@ncku-hsulab/ui/button";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { VirtualList } from "@ncku-hsulab/ui/virtual-list";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useListQuery } from "@/hooks/use-list-query";
import { useRowSizes } from "@ncku-hsulab/ui/hooks/use-row-sizes";
import { queryClient } from "@/lib/query-client";
import { roleChoices, roleText } from "@/lib/roles";
import { Segmented, segmentedPanelId, segmentedTabId } from "@ncku-hsulab/ui/segmented";
import { NewAutomationView } from "../components/new-automation";
import { NewUserView } from "../components/new-user";
import { UserScreen, type UserNav } from "../components/user-screen";
import { statusLabel, statusTone } from "../components/user-views";
import {
  isUserQueryNarrowed,
  normalizeUserQuery,
  userList,
  userQueryDefaults,
  type UserQuery,
} from "../lib/user-list";
import { useUserPages, viewDepth, viewPath, type View } from "../lib/views";

const root: Crumb = { label: "管理主控台", href: "/admin" };

/** 成員: the account list, one page per account with tabs, and a stepped 新增成員. */
export function UsersPage({
  currentUserId,
  onMeChanged,
}: {
  currentUserId: string;
  onMeChanged: () => Promise<void>;
}) {
  const { view, go, replace, back } = useUserPages();
  const [newKind, setNewKind] = useState<"person" | "automation">("person");
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["admin"] });
  const product: Crumb = {
    label: "成員",
    href: "/admin/users",
    onNavigate: () => back({ name: "list" }),
  };
  const nav: UserNav = {
    go,
    replace,
    back,
    crumbs: (levels) => [root, product, ...levels],
  };
  let content: React.ReactNode;
  if (view.name === "user" || view.name === "section")
    content = (
      <UserScreen
        key={view.id}
        id={view.id}
        tab={view.name === "user" ? view.tab : "overview"}
        section={view.name === "section" ? view.section : undefined}
        currentUserId={currentUserId}
        nav={nav}
        onChanged={refresh}
        onMeChanged={onMeChanged}
      />
    );
  else if (view.name === "new") {
    const created = (user: { id: string }) => {
      refresh();
      replace({ name: "user", id: user.id, tab: "overview" });
    };
    content = (
      <>
        <PageHeader
          phoneTitle="bar"
          breadcrumbs={nav.crumbs([{ label: "新增成員", href: "" }])}
          title="新增成員"
          info={
            newKind === "person" ? "建立後寄出啟用通知。" : "給 CLI 端對端測試用，只能用金鑰登入。"
          }
        />
        <Segmented
          kind="tabs"
          id="new-account-kind"
          label="帳號類型"
          value={newKind}
          onChange={setNewKind}
          options={[
            { value: "person", label: "成員" },
            { value: "automation", label: "自動化測試帳號" },
          ]}
          className="mb-6"
        />
        <div
          role="tabpanel"
          id={segmentedPanelId("new-account-kind", newKind)}
          aria-labelledby={segmentedTabId("new-account-kind", newKind)}
        >
          {newKind === "person" ? (
            <NewUserView onCreated={created} />
          ) : (
            <NewAutomationView onCreated={created} />
          )}
        </div>
      </>
    );
  } else content = <UserList go={go} />;
  // One key per account: its tabs keep the header mounted; a change is a page one level down.
  const viewKey =
    view.name === "user"
      ? `user/${view.id}`
      : view.name === "section"
        ? `user/${view.id}/${view.section}`
        : viewPath(view);
  return (
    <ViewTransition viewKey={viewKey} depth={viewDepth(view)}>
      {content}
    </ViewTransition>
  );
}

/** The search box updates the URL after a short pause, so typing does not refetch per key. */
function useDebounced(value: string, delay = 250) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

const roleOptions = roleChoices.map((role) => ({ value: role.key, label: role.label }));

/** Find accounts by name, state, role or passkey; more load as the end of the list nears. */
function UserList({ go }: { go: (view: View) => void }) {
  const [raw, setQuery] = useListQuery(userQueryDefaults);
  const query = normalizeUserQuery(raw);
  const [text, setText] = useState(query.q);
  const typed = useDebounced(text);
  useEffect(() => {
    if (typed !== query.q) setQuery({ q: typed });
    // Only the settled text writes the URL; a back press that changes `q` resets the box below.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);
  useEffect(() => setText(query.q), [query.q]);
  const list = useCursorList(userList(query), { retainPrevious: true });
  const memory = useRowSizes(`users:${JSON.stringify(query)}`);
  const users = list.items;
  const rows = useRememberedCount(
    "admin-users",
    list.status === "ready" ? users.length : undefined,
    8,
  );
  const total = list.pages?.[0]?.total;
  const narrowed = isUserQueryNarrowed(query);

  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={[root, { label: "成員", href: "/admin/users" }]}
        title="成員"
        info={
          total === undefined
            ? "實驗室的帳號、角色與登入方式。"
            : narrowed
              ? `符合條件的帳號 ${total} 個。`
              : `共 ${total} 個帳號。`
        }
        refreshing={list.status === "ready" && list.refreshing}
        actions={<NavAddButton label="新增成員" onClick={() => go({ name: "new" })} />}
      />
      <ListToolbar
        search={{ value: text, onChange: setText, placeholder: "搜尋成員" }}
        filters={[
          {
            label: "狀態",
            value: query.status,
            onChange: (status) => setQuery({ status: status as UserQuery["status"] }),
            options: [
              { value: "all", label: "全部" },
              { value: "ACTIVE", label: "啟用" },
              { value: "PENDING", label: "待啟用" },
              { value: "DISABLED", label: "停用" },
            ],
          },
          {
            label: "角色",
            value: query.role,
            onChange: (role) => setQuery({ role }),
            options: [{ value: "all", label: "所有角色" }, ...roleOptions],
          },
          {
            label: "Passkey",
            value: query.passkey,
            onChange: (passkey) => setQuery({ passkey: passkey as UserQuery["passkey"] }),
            options: [
              { value: "all", label: "Passkey 不限" },
              { value: "yes", label: "有 Passkey" },
              { value: "no", label: "沒有 Passkey" },
            ],
          },
        ]}
        sort={{
          value: query.sort,
          onChange: (sort) => setQuery({ sort: sort as UserQuery["sort"] }),
          options: [
            { value: "newest", label: "最新建立" },
            { value: "oldest", label: "最早建立" },
            { value: "name", label: "名稱" },
          ],
        }}
      />
      <PageState
        status={list.status}
        message={list.message}
        onRetry={list.reload}
        skeleton={<ListSkeleton variant="profile" rows={rows} />}
      >
        {list.status === "ready" &&
          (users.length === 0 ? (
            <EmptyState
              icon={<UsersRound />}
              title={narrowed ? "沒有符合的帳號" : "還沒有帳號"}
              info={narrowed ? "換個關鍵字、狀態或角色看看。" : "新增成員後，對方會收到啟用通知。"}
              action={
                narrowed ? (
                  <Button
                    variant="ghost"
                    className="rounded-full"
                    onClick={() => {
                      setText("");
                      setQuery({ q: "", status: "all", role: "all", passkey: "all" });
                    }}
                  >
                    清除篩選
                  </Button>
                ) : (
                  <Button className="rounded-full" onClick={() => go({ name: "new" })}>
                    <Plus aria-hidden />
                    新增成員
                  </Button>
                )
              }
            />
          ) : (
            <div aria-busy={list.refreshing}>
              <VirtualList
                items={users}
                getKey={(user) => user.id}
                estimateSize={69}
                label={`帳號，已載入 ${users.length} 筆`}
                complete={!list.hasMore}
                handle={memory.handle}
                initialSizes={memory.initialSizes}
                className={sectionSurface}
                itemClassName="min-w-0"
                renderItem={(user) => <UserRow user={user} go={go} />}
              />
              <AutoLoadRow
                className="mt-3"
                hasMore={list.hasMore}
                status={list.more}
                count={users.length}
                onLoad={list.loadMore}
                onRetry={list.retryMore}
                errorText="無法載入更多帳號，請再試一次。"
              />
              <output aria-live="polite" className="sr-only">
                {list.more === "loading" ? "正在載入更多帳號…" : `已載入 ${users.length} 筆`}
              </output>
            </div>
          ))}
      </PageState>
    </>
  );
}

function UserRow({ user, go }: { user: UserListItem; go: (view: View) => void }) {
  const view: View = { name: "user", id: user.id, tab: "overview" };
  return (
    <ProfileRow
      as="div"
      href={viewPath(view)}
      onNavigate={() => go(view)}
      muted={user.status === "DISABLED"}
      avatar={<InitialAvatar name={user.displayName} className="size-10" />}
      name={user.displayName}
      badges={
        <>
          {user.status !== "ACTIVE" && (
            <StatusBadge label={statusLabel[user.status]} tone={statusTone[user.status]} />
          )}
          {isAutomation(user) && <Chip label="自動化" tone="warn" />}
          {user.roles.includes("admin") && <Chip label="管理員" tone="info" />}
          {user.status === "ACTIVE" && user.passkeys === 0 && !isAutomation(user) && (
            <span className="inline-flex items-center gap-1 text-[12px] text-muted-foreground">
              <PasskeyIcon className="size-3.5" aria-hidden />
              無 Passkey
            </span>
          )}
        </>
      }
      subtitle={`@${user.username} · ${roleText(user.roles.filter((role) => role !== "admin")) || "—"}`}
    />
  );
}
