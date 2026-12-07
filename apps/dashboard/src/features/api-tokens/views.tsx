import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import {
  Ban,
  Clock,
  Code,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  Route,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { CodeBlock } from "@/features/integration-docs/code-block";
import { useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { CheckRows, ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import {
  ActionRow,
  CopyRow,
  FieldRow,
  NavigationRow,
  Section,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { NavButton, Notice, PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Chip, type ResourceChip } from "@ncku-hsulab/ui/resource-list";
import { StatusText } from "@ncku-hsulab/ui/status-text";
import { Input } from "@ncku-hsulab/ui/input";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { RotationSection } from "@/features/access-tokens/rotation";
import { previousEnds } from "@/features/access-tokens/rotation-model";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import {
  apiTokenEnded,
  apiTokenErrors,
  apiTokenExpiresSoon,
  createApiToken,
  revokeApiToken,
  revokePreviousApiToken,
  rotateApiToken,
  type ApiScope,
  type ApiToken,
  type ApiTokenList,
  type ApiTokenScope,
  type CreatedApiToken,
} from "./client";

const failure = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.code && apiTokenErrors[error.code]
    ? apiTokenErrors[error.code]!
    : errorMessage(error, fallback);
const date = (value: string) => new Date(value).toLocaleDateString();

/** Scopes as people read them: 讀取 first, then what changes things. */
const READ_SCOPES: ApiScope[] = [
  "profile:read",
  "apps:read",
  "notifications:read",
  "announcements:read",
  "status:read",
];
const scopeLabel = (list: ApiTokenList["scopes"], scope: ApiScope) =>
  list.find((item) => item.scope === scope)?.label ?? scope;

function chips(token: ApiToken, admin: boolean): ResourceChip[] {
  const soon = apiTokenExpiresSoon(token);
  return [
    ...(token.revokedAt
      ? [{ label: "已撤銷" }]
      : apiTokenEnded(token)
        ? [{ label: "已過期" }]
        : []),
    ...(soon === null ? [] : [{ label: `${soon} 天內到期`, tone: "warn" as const }]),
    ...(admin ? [{ label: token.owner.displayName, tone: "info" as const }] : []),
  ];
}

/** An API token in its group: name, chips, prefix and what it may do. */
export function ApiTokenRow({
  token,
  list,
  admin,
  href,
  onOpen,
  index,
  appear,
}: {
  token: ApiToken;
  list: ApiTokenList["scopes"];
  admin: boolean;
  href: string;
  onOpen: () => void;
  index: number;
  appear: boolean;
}) {
  return (
    <NavigationRow
      href={href}
      onNavigate={onOpen}
      icon={Code}
      muted={apiTokenEnded(token)}
      title={token.name}
      badges={chips(token, admin).map((chip) => (
        <Chip key={chip.label} {...chip} />
      ))}
      subtitle={
        <>
          <span className="font-mono">{token.prefix}…</span>
          {` · ${token.scopes.map((scope) => scopeLabel(list, scope)).join("、")}`}
        </>
      }
      appear={appear}
      index={index}
    />
  );
}

/** 新增: which kind of token. Route access needs a route that takes tokens. */
export function ChooseKindView({
  crumbs,
  canRoute,
  apiHref,
  routeHref,
  onApi,
  onRoute,
}: {
  crumbs: Crumb[];
  canRoute: boolean;
  apiHref: string;
  routeHref: string;
  onApi: () => void;
  onRoute: () => void;
}) {
  return (
    <>
      <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title="新增權杖" />
      <Section
        caption="要給什麼用？"
        info="API 權杖以你的身分呼叫 Portal API（帳號、應用、通知等）。路由存取權杖讓程式通過自架服務路由的登入保護，呼叫那個服務本身。"
        footer={canRoute ? undefined : "目前沒有路由開放權杖，暫時無法建立路由存取權杖。"}
      >
        <NavigationRow
          icon={Code}
          title="API 權杖"
          subtitle="讓腳本使用 Portal API"
          href={apiHref}
          onNavigate={onApi}
        />
        {canRoute ? (
          <NavigationRow
            icon={Route}
            title="路由存取權杖"
            subtitle="讓程式通過路由的登入保護"
            href={routeHref}
            onNavigate={onRoute}
          />
        ) : (
          <ValueRow icon={Route} label="路由存取權杖" detail="讓程式通過路由的登入保護" disabled />
        )}
      </Section>
    </>
  );
}

const lifetimes = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "180", label: "180 天" },
  { value: "365", label: "1 年" },
] as const;
type Lifetime = (typeof lifetimes)[number]["value"];

/** 建立 API 權杖: name, scopes and lifetime, then a review, then 確認是你本人. */
export function NewApiTokenView({
  list,
  crumbs,
  onCreated,
}: {
  list: ApiTokenList;
  crumbs: Crumb[];
  onCreated: (created: CreatedApiToken) => void;
}) {
  const formId = useId();
  const reauth = useReauth();
  const [step, setStep] = useState<"form" | "review">("form");
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [lifetime, setLifetime] = useState<Lifetime>("90");
  const [busy, setBusy] = useState(false);
  // 返回 waits for a create in progress: no press at once, greyed only past 300 ms.
  const slow = useDelayedPending(busy);
  const [error, setError] = useState("");
  const valid = Boolean(name.trim() && scopes.length);
  const reads = list.scopes.filter((item) => READ_SCOPES.includes(item.scope));
  const writes = list.scopes.filter((item) => !READ_SCOPES.includes(item.scope));
  const chosen = list.scopes.filter((item) => scopes.includes(item.scope));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || busy) return;
    if (step === "form") {
      setStep("review");
      return;
    }
    setBusy(true);
    setError("");
    try {
      onCreated(
        await reauth(() =>
          createApiToken({
            name: name.trim(),
            scopes: chosen.map((item) => item.scope),
            expiresInDays: Number(lifetime),
          }),
        ),
      );
    } catch (failed) {
      if (!(failed instanceof ReauthCancelled)) setError(failure(failed, "暫時無法建立權杖。"));
    } finally {
      setBusy(false);
    }
  }

  const options = (group: typeof reads) =>
    group.map((item) => ({ key: item.scope, label: item.label, hint: item.detail }));
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title={step === "review" ? "確認" : "新 API 權杖"}
        navTitle="API 權杖"
        info={
          step === "review"
            ? "建立後權杖只會顯示一次。"
            : "API 權杖以你的身分呼叫 Portal API，只能做勾選的事，也沒有管理員權限。"
        }
        actions={
          <>
            {step === "review" && (
              <NavButton strong={false} disabled={slow} onClick={() => !busy && setStep("form")}>
                返回
              </NavButton>
            )}
            <NavButton type="submit" form={formId} busy={busy} disabled={!valid}>
              {step === "form" ? "下一步" : "建立"}
            </NavButton>
          </>
        }
      />
      {error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      <form id={formId} onSubmit={(event) => void submit(event)}>
        {step === "review" ? (
          <>
            <Section caption="內容">
              <ValueRow label="名稱" value={name.trim()} />
              <ValueRow
                label="有效期限"
                value={lifetimes.find((item) => item.value === lifetime)!.label}
              />
            </Section>
            <Section caption="可以做的事">
              {chosen.map((item) => (
                <ValueRow
                  key={item.scope}
                  icon={ShieldCheck}
                  label={item.label}
                  detail={item.detail}
                />
              ))}
            </Section>
          </>
        ) : (
          <>
            <Section label="名稱">
              <FieldRow id={`${formId}-name`} label="名稱">
                <Input
                  id={`${formId}-name`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={80}
                  placeholder="每日備份腳本"
                  className={insetControl}
                />
              </FieldRow>
            </Section>
            <Section
              caption="讀取"
              info={`勾選的項目對應 API 文件裡的 scope：${reads.map((item) => item.scope).join("、")}。`}
            >
              <CheckRows options={options(reads)} value={scopes} onChange={setScopes} />
            </Section>
            <Section
              caption="變更"
              info={`勾選的項目對應 API 文件裡的 scope：${writes.map((item) => item.scope).join("、")}。`}
            >
              <CheckRows options={options(writes)} value={scopes} onChange={setScopes} />
            </Section>
            <Section caption="有效期限" footer="到期前 7 天會通知你。">
              <ChoiceRows
                name="api-token-lifetime"
                value={lifetime}
                onChange={setLifetime}
                options={lifetimes.map(({ value, label }) => ({ value, label }))}
              />
            </Section>
          </>
        )}
      </form>
    </>
  );
}

/** The one-time secret (after creating or rotating); 完成 opens the token's page. */
export function CreatedApiTokenView({
  created,
  crumbs,
  rotated,
  done,
}: {
  created: CreatedApiToken;
  crumbs: Crumb[];
  rotated: boolean;
  done: () => void;
}) {
  const origin = window.location.origin;
  const example = `curl ${origin}/api/v1/me \\\n  -H "Authorization: Bearer ${created.token}"`;
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title={rotated ? "新權杖" : "權杖已建立"}
        actions={<NavButton onClick={done}>完成</NavButton>}
      />
      <Notice tone="warning" className="mb-6">
        只會顯示這一次，請現在複製保存。
      </Notice>
      <Section
        caption={created.item.name}
        footer={
          rotated && created.item.previousValidUntil
            ? `舊密鑰到 ${previousEnds(created.item.previousValidUntil)} 前仍可使用。`
            : undefined
        }
      >
        <CopyRow label="權杖" value={created.token} />
      </Section>
      <Section
        caption="用法"
        info={
          <>
            放在 <code>Authorization: Bearer</code> 標頭。每個操作需要的 scope 與限流寫在{" "}
            <a href="/api/docs" className="underline">
              API 文件
            </a>
            。
          </>
        }
      >
        <CodeBlock code={example} label="範例指令" className="my-0 rounded-none" />
      </Section>
    </>
  );
}

