import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useState, type FormEvent } from "react";
import { useFlowDialog } from "@ncku-hsulab/ui/flow-dialog";
import { isAssignedRole, type AdminApp, type DirectoryApp } from "@/api/contract";
import type { CreateApplicationInput } from "@/api/client";
import { FieldRow, Section, ValueRow, insetControl } from "@ncku-hsulab/ui/list";
import { SaveBar } from "@ncku-hsulab/ui/settings-page";
import { StepHeading, StepList } from "@ncku-hsulab/ui/step-list";
import { Input } from "@ncku-hsulab/ui/input";
import { Textarea } from "@ncku-hsulab/ui/textarea";
import { scrollContentTo } from "@ncku-hsulab/ui/lib/scroll-root";
import {
  DirectoryFields,
  afterFor,
  neighbours,
  type Position,
} from "@/features/app-kinds/directory-fields";
import type { SsoSettings } from "../sso-client";
import {
  CategoryRows,
  RoleRows,
  roleText,
  SelectRows,
  textareaControl,
  typeMeta,
} from "./app-shared";
import {
  initialSettings,
  normalizedSettings,
  settingsComplete,
  SsoSettingsForm,
} from "./sso-settings-form";

type AppType = AdminApp["type"];
type SsoType = "OIDC" | "SAML";
const ssoTypes: SsoType[] = ["OIDC", "SAML"];
type Step = {
  key: "type" | "basics" | "sso" | "access" | "directory" | "confirm";
  title: string;
  info?: string;
};

/** What is set after creation: whether it is listed, and the app it follows (null: first). */
export type DirectoryPlacement = { listed: boolean; after: string | null };

