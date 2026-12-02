import { Activity, LayoutList } from "lucide-react";
import { Ban, Clock, Info, KeyRound, Plus, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Crumb } from "@/components/breadcrumbs";
import { DeletionReview } from "@/components/deletion-review";
import { PageHeader } from "@/components/page-layout";
import { Chip } from "@/components/resource-list";
import { SectionLayout, withIcons } from "@/components/section-layout";
import { Rows } from "@/components/rows";
import { ChoiceList, Group, settingsInput } from "@/components/settings-page";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { expired, revokeToken, setTokenLimit, type AccessToken, type TokenScope } from "./client";
import { stateChips, tokenFailure } from "./token-rows";

export type TokenPage = "overview" | "activity";

const date = (value: string) => new Date(value).toLocaleDateString();
const dateTime = (value: string) => new Date(value).toLocaleString();

/**
 * One token: its header and 概覽 · 活動 tabs stay mounted while only the tab's content changes.
 * Revoking reviews what stops working, then asks to press and hold.
 */
export function TokenView({
  scope,
  token,
  page,
  crumbs,
  pageHref,
  onPage,
  onRevoked,
  reload,
}: {
  scope: TokenScope;
  token: AccessToken;
  page: TokenPage;
  crumbs: Crumb[];
  pageHref: (page: TokenPage) => string;
  onPage: (page: TokenPage) => void;
  onRevoked: () => void;
  reload: () => void;
}) {
  const [revoking, setRevoking] = useState(false);
  const active = !token.revokedAt && !expired(token);
  return (
    <>
      <SectionLayout
        label="權杖頁面"
        value={page}
        onSelect={onPage}
        pages={withIcons(
          [
            { value: "overview", label: "概覽", href: pageHref("overview") },
            { value: "activity", label: "活動", href: pageHref("activity") },
          ],
          { overview: LayoutList, activity: Activity },
          LayoutList,
        )}
        title={token.name}
        crumbs={crumbs}
        root="overview"
        phoneRoot="list+content"
        header={
          <PageHeader
            breadcrumbs={crumbs}
            title={token.name}
            status={
              <StatusText
                label={active ? "使用中" : token.revokedAt ? "已撤銷" : "已過期"}
                tone={active ? "good" : "quiet"}
              />
            }
            resourceId={{ value: token.prefix, label: "權杖前綴" }}
            actions={
              active && (
                <Button
                  variant="ghost"
                  className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setRevoking(true)}
                >
                  <Ban />
                  撤銷
                </Button>
              )
            }
          />
        }
      >
        {" "}
        {page === "overview" ? (
          <TokenOverview scope={scope} token={token} active={active} reload={reload} />
        ) : (
          <TokenActivity token={token} />
        )}
        <DeletionReview
          open={revoking}
          onOpenChange={setRevoking}
          title={`撤銷「${token.name}」？`}
          removed={[
            "這個權杖，約一秒內在閘道失效",
            ...token.routes.map((route) => `用它呼叫 ${route.name}（${route.hostname}）的工具`),
          ]}
          kept={["你的登入與其他權杖", "應用裡已經建立的資料"]}
          hold
          summary="撤銷後無法復原，需要時再建立新的權杖。"
          confirmLabel="撤銷權杖"
          onDelete={async () => {
            try {
              await revokeToken(scope, token.id);
              toast.success("已撤銷，約一秒內在閘道失效");
              reload();
              onRevoked();
              return true;
            } catch (failed) {
              toast.error(tokenFailure(failed, "暫時無法撤銷。"));
              return false;
            }
          }}
        />
      </SectionLayout>
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 px-4 py-3 text-[15px] sm:px-1">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function TokenOverview({
  scope,
  token,
  active,
  reload,
}: {
  scope: TokenScope;
  token: AccessToken;
  active: boolean;
  reload: () => void;
}) {
  const admin = scope === "admin";
  const chips = stateChips(token, admin).filter(
    (chip) => chip.label !== "已撤銷" && chip.label !== "已過期",
  );
  return (
    <>
      {(chips.length > 0 || token.owner) && (
        <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
          {chips.map((chip) => (
            <Chip key={chip.label} {...chip} />
          ))}
          {token.owner && (
            <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
              <UserRound className="size-4" aria-hidden />以 {token.owner.displayName}（@
              {token.owner.username}）的身分
            </span>
          )}
        </div>
      )}
      <Group title="資訊">
        <Rows as="dl">
          <Fact label="建立">{date(token.createdAt)}</Fact>
          <Fact label="最後使用">{token.lastUsedAt ? dateTime(token.lastUsedAt) : "從未使用"}</Fact>
          <Fact label="呼叫次數">{token.useCount.toLocaleString()}</Fact>
          <Fact label="到期">
            {token.revokedAt
              ? `已於 ${date(token.revokedAt)} 撤銷`
              : token.expiresAt
                ? date(token.expiresAt)
                : "永不過期"}
          </Fact>
        </Rows>
      </Group>
      <Group title="可以使用的應用">
        <Rows>
          {token.routes.map((route) => (
            <li key={route.id} className="px-4 py-3 sm:px-1">
              <span className="block text-[15px] font-medium">{route.name}</span>
              <span className="block font-mono text-[12px] [overflow-wrap:anywhere] text-muted-foreground">
                {route.hostname}
              </span>
            </li>
          ))}
        </Rows>
      </Group>
      {admin && active && <RateLimit token={token} reload={reload} />}
    </>
  );
}

