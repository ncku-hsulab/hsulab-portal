import { Bot, Check, Copy, KeyRound, Plus, ShieldAlert, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InfoTip } from "@/components/info-tip";
import { DataState, Notice, PageHeader, RefreshButton } from "@/components/page-layout";
import { Chip, ResourceList, type ResourceChip } from "@/components/resource-list";
import { ChoiceList, Group, SaveBar, SubHeader, settingsInput } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ViewTransition } from "@/components/view-transition";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { useNestedPages } from "@/lib/nested-pages";
import { cn } from "@/lib/utils";
import {
  createToken,
  expired,
  getTokens,
  idle,
  revokeToken,
  setTokenLimit,
  tokenErrors,
  type AccessToken,
  type AccessTokenList,
  type CreatedToken,
  type TokenScope,
} from "./client";

type View =
  | { name: "overview" }
  | { name: "new" }
  | { name: "created" }
  | { name: "token"; id: string };

const failure = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.code && tokenErrors[error.code]
    ? tokenErrors[error.code]!
    : errorMessage(error, fallback);
const date = (value: string) => new Date(value).toLocaleDateString();

function stateChips(token: AccessToken, admin: boolean): ResourceChip[] {
  return [
    ...(token.revokedAt
      ? [{ label: "已撤銷" }]
      : expired(token)
        ? [{ label: "已過期" }]
        : idle(token)
          ? [{ label: "90 天以上未使用", tone: "warn" as const }]
          : []),
    ...(admin
      ? [{ label: token.owner ? token.owner.displayName : "服務權杖", tone: "info" as const }]
      : []),
    ...(!token.revokedAt && token.expiresAt === null ? [{ label: "永不過期" }] : []),
    ...(token.rateLimit ? [{ label: `每分鐘 ${token.rateLimit} 次` }] : []),
  ];
}

/** Access tokens: the person's own (`me`) or everyone's plus service tokens (`admin`). */
function TokensPage({ scope }: { scope: TokenScope }) {
  const base = scope === "me" ? "/security/tokens" : "/admin/tokens";
  const parse = (pathname: string): View => {
    const parts = pathname.slice(base.length).split("/").filter(Boolean);
    if (parts[0] === "new") return parts[1] === "done" ? { name: "created" } : { name: "new" };
    if (parts[0] === "t" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1]))
      return { name: "token", id: parts[1] };
    return { name: "overview" };
  };
  const toPath = (view: View) =>
    view.name === "overview"
      ? base
      : view.name === "new"
        ? `${base}/new`
        : view.name === "created"
          ? `${base}/new/done`
          : `${base}/t/${view.id}`;
  const { view, go, replace, back } = useNestedPages(parse, toPath);
  const [resource, reload] = useResource(
    (signal) => getTokens(scope, signal),
    ["access-tokens", scope],
    true,
    true,
  );
  const [created, setCreated] = useState<CreatedToken | null>(null);

  if (resource.status !== "ready")
    return (
      <div className="mx-auto w-full max-w-3xl">
        <PageHeader title="存取權杖" />
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      </div>
    );
  const data = resource.value;
  const token = view.name === "token" ? data.items.find((item) => item.id === view.id) : undefined;
  let content: React.ReactNode;
  if (view.name === "new")
    content = (
      <NewTokenView
        scope={scope}
        data={data}
        back={() => back({ name: "overview" })}
        onCreated={(result) => {
          setCreated(result);
          reload();
          replace({ name: "created" });
        }}
      />
    );
  else if (view.name === "created")
    content = created ? (
      <CreatedView created={created} done={() => replace({ name: "overview" })} />
    ) : (
      <Gone text="權杖只在建立時顯示一次" back={() => replace({ name: "overview" })} />
    );
  else if (view.name === "token")
    content = token ? (
      <TokenView
        scope={scope}
        token={token}
        back={() => back({ name: "overview" })}
        reload={reload}
      />
    ) : (
      <Gone text="找不到這個權杖" back={() => replace({ name: "overview" })} />
    );
  else content = <OverviewView scope={scope} data={data} go={go} reload={reload} />;
  return (
    <ViewTransition
      viewKey={toPath(view)}
      depth={view.name === "overview" ? 0 : view.name === "created" ? 2 : 1}
      className="max-w-3xl"
    >
      {content}
    </ViewTransition>
  );
}

