import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { AppWindow } from "lucide-react";
import { ValueText } from "@ncku-hsulab/ui/value-text";
import { CodeBlock } from "@/features/integration-docs/code-block";
import { NumberInput } from "@ncku-hsulab/ui/number-input";
import { useId, useState, type FormEvent } from "react";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import {
  CopyRow,
  FieldRow,
  Section,
  ToggleRow,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { NavButton, Notice, PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Input } from "@ncku-hsulab/ui/input";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { CheckRows, ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { createToken, type AccessTokenList, type CreatedToken, type TokenScope } from "./client";
import { previousEnds } from "./rotation-model";
import { tokenFailure } from "./token-rows";

const lifetimes = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "365", label: "1 年" },
  { value: "never", label: "永不過期" },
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
  const formId = useId();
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
  // 返回 waits for a create in progress: no press at once, greyed only past 300 ms.
  const slow = useDelayedPending(busy);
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
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title={step === "review" ? "確認" : admin ? "建立服務權杖" : "建立權杖"}
        navTitle={admin ? "建立服務權杖" : "建立權杖"}
        info={
          step === "review"
            ? "建立後權杖只會顯示一次。"
            : admin
              ? "服務權杖不屬於任何人，給實驗室的服務或排程使用。"
              : "權杖能以你的身分使用選定的應用，只交給你信任的工具。"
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
              <ValueRow label="有效期限" value={lifetimeLabel} />
              {admin && <ValueRow label="限流" value={limited ? `每分鐘 ${rate} 次` : "不限"} />}
            </Section>
            <Section caption="可以使用的應用">
              {chosen.map((route) => (
                <ValueRow
                  key={route.id}
                  icon={AppWindow}
                  label={route.name}
                  detail={<ValueText truncate="middle">{route.hostname}</ValueText>}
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
                  placeholder={admin ? "每日報表排程" : "筆電上的 Open WebUI"}
                  className={insetControl}
                />
              </FieldRow>
            </Section>
            <Section caption="可以使用的應用">
              {data.routes.length ? (
                <CheckRows
                  options={data.routes.map((route) => ({
                    key: route.id,
                    label: route.name,
                    hint: route.hostname,
                  }))}
                  value={routes}
                  onChange={setRoutes}
                />
              ) : (
                <ValueRow label="沒有可以用權杖的應用" disabled />
              )}
            </Section>
            <Section
              caption="有效期限"
              footer={lifetime === "never" ? "永不過期的權杖外洩時只能手動撤銷。" : undefined}
            >
              <ChoiceRows
                name="token-lifetime"
                value={lifetime}
                onChange={setLifetime}
                options={lifetimes.map(({ value, label }) => ({ value, label }))}
              />
            </Section>
            {admin && (
              <Section caption="限流" info="超過上限的請求收到 429，不影響其他權杖與瀏覽器的使用。">
                <ToggleRow label="每分鐘上限" checked={limited} onChange={setLimited} />
                {limited && (
                  <FieldRow id={`${formId}-limit`} label="上限">
                    <span className="flex items-center gap-2">
                      <NumberInput
                        id={`${formId}-limit`}
                        min={1}
                        max={100_000}
                        value={limit}
                        onChange={setLimit}
                        placeholder="600"
                        className={insetControl}
                      />
                      <span className="shrink-0 text-[15px] text-muted-foreground">次／分</span>
                    </span>
                  </FieldRow>
                )}
              </Section>
            )}
          </>
        )}
      </form>
    </>
  );
}

/** The one-time secret; 完成 opens the new token's page. */
export function CreatedView({
  created,
  crumbs,
  rotated = false,
  done,
}: {
  created: CreatedToken;
  crumbs: Crumb[];
  /** After 輪替: says until when the old secret still works. */
  rotated?: boolean;
  done: () => void;
}) {
  const host = created.item.routes[0]?.hostname ?? "app.apps.hsulab.net";
  const example = `curl https://${host}/ \\\n  -H "Authorization: Bearer ${created.token}"`;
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
        info="在工具的「API key」欄位貼上權杖；路由設了自訂標頭時，改用那個標頭。"
      >
        <CodeBlock code={example} label="範例指令" className="my-0 rounded-none" />
      </Section>
    </>
  );
}