const urlInfo = "HTTPS（本機可用 HTTP），不含帳密、查詢或片段。";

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
  categories,
  customClientId,
  busy,
  error,
  back,
  onSubmit,
  forRoute,
  apps = [],
  isAdmin = false,
}: {
  kind: "bookmark" | "sso";
  categories: string[];
  /** Admins may name the OIDC client; members always get a generated one. */
  customClientId: boolean;
  busy: boolean;
  error: string;
  /** 取消 on the first step: leave the flow. */
  back: () => void;
  onSubmit: (input: CreateApplicationInput, placement?: DirectoryPlacement) => Promise<boolean>;
  forRoute?: RouteSsoDraft;
  /** 應用目錄 as the person sees it, for 位置. */
  apps?: readonly DirectoryApp[];
  /** The creator is an administrator: an app without a category goes to 未分類. */
  isAdmin?: boolean;
}) {
  const reduced = useReducedMotion();
  // In 新增應用's dialog: its body scrolls, its footer holds the buttons, closing asks first.
  const flow = useFlowDialog();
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
  const [listed, setListed] = useState(true);
  const [position, setPosition] = useState<Position>("end");
  const [step, setStep] = useState(0);
  // Creating greys the fields only past 300 ms (the sheet's button refuses a second press).
  const slow = useDelayedPending(busy);
  const [direction, setDirection] = useState(1);

  const sso_ = type === "OIDC" || type === "SAML";
  const steps: Step[] = [
    ...(sso_ ? [{ key: "type" as const, title: "協定" }] : []),
    { key: "basics", title: "基本資料" },
    ...(sso_
      ? [
          {
            key: "sso" as const,
            title: "登入設定",
            info: "建立後還能修改；只影響這個應用的登入。",
          },
        ]
      : []),
    ...(type !== "BOOKMARK"
      ? [
          {
            key: "access" as const,
            title: "誰能登入",
            info: forRoute
              ? "應用目錄只顯示自架服務；誰看得到在它的設定。"
              : "和誰在應用目錄看得到分開設定。",
          },
        ]
      : []),
    // A route's sign-in app is never listed on its own.
    ...(forRoute ? [] : [{ key: "directory" as const, title: "應用目錄" }]),
    { key: "confirm", title: "確認", info: "建立後是未啟用的草稿，確認後再啟用。" },
  ];
  const current = steps[Math.min(step, steps.length - 1)]!;
  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    if (flow) flow.scrollTop();
    else scrollContentTo(0);
  };
  const dirty = step > 0 || [name, slug, url, description].some((value) => value.trim() !== "");
  useEffect(() => {
    flow?.setDirty(dirty);
    return () => flow?.setDirty(false);
  }, [flow, dirty]);
  const blocked =
    (current.key === "basics" &&
      (!name.trim() || !/^[a-z][a-z0-9-]{2,63}$/.test(slug) || !category.trim() || !url.trim())) ||
    (current.key === "sso" && !settingsComplete(sso)) ||
    (current.key === "access" && roles.length === 0) ||
    (current.key === "directory" && listed && (directoryRoles.length === 0 || !category.trim()));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (current.key !== "confirm") return moveTo(step + 1);
    await onSubmit(
      {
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
      },
      forRoute
        ? undefined
        : {
            listed,
            after: afterFor(neighbours(apps, category, isAdmin), position),
          },
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <StepList
        steps={steps.map((item) => item.title)}
        current={step}
        onSelect={(index) => moveTo(index)}
      />
      <StepHeading title={current.title} info={current.info} />
      {/* Steps only enter (docs/UI-PATTERNS.md §5): a fast 下一步 never leaves a blank. */}
      <m.div
        key={current.key}
        initial={reduced ? false : { opacity: 0, x: direction * 24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        {current.key === "type" && (
          <Section label="協定">
            <SelectRows
              name="app-type"
              value={type as SsoType}
              onChange={(next) => {
                setType(next);
                setSso(initialSettings(next));
              }}
              options={ssoTypes.map((value) => ({
                value,
                label: typeMeta[value].label,
                detail: typeMeta[value].hint,
                icon: typeMeta[value].icon,
              }))}
            />
          </Section>
        )}
        {current.key === "basics" && (
          <>
            <Section label="名稱與網址" footer={urlInfo}>
              <FieldRow id="new-name" label="名稱">
                <Input
                  id="new-name"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="例如：NAS"
                  className={insetControl}
                />
              </FieldRow>
              <FieldRow
                id="new-slug"
                label="識別碼"
                info="小寫英文字母開頭，接小寫字母、數字或連字號，3–64 字；建立後不能更改。"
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
                  className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                />
              </FieldRow>
              <FieldRow id="new-url" label="網址">
                <Input
                  id="new-url"
                  required
                  type="url"
                  inputMode="url"
                  maxLength={2048}
                  placeholder="https://example.org"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                />
              </FieldRow>
              <FieldRow id="new-description" label="說明" stacked>
                <Textarea
                  id="new-description"
                  maxLength={500}
                  rows={2}
                  placeholder="選填"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  className={textareaControl}
                />
              </FieldRow>
            </Section>
            {forRoute && (
              <CategoryRows
                id="new-category"
                value={category}
                categories={categories}
                onChange={setCategory}
              />
            )}
          </>
        )}
        {current.key === "sso" && (
          <>
            {type === "OIDC" && customClientId && (
              <Section label="Client ID" footer="留空會自動產生；建立後不能更改。">
                <FieldRow id="new-client" label="Client ID">
                  <Input
                    id="new-client"
                    maxLength={120}
                    placeholder="自動產生"
                    value={clientId}
                    onChange={(event) => setClientId(event.target.value)}
                    className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                  />
                </FieldRow>
              </Section>
            )}
            <SsoSettingsForm
              value={sso}
              onChange={setSso}
              disabled={slow}
              redirectPlaceholder={forRoute?.redirectPlaceholder}
            />
          </>
        )}
        {current.key === "access" && (
          <Section caption="誰能登入">
            <RoleRows name="new-roles" value={roles} onChange={setRoles} />
          </Section>
        )}
        {current.key === "directory" && (
          <DirectoryFields
            id="new-app"
            listed={listed}
            onListed={setListed}
            roles={
              <RoleRows
                name="new-directory-roles"
                value={directoryRoles}
                onChange={setDirectoryRoles}
              />
            }
            category={category}
            onCategory={(next) => {
              setCategory(next);
              setPosition("end");
            }}
            categories={categories}
            position={position}
            onPosition={setPosition}
            apps={apps}
            isAdmin={isAdmin}
          />
        )}
        {current.key === "confirm" && (
          <Section label="檢查">
            {(
              [
                ["類型", typeMeta[type].label],
                ["名稱", name.trim()],
                ["識別碼", slug],
                ["網址", url.trim()],
                ...(forRoute
                  ? [["類別", category.trim()]]
                  : listed
                    ? [
                        ["應用目錄", roleText(directoryRoles)],
                        ["類別", category.trim()],
                      ]
                    : [["應用目錄", "不顯示"]]),
                ...(type === "BOOKMARK" ? [] : [["能登入", roleText(roles)]]),
              ] as [string, string][]
            ).map(([label, value]) => (
              <ValueRow key={label} label={label} value={value} />
            ))}
          </Section>
        )}
      </m.div>
      <SaveBar
        tour="app-form-submit"
        label={current.key === "confirm" ? (forRoute ? "建立並附加" : "建立草稿") : "下一步"}
        busy={busy}
        disabled={blocked}
        error={error}
        secondary={{
          // In the dialog the first step goes back to what to add.
          label: step === 0 && !flow ? "取消" : "上一步",
          onClick: () => {
            if (step > 0) moveTo(step - 1);
            else if (flow) flow.leave(back);
            else back();
          },
        }}
      />
    </form>
  );
}
