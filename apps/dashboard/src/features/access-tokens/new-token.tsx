import { Check, Copy, ShieldAlert } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Crumb } from "@/components/breadcrumbs";
import { PageHeader } from "@/components/page-layout";
import { Rows, rowsClass } from "@/components/rows";
import { ChoiceList, Group, SaveBar, settingsInput } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { cn } from "@/lib/utils";
import { createToken, type AccessTokenList, type CreatedToken, type TokenScope } from "./client";
import { tokenFailure } from "./token-rows";

const lifetimes = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "365", label: "1 年" },
  { value: "never", label: "永不過期", hint: "外洩時只能手動撤銷" },
] as const;
type Lifetime = (typeof lifetimes)[number]["value"];

/**
 * 建立權杖 as two steps: fill in, then review what the token can do before it is created. The
 * flow ends on the one-time secret, and from there on the new token's page.
 */
export function NewTokenView({
  scope,
  data,
  crumbs,
  onCreated,
}: {
  scope: TokenScope;
  data: AccessTokenList;
  crumbs: Crumb[];
  onCreated: (created: CreatedToken) => void;
}) {
  const reauth = useReauth();
  const admin = scope === "admin";
  const [step, setStep] = useState<"form" | "review">("form");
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
  const valid = Boolean(
    name.trim() &&
    routes.length &&
    (!limited || (Number.isInteger(rate) && rate >= 1 && rate <= 100_000)),
  );
  const chosen = data.routes.filter((route) => routes.includes(route.id));
  const lifetimeLabel = lifetimes.find((item) => item.value === lifetime)!.label;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || busy) return;
    if (step === "form") {
      setStep("review");
      return;
    }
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
      if (!(failed instanceof ReauthCancelled))
        setError(tokenFailure(failed, "暫時無法建立權杖。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <PageHeader
        breadcrumbs={crumbs}
        title={admin ? "建立服務權杖" : "建立權杖"}
        description={
          step === "review"
            ? "確認以下內容。建立後權杖只會顯示一次。"
            : admin
              ? "服務權杖不屬於任何人，給實驗室的服務或排程使用。"
              : "權杖能以你的身分使用選定的應用，請只交給你信任的工具。"
        }
      />
      <ol aria-label="步驟" className="mb-6 flex gap-4 text-[13px]">
        {(["填寫", "確認"] as const).map((label, index) => {
          const current = (step === "form" ? 0 : 1) === index;
          return (
            <li
              key={label}
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex items-center gap-2",
                current ? "font-medium text-foreground" : "text-muted-foreground",
              )}
            >
              <span
                className={cn(
                  "grid size-6 place-items-center rounded-full text-[12px] tabular-nums",
                  current ? "bg-primary text-primary-foreground" : "bg-muted",
                )}
              >
                {index + 1}
              </span>
              {label}
            </li>
          );
        })}
      </ol>
      {step === "review" ? (
        <Group title="內容">
          <Rows as="dl">
            <ReviewFact label="名稱">{name.trim()}</ReviewFact>
            <ReviewFact label="可以使用">{chosen.map((route) => route.name).join("、")}</ReviewFact>
            <ReviewFact label="有效期限">{lifetimeLabel}</ReviewFact>
            {admin && (
              <ReviewFact label="限流">{limited ? `每分鐘 ${rate} 次` : "不限"}</ReviewFact>
            )}
          </Rows>
        </Group>
      ) : (
        <>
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
            <div className={rowsClass}>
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
        </>
      )}
      <SaveBar
        label={step === "form" ? "下一步" : "建立"}
        busy={busy}
        disabled={!valid}
        error={error}
        secondary={
          step === "review" && (
            <Button
              type="button"
              variant="ghost"
              className="h-11 rounded-full"
              disabled={busy}
              onClick={() => setStep("form")}
            >
              返回修改
            </Button>
          )
        }
      />
    </form>
  );
}

function ReviewFact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-12 items-start justify-between gap-4 px-4 py-3 text-[15px] sm:px-1">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{children}</dd>
    </div>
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

/** The one-time secret; 完成 opens the new token's page. */
export function CreatedView({
  created,
  crumbs,
  done,
}: {
  created: CreatedToken;
  crumbs: Crumb[];
  done: () => void;
}) {
  const host = created.item.routes[0]?.hostname ?? "app.apps.hsulab.net";
  const example = `curl https://${host}/ \\\n  -H "Authorization: Bearer ${created.token}"`;
  return (
    <>
      <PageHeader breadcrumbs={crumbs} title="權杖已建立" />
      <div className="mb-5 flex gap-3 rounded-2xl bg-warning-soft px-4 py-3.5 text-warning">
        <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
        <p className="text-[14px] leading-relaxed">
          <span className="font-semibold">只會顯示這一次。</span>
          請現在複製並存到密碼管理器或工具的設定裡。
        </p>
      </div>
      <Group title={created.item.name}>
        <div className="flex items-center gap-2 rounded-2xl bg-muted py-2 pr-2 pl-4">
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
        我已保存，前往權杖
      </Button>
    </>
  );
}