export const MyTokensPage = () => <TokensPage scope="me" />;
export const AdminTokensPage = () => <TokensPage scope="admin" />;

function Gone({ text, back }: { text: string; back: () => void }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
      <p className="mb-5 font-medium">{text}</p>
      <Button variant="outline" className="rounded-full" onClick={back}>
        回到存取權杖
      </Button>
    </div>
  );
}

function OverviewView({
  scope,
  data,
  go,
  reload,
}: {
  scope: TokenScope;
  data: AccessTokenList;
  go: (view: View) => void;
  reload: () => void;
}) {
  const admin = scope === "admin";
  const live = data.items.filter((item) => !item.revokedAt && !expired(item));
  const ended = data.items.filter((item) => item.revokedAt || expired(item));
  const list = (items: AccessToken[], label: string) => (
    <ResourceList
      label={label}
      onOpen={(href) => go({ name: "token", id: href.split("/").at(-1)! })}
      items={items.map((item) => ({
        href: `${admin ? "/admin/tokens" : "/security/tokens"}/t/${item.id}`,
        icon: item.owner ? KeyRound : Bot,
        title: item.name,
        address: `${item.prefix}…`,
        detail: item.routes.map((route) => route.hostname).join(" · "),
        chips: stateChips(item, admin),
        muted: Boolean(item.revokedAt) || expired(item),
      }))}
    />
  );
  return (
    <>
      <PageHeader
        title={
          <>
            存取權杖
            <InfoTip label="存取權杖" className="ml-1.5 -translate-y-0.5">
              {admin
                ? "所有人的個人權杖與服務權杖。服務權杖不屬於任何人，只能用在建立時選的應用。"
                : "讓工具與腳本不經登入，直接呼叫應用的 API。權杖跟著你的權限：你不能再使用某個應用時，權杖也立刻失效。"}
            </InfoTip>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button
              className="rounded-full"
              disabled={!data.routes.length}
              onClick={() => go({ name: "new" })}
            >
              <Plus />
              {admin ? "服務權杖" : "建立權杖"}
            </Button>
          </>
        }
      />
      {!data.routes.length && (
        <Notice className="mb-6">
          目前沒有應用開放存取權杖。管理員可在「應用路由 → 路徑規則」為 API 路徑開啟。
        </Notice>
      )}
      <Group title={`使用中 · ${live.length}`}>
        {live.length ? (
          list(live, "使用中的權杖")
        ) : (
          <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            還沒有權杖
          </p>
        )}
      </Group>
      {ended.length > 0 && (
        <Group title={`已失效 · ${ended.length}`}>{list(ended, "已失效的權杖")}</Group>
      )}
    </>
  );
}

const lifetimes = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "365", label: "1 年" },
  { value: "never", label: "永不過期", hint: "外洩時只能手動撤銷" },
] as const;
type Lifetime = (typeof lifetimes)[number]["value"];