function RateLimit({ token, reload }: { token: AccessToken; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [limited, setLimited] = useState(token.rateLimit !== null);
  const [limit, setLimit] = useState(String(token.rateLimit ?? 600));
  const rate = limited ? Number(limit) : null;
  const changed = rate !== token.rateLimit;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rate !== null && !(Number.isInteger(rate) && rate >= 1 && rate <= 100_000)) return;
    setBusy(true);
    try {
      await setTokenLimit(token.id, rate);
      toast.success("限流已更新");
      reload();
    } catch (failed) {
      toast.error(tokenFailure(failed, "暫時無法更新。"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void save(event)}>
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
        {changed && (
          <Button type="submit" className="mt-3 rounded-full" disabled={busy}>
            儲存限流
          </Button>
        )}
      </Group>
    </form>
  );
}

type Moment = { at: string; icon: typeof Plus; title: string; detail?: string; future?: boolean };

/** The token's own record as a timeline, newest first: created, last used, expiry or revoked. */
export function tokenMoments(token: AccessToken, now = Date.now()): Moment[] {
  const moments: Moment[] = [{ at: token.createdAt, icon: Plus, title: "建立" }];
  if (token.lastUsedAt)
    moments.push({
      at: token.lastUsedAt,
      icon: KeyRound,
      title: "最後一次呼叫",
      detail: `累計 ${token.useCount.toLocaleString()} 次`,
    });
  if (token.revokedAt) moments.push({ at: token.revokedAt, icon: Ban, title: "撤銷" });
  else if (token.expiresAt) {
    const future = Date.parse(token.expiresAt) > now;
    moments.push({ at: token.expiresAt, icon: Clock, title: future ? "將到期" : "到期", future });
  }
  return moments.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function TokenActivity({ token }: { token: AccessToken }) {
  const moments = tokenMoments(token);
  return (
    <>
      <ol aria-label="權杖活動" className="relative ml-1 grid gap-0">
        {moments.map((moment, index) => {
          const Icon = moment.icon;
          return (
            <li key={`${moment.title}-${moment.at}`} className="flex gap-3.5">
              <span className="flex flex-col items-center">
                <span
                  className={cn(
                    "grid size-8 shrink-0 place-items-center rounded-full",
                    moment.future ? "bg-muted text-muted-foreground" : "bg-accent text-foreground",
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                </span>
                {index < moments.length - 1 && <span className="w-px flex-1 bg-border" />}
              </span>
              <div className="min-w-0 pt-1 pb-6">
                <p className="text-[15px] font-medium">{moment.title}</p>
                <p className="mt-0.5 text-[13px] text-muted-foreground">
                  <time dateTime={moment.at}>{dateTime(moment.at)}</time>
                  {moment.detail && ` · ${moment.detail}`}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="flex items-start gap-2 text-[13px] text-pretty text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        這裡是權杖本身的紀錄；每次呼叫的明細不保存。
      </p>
    </>
  );
}
