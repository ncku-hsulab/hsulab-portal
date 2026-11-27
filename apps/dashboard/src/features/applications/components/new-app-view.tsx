import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState, type FormEvent } from "react";
import { isAssignedRole, type AdminApp } from "@/api/contract";
import type { CreateApplicationInput } from "@/api/client";
import { CategoryField } from "@/components/category-field";
import {
  ChoiceList,
  Field,
  Group,
  RoleChips,
  SaveBar,
  settingsInput,
  SubHeader,
} from "@/components/settings-page";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { scrollContentTo } from "@/lib/scroll-root";
import { cn } from "@/lib/utils";
import type { SsoSettings } from "../sso-client";
import { listClass, roleChoices, roleText, typeMeta } from "./app-shared";
import {
  initialSettings,
  normalizedSettings,
  settingsComplete,
  SsoSettingsForm,
} from "./sso-settings-form";

type AppType = AdminApp["type"];
type SsoType = "OIDC" | "SAML";
const ssoTypes: SsoType[] = ["OIDC", "SAML"];
type Step = { key: "type" | "basics" | "sso" | "access" | "confirm"; title: string; info?: string };

const urlInfo = "HTTPS；本機可用 HTTP。不可含帳密、查詢參數或片段。";

/** A sign-in app for a route: prefilled from the route, never listed on its own. */
export type RouteSsoDraft = {
  name: string;
  slug: string;
  category: string;
  url: string;
  /** An example callback on the route's host; the exact path depends on the service. */
  redirectPlaceholder: string;
};

/**
 * A new bookmark or SSO app in short steps (what to add was chosen just before); it is
 * created as a disabled draft and enabled later. For a route, it starts from the route and
 * asks only who may sign in (the route's entry decides who sees it).
 */