function NewTokenView({
  scope,
  data,
  back,
  onCreated,
}: {
  scope: TokenScope;
  data: AccessTokenList;
  back: () => void;
  onCreated: (created: CreatedToken) => void;
}) {
  const reauth = useReauth();
  const admin = scope === "admin";
  const [name, setName] = useState("");
  const [routes, setRoutes] = useState<string[]>(
    data.routes.length === 1 ? [data.routes[0]!.id] : [],
  );
  const [lifetime, setLifetime] = useState<Lifetime>("90");
  const [limited, setLimited] = useState(false);
  const [limit, setLimit] = useState("600");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rate = Number(limit);
  const valid =
    name.trim() &&
    routes.length &&
    (!limited || (Number.isInteger(rate) && rate >= 1 && rate <= 100_000));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    const expiresAt =
      lifetime === "never"
        ? null
        : new Date(Date.now() + Number(lifetime) * 86_400_000).toISOString();
    try {
      const input = { name: name.trim(), routeIds: routes, expiresAt };
      onCreated(
        await reauth(() =>
          createToken(scope, admin ? { ...input, rateLimit: limited ? rate : null } : input),
        ),
      );
    } catch (failed) {
      if (!(failed instanceof ReauthCancelled)) setError(failure(failed, "暫時無法建立權杖。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <SubHeader
        back="存取權杖"
        onBack={back}
        title={admin ? "建立服務權杖" : "建立權杖"}
        info={
          admin
            ? "服務權杖不屬於任何人，給實驗室的服務或排程使用。"
            : "權杖能以你的身分使用選定的應用，請只交給你信任的工具。"
        }
      />
      <Group title="名稱">
        <Input
          aria-label="名稱"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={80}
          placeholder={admin ? "例如：每日報表排程" : "例如：筆電上的 Open WebUI"}
          className={settingsInput}
        />
      </Group>
      <Group title="可以使用的應用">
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {data.routes.map((route) => {
            const on = routes.includes(route.id);
            return (
              <label
                key={route.id}
                className={cn(
                  "flex min-h-16 cursor-pointer items-center gap-3 px-4 py-3 has-focus-visible:ring-2 has-focus-visible:ring-ring/40",
                  on && "bg-accent/60",
                )}
              >
                <input
                  type="checkbox"
                  aria-label={route.name}
                  checked={on}
                  onChange={() =>
                    setRoutes((current) =>
                      on ? current.filter((id) => id !== route.id) : [...current, route.id],
                    )
                  }
                  className="size-5 shrink-0 accent-primary"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium">{route.name}</span>
                  <span className="block font-mono text-[12px] [overflow-wrap:anywhere] text-muted-foreground">
                    {route.hostname}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </Group>
      <Group title="有效期限">
        <ChoiceList
          name="token-lifetime"
          value={lifetime}
          onChange={setLifetime}
          options={[...lifetimes]}
        />
      </Group>
      {admin && (
        <Group title="限流" info="超過上限的請求會收到 429，不影響其他權杖與瀏覽器的使用。">
          <ChoiceList
            name="token-limit"
            value={limited ? "on" : "off"}
            onChange={(value) => setLimited(value === "on")}
            options={[
              { value: "off", label: "不限" },
              { value: "on", label: "每分鐘上限" },
            ]}
          />
          {limited && (
            <Input
              aria-label="每分鐘請求上限"
              type="number"
              inputMode="numeric"
              min={1}
              max={100_000}
              value={limit}
              onChange={(event) => setLimit(event.target.value)}
              className={cn(settingsInput, "mt-2")}
            />
          )}
        </Group>
      )}
      <SaveBar label="建立" busy={busy} disabled={!valid} error={error} />
    </form>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          toast.error("無法存取剪貼簿，請手動複製。");
        }
      }}
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full hover:bg-muted",
        copied ? "text-success" : "text-muted-foreground",
      )}
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
    </button>
  );
}

function CreatedView({ created, done }: { created: CreatedToken; done: () => void }) {
  const host = created.item.routes[0]?.hostname ?? "app.apps.hsulab.net";
  const example = `curl https://${host}/ \\\n  -H "Authorization: Bearer ${created.token}"`;
  return (
    <>
      <SubHeader back="存取權杖" onBack={done} title="權杖已建立" />
      <div className="mb-5 flex gap-3 rounded-2xl bg-warning-soft px-4 py-3.5 text-warning">
        <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
        <p className="text-[14px] leading-relaxed">
          <span className="font-semibold">只會顯示這一次。</span>
          請現在複製並存到密碼管理器或工具的設定裡。
        </p>
      </div>
      <Group title={created.item.name}>
        <div className="flex items-center gap-2 rounded-2xl border border-border bg-card py-2 pr-2 pl-4">
          <code className="min-w-0 flex-1 font-mono text-[14px] [overflow-wrap:anywhere] select-all">
            {created.token}
          </code>
          <CopyButton value={created.token} label="複製權杖" />
        </div>
      </Group>
      <Group
        title="用法"
        info="在工具的「API key」欄位貼上權杖即可；若路由設定了自訂標頭，改用那個標頭。"
      >
        <div className="flex items-start gap-2 rounded-2xl bg-muted py-2 pr-2 pl-4">
          <pre className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-[12px] leading-relaxed">
            {example}
          </pre>
          <CopyButton value={example.replace("\\\n  ", "")} label="複製範例指令" />
        </div>
      </Group>
      <Button className="mt-2 h-11 w-full rounded-full sm:w-auto sm:px-8" onClick={done}>
        完成
      </Button>
    </>
  );
}

function TokenView({
  scope,
  token,
  back,
  reload,
}: {
  scope: TokenScope;
  token: AccessToken;
  back: () => void;
  reload: () => void;
}) {
  const admin = scope === "admin";
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [limited, setLimited] = useState(token.rateLimit !== null);
  const [limit, setLimit] = useState(String(token.rateLimit ?? 600));
  const active = !token.revokedAt && !expired(token);
  const rate = limited ? Number(limit) : null;
  const limitChanged = rate !== token.rateLimit;

  async function revoke() {
    setBusy(true);
    try {
      await revokeToken(scope, token.id);
      toast.success("已撤銷，約一秒內在閘道失效");
      reload();
      back();
    } catch (failed) {
      toast.error(failure(failed, "暫時無法撤銷。"));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }
  async function saveLimit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rate !== null && !(Number.isInteger(rate) && rate >= 1 && rate <= 100_000)) return;
    setBusy(true);
    try {
      await setTokenLimit(token.id, rate);
      toast.success("限流已更新");
      reload();
    } catch (failed) {
      toast.error(failure(failed, "暫時無法更新。"));
    } finally {
      setBusy(false);
    }
  }

  const facts: [string, string][] = [
    ["建立", date(token.createdAt)],
    ["最後使用", token.lastUsedAt ? new Date(token.lastUsedAt).toLocaleString() : "從未使用"],
    ["呼叫次數", token.useCount.toLocaleString()],
    [
      "到期",
      token.revokedAt
        ? `已於 ${date(token.revokedAt)} 撤銷`
        : token.expiresAt
          ? date(token.expiresAt)
          : "永不過期",
    ],
  ];
  return (
    <>
      <SubHeader back="存取權杖" onBack={back} title={token.name} />
      <section aria-label="權杖內容" className="mb-5 rounded-3xl bg-card p-5 ring-1 ring-border/70">
        <div className="flex flex-wrap gap-1.5">
          <Chip
            label={active ? "使用中" : token.revokedAt ? "已撤銷" : "已過期"}
            tone={active ? "good" : "neutral"}
          />
          {stateChips(token, admin)
            .filter((chip) => chip.label !== "已撤銷" && chip.label !== "已過期")
            .map((chip) => (
              <Chip key={chip.label} {...chip} />
            ))}
        </div>
        <p className="mt-4 font-mono text-[18px] font-semibold">{token.prefix}…</p>
        {token.owner && (
          <p className="mt-2 flex items-center gap-2 text-[14px] text-muted-foreground">
            <UserRound className="size-4" aria-hidden />以 {token.owner.displayName}（@
            {token.owner.username}）的身分
          </p>
        )}
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[14px]">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[12px] text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <Group title="可以使用的應用">
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {token.routes.map((route) => (
            <li key={route.id} className="px-4 py-3">
              <span className="block text-[15px] font-medium">{route.name}</span>
              <span className="block font-mono text-[12px] [overflow-wrap:anywhere] text-muted-foreground">
                {route.hostname}
              </span>
            </li>
          ))}
        </ul>
      </Group>
      {admin && active && (
        <form onSubmit={(event) => void saveLimit(event)}>
          <Group title="限流" info="超過上限的請求會收到 429，不影響其他權杖與瀏覽器的使用。">
            <ChoiceList
              name="token-limit"
              value={limited ? "on" : "off"}
              onChange={(value) => setLimited(value === "on")}
              options={[
                { value: "off", label: "不限" },
                { value: "on", label: "每分鐘上限" },
              ]}
            />
            {limited && (
              <Input
                aria-label="每分鐘請求上限"
                type="number"
                inputMode="numeric"
                min={1}
                max={100_000}
                value={limit}
                onChange={(event) => setLimit(event.target.value)}
                className={cn(settingsInput, "mt-2")}
              />
            )}
            {limitChanged && (
              <Button type="submit" className="mt-3 rounded-full" disabled={busy}>
                儲存限流
              </Button>
            )}
          </Group>
        </form>
      )}
      {active && (
        <Group>
          <Button
            variant="ghost"
            className="w-full justify-start rounded-2xl px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => setConfirm(true)}
          >
            撤銷這個權杖
          </Button>
        </Group>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        busy={busy}
        title={`撤銷「${token.name}」？`}
        description="使用這個權杖的工具會立刻無法呼叫應用，無法復原。"
        confirmLabel="撤銷"
        onConfirm={() => void revoke()}
      />
    </>
  );
}