/** One API token: what it may do, its use, 輪替 and 撤銷. Administrators may only revoke. */
export function ApiTokenView({
  scope,
  token,
  list,
  crumbs,
  onRotated,
  onRevoked,
  reload,
}: {
  scope: ApiTokenScope;
  token: ApiToken;
  list: ApiTokenList["scopes"];
  crumbs: Crumb[];
  onRotated: (created: CreatedApiToken) => void;
  onRevoked: () => void;
  reload: () => void;
}) {
  const reauth = useReauth();
  const [revoking, setRevoking] = useState(false);
  const admin = scope === "admin";
  const active = !apiTokenEnded(token);
  const soon = apiTokenExpiresSoon(token);

  async function rotate() {
    try {
      const created = await reauth(() => rotateApiToken(token.id));
      reload();
      onRotated(created);
    } catch (failed) {
      if (!(failed instanceof ReauthCancelled)) toast.error(failure(failed, "暫時無法輪替。"));
    }
  }
  async function revokePrevious() {
    try {
      await revokePreviousApiToken(token.id);
      toast.success("已撤銷舊密鑰");
      reload();
      return true;
    } catch (failed) {
      toast.error(failure(failed, "暫時無法撤銷舊密鑰。"));
      return false;
    }
  }

  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title={token.name}
        // In use is the normal state: no pill; only revoked or expired says so.
        status={
          active ? undefined : (
            <StatusText label={token.revokedAt ? "已撤銷" : "已過期"} tone="quiet" />
          )
        }
        copyId={{ value: token.prefix, label: "權杖前綴" }}
      />
      {admin && (
        <Section caption="擁有者">
          <ValueRow
            icon={UserRound}
            label={token.owner.displayName}
            detail={`@${token.owner.username}`}
          />
        </Section>
      )}
      <Section
        caption="可以做的事"
        info="API 權杖永遠沒有管理員權限，也不能做需要「確認是你本人」的事。"
      >
        {token.scopes.map((item) => (
          <ValueRow
            key={item}
            icon={ShieldCheck}
            label={scopeLabel(list, item)}
            detail={list.find((entry) => entry.scope === item)?.detail}
          />
        ))}
      </Section>
      <Section caption="使用">
        <ValueRow icon={Plus} label="建立" value={date(token.createdAt)} />
        <ValueRow
          icon={KeyRound}
          label="最後使用"
          value={token.lastUsedAt ? formatShortDate(token.lastUsedAt) : "從未使用"}
        />
        {token.lastUsedFrom && (
          <ValueRow icon={Globe} label="來源" value={token.lastUsedFrom} mono />
        )}
        <ValueRow
          icon={token.revokedAt ? Ban : Clock}
          label={token.revokedAt ? "撤銷" : "到期"}
          value={
            token.revokedAt
              ? date(token.revokedAt)
              : soon === null
                ? date(token.expiresAt)
                : `${soon} 天後`
          }
          tone={soon === null ? "default" : "warn"}
        />
        {token.rotatedAt && (
          <ValueRow icon={RefreshCw} label="上次輪替" value={date(token.rotatedAt)} />
        )}
      </Section>
      {active && !admin && (
        <RotationSection
          previousValidUntil={token.previousValidUntil}
          onRotate={rotate}
          onRevokePrevious={revokePrevious}
        />
      )}
      {active && (
        <Section label="撤銷權杖">
          <ActionRow icon={Ban} label="撤銷權杖" destructive onClick={() => setRevoking(true)} />
        </Section>
      )}
      <DeletionReview
        open={revoking}
        onOpenChange={setRevoking}
        title={`撤銷「${token.name}」？`}
        removed={["這個權杖，立即失效", "用它呼叫 Portal API 的腳本"]}
        kept={[admin ? `${token.owner.displayName} 的登入與其他權杖` : "你的登入與其他權杖"]}
        hold
        verb="撤銷"
        summary="撤銷後無法復原，需要時再建立新的權杖。"
        confirmLabel="撤銷權杖"
        onDelete={async () => {
          try {
            await revokeApiToken(scope, token.id);
            toast.success("已撤銷");
            reload();
            onRevoked();
            return true;
          } catch (failed) {
            toast.error(failure(failed, "暫時無法撤銷。"));
            return false;
          }
        }}
      />
    </>
  );
}