export function NewAppView({
  kind,
  backLabel,
  categories,
  customClientId,
  busy,
  error,
  back,
  onSubmit,
  forRoute,
}: {
  kind: "bookmark" | "sso";
  /** Where the way back leads from the first step. */
  backLabel: string;
  categories: string[];
  /** Admins may name the OIDC client; members always get a generated one. */
  customClientId: boolean;
  busy: boolean;
  error: string;
  back: () => void;
  onSubmit: (input: CreateApplicationInput) => Promise<boolean>;
  forRoute?: RouteSsoDraft;
}) {
  const reduced = useReducedMotion();
  const [type, setType] = useState<AppType>(kind === "sso" ? "OIDC" : "BOOKMARK");
  const [name, setName] = useState(forRoute?.name ?? "");
  const [slug, setSlug] = useState(forRoute?.slug ?? "");
  const [category, setCategory] = useState(forRoute?.category ?? DEFAULT_CATEGORY);
  const [url, setUrl] = useState(forRoute?.url ?? "");
  const [description, setDescription] = useState("");
  const [clientId, setClientId] = useState("");
  const [sso, setSso] = useState<SsoSettings>(initialSettings("OIDC"));
  const [directoryRoles, setDirectoryRoles] = useState<string[]>(["member"]);
  const [roles, setRoles] = useState<string[]>(["member"]);
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);

  const sso_ = type === "OIDC" || type === "SAML";
  const steps: Step[] = [
    ...(sso_ ? [{ key: "type" as const, title: "OIDC 還是 SAML" }] : []),
    { key: "basics", title: "名稱與網址" },
    ...(sso_
      ? [
          {
            key: "sso" as const,
            title: "SSO 接入",
            info: "建立後還能修改。只影響這個應用的登入，不會建立或變更 NAS 帳號。",
          },
        ]
      : []),
    {
      key: "access",
      title: forRoute ? "誰能登入" : type === "BOOKMARK" ? "誰看得到" : "誰看得到、誰能登入",
      info: forRoute
        ? "入口只顯示路由；誰看得到在路由的「誰看得到」設定。"
        : "入口顯示與登入資格分開檢查；隱藏入口不會取消登入資格。",
    },
    { key: "confirm", title: "確認", info: "建立後是未啟用的草稿；確認設定後再啟用。" },
  ];
  const current = steps[Math.min(step, steps.length - 1)]!;
  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    scrollContentTo(0);
  };
  const blocked =
    (current.key === "basics" &&
      (!name.trim() || !/^[a-z][a-z0-9-]{2,63}$/.test(slug) || !category.trim() || !url.trim())) ||
    (current.key === "sso" && !settingsComplete(sso)) ||
    (current.key === "access" &&
      ((!forRoute && directoryRoles.length === 0) || (type !== "BOOKMARK" && roles.length === 0)));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (current.key !== "confirm") return moveTo(step + 1);
    await onSubmit({
      slug: slug.trim(),
      name: name.trim(),
      description: description.trim(),
      category: category.trim(),
      type,
      url: url.trim(),
      roles: (type === "BOOKMARK" ? directoryRoles : roles).filter(isAssignedRole),
      directoryRoles: (forRoute ? roles : directoryRoles).filter(isAssignedRole),
      ...(type === "OIDC" && customClientId && clientId.trim()
        ? { oidcClientId: clientId.trim() }
        : {}),
      ...(sso_ ? { protocolSettings: normalizedSettings(sso) } : {}),
    });
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <SubHeader
        back={step === 0 ? backLabel : steps[step - 1]!.title}
        onBack={() => (step === 0 ? back() : moveTo(step - 1))}
        title={current.title}
        info={current.info}
      />
      <ol aria-label="步驟" className="mb-6 flex gap-1.5">
        {steps.map((item, index) => (
          <li
            key={item.key}
            aria-current={index === step ? "step" : undefined}
            className={cn(
              "h-1.5 flex-1 rounded-full transition-colors",
              index <= step ? "bg-primary" : "bg-muted",
            )}
          >
            <span className="sr-only">
              第 {index + 1} 步：{item.title}
            </span>
          </li>
        ))}
      </ol>
      <AnimatePresence mode="wait" initial={false} custom={direction}>
        <motion.div
          key={current.key}
          initial={reduced ? false : { opacity: 0, x: direction * 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={
            reduced
              ? { opacity: 0 }
              : { opacity: 0, x: direction * -24, transition: { duration: 0.12 } }
          }
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {current.key === "type" && (
            <ChoiceList
              name="app-type"
              value={type as SsoType}
              onChange={(next) => {
                setType(next);
                setSso(initialSettings(next));
              }}
              options={ssoTypes.map((value) => ({
                value,
                label: typeMeta[value].label,
                hint: typeMeta[value].hint,
                icon: typeMeta[value].icon,
              }))}
            />
          )}
          {current.key === "basics" && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
              <Field id="new-name" label="名稱">
                <Input
                  id="new-name"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="例如：NAS"
                  className={settingsInput}
                />
              </Field>
              <Field
                id="new-slug"
                label="識別碼"
                info="小寫英文字母開頭，後接小寫字母、數字或連字號，3–64 字；建立後不能更改。"
              >
                <Input
                  id="new-slug"
                  required
                  maxLength={64}
                  autoCapitalize="off"
                  spellCheck={false}
                  value={slug}
                  onChange={(event) =>
                    setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))
                  }
                  placeholder="nas"
                  className={`${settingsInput} font-mono`}
                />
              </Field>
              <CategoryField
                id="new-category"
                value={category}
                categories={categories}
                onChange={setCategory}
              />
              <Field id="new-url" label="網址" info={urlInfo}>
                <Input
                  id="new-url"
                  required
                  type="url"
                  inputMode="url"
                  maxLength={2048}
                  placeholder="https://example.org"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  className={`${settingsInput} font-mono`}
                />
              </Field>
              <Field id="new-description" label="說明（選填）">
                <Textarea
                  id="new-description"
                  maxLength={500}
                  rows={2}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  className="rounded-xl bg-card text-[15px]"
                />
              </Field>
            </div>
          )}
          {current.key === "sso" && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
              {type === "OIDC" && customClientId && (
                <Field
                  id="new-client"
                  label="Client ID（選填）"
                  info="留空會產生專用 ID；建立後不能更改。Secret 建立後在 SSO 設定中查看。"
                >
                  <Input
                    id="new-client"
                    maxLength={120}
                    placeholder="留空自動產生"
                    value={clientId}
                    onChange={(event) => setClientId(event.target.value)}
                    className={`${settingsInput} font-mono`}
                  />
                </Field>
              )}
              <SsoSettingsForm
                value={sso}
                onChange={setSso}
                disabled={busy}
                redirectPlaceholder={forRoute?.redirectPlaceholder}
              />
            </div>
          )}
          {current.key === "access" && (
            <>
              {!forRoute && (
                <Group title="誰在入口看得到">
                  <RoleChips
                    label="誰在入口看得到"
                    roles={roleChoices}
                    value={directoryRoles}
                    onChange={setDirectoryRoles}
                  />
                </Group>
              )}
              {type !== "BOOKMARK" && (
                <Group title="誰能登入">
                  <RoleChips
                    label="誰能登入"
                    roles={roleChoices}
                    value={roles}
                    onChange={setRoles}
                  />
                </Group>
              )}
            </>
          )}
          {current.key === "confirm" && (
            <dl className={listClass}>
              {(
                [
                  ["類型", typeMeta[type].label],
                  ["名稱", name.trim()],
                  ["識別碼", slug],
                  ["類別", category.trim()],
                  ["網址", url.trim()],
                  ...(forRoute ? [] : [["看得到", roleText(directoryRoles)]]),
                  ...(type === "BOOKMARK" ? [] : [["能登入", roleText(roles)]]),
                ] as [string, string][]
              ).map(([label, value]) => (
                <div
                  key={label}
                  className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3 px-4 py-3 text-sm"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-medium break-words">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </motion.div>
      </AnimatePresence>
      <SaveBar
        label={current.key === "confirm" ? (forRoute ? "建立並附加" : "建立草稿") : "下一步"}
        busy={busy}
        disabled={blocked}
        error={error}
      />
    </form>
  );
}
