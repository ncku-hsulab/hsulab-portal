import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { Shapes, Trash2 } from "lucide-react";
import { NumberInput } from "@ncku-hsulab/ui/number-input";
import { useState, type FormEvent } from "react";
import { isAssignedRole, type AdminApp } from "@/api/contract";
import type { IconPresetInput } from "@/api/client";
import { IconPicker, uploadHint } from "./icon-picker";
import { ApplicationIcon } from "@/components/application-icon";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import {
  ActionRow,
  FieldRow,
  Footnote,
  Section,
  insetControl,
  ToggleRow,
} from "@ncku-hsulab/ui/list";
import { SaveBar } from "@ncku-hsulab/ui/settings-page";
import { Input } from "@ncku-hsulab/ui/input";
import { Textarea } from "@ncku-hsulab/ui/textarea";
import type { AppSection } from "../lib/views";
import { CategoryRows, RoleRows, textareaControl, type AppChanges } from "./app-shared";

const titles: Record<AppSection, string> = {
  basics: "名稱與網址",
  icon: "圖示",
  access: "存取",
  listing: "列表顯示",
  maintenance: "維護資訊",
};

/** A setting page's title, for the page around it: a route's address and sign-in live elsewhere. */
export function sectionTitle(
  app: Pick<AdminApp, "managedBy" | "type">,
  section: AppSection,
  signInOnly = false,
): string {
  const ownUrl = app.managedBy !== "app-route";
  const ownSignIn = app.type !== "BOOKMARK" && app.managedBy === null;
  if (section === "basics" && !ownUrl) return "名稱與類別";
  if (section === "access" && signInOnly) return "誰能登入";
  if (section === "access" && !ownSignIn) return "誰看得到";
  return titles[section];
}

/** What a setting page is for, behind the ⓘ next to its title. */
export const sectionInfo: Partial<Record<AppSection, string>> = {
  icon: `從圖示庫選一個並配上底色，或上傳圖片：${uploadHint}`,
  listing: "在我的應用裡顯示與否和順序；不影響誰能登入。",
  maintenance: "成員會在我的應用看到原因與替代入口。",
};

const urlInfo = "HTTPS（本機可用 HTTP），不含帳密、查詢或片段。";
const sameRoles = (a: string[], b: string[]) =>
  a.length === b.length && a.every((role) => b.includes(role));

/**
 * One setting of one app, as a form; the page around it gives the title (sectionTitle).
 * `back` runs after a save (the parent page, or nothing for a form that stays on its tab).
 */
export function AppSectionView({
  app,
  section,
  categories,
  busy,
  back,
  onSave,
  onIconUpload,
  onIconPreset,
  onIconRemove,
  signInOnly = false,
  admin = false,
}: {
  app: AdminApp;
  section: AppSection;
  categories: string[];
  busy: boolean;
  back: () => void;
  onSave: (changes: AppChanges) => Promise<boolean>;
  onIconUpload: (file: File) => Promise<boolean>;
  onIconPreset: (choice: IconPresetInput) => Promise<boolean>;
  onIconRemove: () => Promise<boolean>;
  /** A route's sign-in app: only who may sign in (the route decides who sees the entry). */
  signInOnly?: boolean;
  /** 管理主控台: admin-only settings such as 需要 NAS 帳號. */
  admin?: boolean;
}) {
  const [name, setName] = useState(app.name);
  const [description, setDescription] = useState(app.description);
  const [category, setCategory] = useState(app.category);
  const [url, setUrl] = useState(app.url);
  const otherRoles = app.roles.some((role) => !isAssignedRole(role));
  const otherDirectoryRoles = app.directoryRoles.some((role) => !isAssignedRole(role));
  const [roles, setRoles] = useState<string[]>(app.roles);
  const [directoryRoles, setDirectoryRoles] = useState<string[]>(app.directoryRoles);
  const [listed, setListed] = useState(app.listed);
  const [requiresNas, setRequiresNas] = useState(app.requiresNasAccount);
  const [sortOrder, setSortOrder] = useState(String(app.sortOrder));
  const [maintenanceOn, setMaintenanceOn] = useState(app.maintenance !== null);
  const [reason, setReason] = useState(app.maintenance?.reason ?? "");
  const [alternativeUrl, setAlternativeUrl] = useState(app.maintenance?.alternativeUrl ?? "");

  // A route's address and sign-in rules belong to the route; the NAS app's to its settings.
  const ownUrl = app.managedBy !== "app-route";
  const ownSignIn = app.type !== "BOOKMARK" && app.managedBy === null;
  const nasOption = admin && ownSignIn && app.type === "OIDC";
  let changes: AppChanges = {};
  let invalid = false;
  if (section === "basics") {
    changes = {
      ...(name.trim() !== app.name ? { name: name.trim() } : {}),
      ...(description.trim() !== app.description ? { description: description.trim() } : {}),
      ...(category.trim() !== app.category ? { category: category.trim() } : {}),
      ...(ownUrl && url.trim() !== app.url ? { url: url.trim() } : {}),
    };
    invalid = !name.trim() || !category.trim() || (ownUrl && !url.trim());
  } else if (section === "access") {
    changes = {
      ...(!signInOnly && !otherDirectoryRoles && !sameRoles(directoryRoles, app.directoryRoles)
        ? { directoryRoles: directoryRoles.filter(isAssignedRole) }
        : {}),
      ...(ownSignIn && !otherRoles && !sameRoles(roles, app.roles)
        ? { roles: roles.filter(isAssignedRole) }
        : {}),
      ...(nasOption && requiresNas !== app.requiresNasAccount
        ? { requiresNasAccount: requiresNas }
        : {}),
    };
    invalid = (!signInOnly && directoryRoles.length === 0) || (ownSignIn && roles.length === 0);
  } else if (section === "listing") {
    changes = {
      ...(listed !== app.listed ? { listed } : {}),
      ...(sortOrder !== "" && Number(sortOrder) !== app.sortOrder
        ? { sortOrder: Number(sortOrder) }
        : {}),
    };
    invalid = sortOrder === "" || Number(sortOrder) < 0 || Number(sortOrder) > 9999;
  } else if (section === "maintenance") {
    const next = maintenanceOn
      ? { reason: reason.trim(), alternativeUrl: alternativeUrl.trim() || null }
      : null;
    if (
      (next?.reason ?? null) !== (app.maintenance?.reason ?? null) ||
      (next?.alternativeUrl ?? null) !== (app.maintenance?.alternativeUrl ?? null)
    )
      changes = { maintenance: next };
    invalid = maintenanceOn && !reason.trim();
  }
  const changed = Object.keys(changes).length > 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await onSave(changes)) back();
  }

  if (section === "icon")
    return (
      <IconSection
        app={app}
        busy={busy}
        onUpload={onIconUpload}
        onPreset={onIconPreset}
        onRemove={onIconRemove}
      />
    );

  return (
    <form onSubmit={(event) => void submit(event)}>
      {section === "basics" && (
        <>
          <Section
            label="名稱與網址"
            footer={ownUrl ? urlInfo : "網址跟著自架服務，在它的「概覽」修改。"}
          >
            <FieldRow id="app-name" label="名稱">
              <Input
                id="app-name"
                value={name}
                maxLength={120}
                required
                onChange={(event) => setName(event.target.value)}
                className={insetControl}
              />
            </FieldRow>
            {ownUrl && (
              <FieldRow id="app-url" label="網址">
                <Input
                  id="app-url"
                  type="url"
                  inputMode="url"
                  value={url}
                  required
                  onChange={(event) => setUrl(event.target.value)}
                  className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                />
              </FieldRow>
            )}
            <FieldRow id="app-description" label="說明" stacked>
              <Textarea
                id="app-description"
                value={description}
                maxLength={500}
                rows={3}
                placeholder="選填"
                onChange={(event) => setDescription(event.target.value)}
                className={textareaControl}
              />
            </FieldRow>
          </Section>
          <CategoryRows
            id="app-category"
            value={category}
            categories={categories}
            onChange={setCategory}
          />
        </>
      )}
      {section === "access" && (
        <>
          {!signInOnly && (
            <Section
              caption="誰看得到"
              info="只決定入口顯示，不授予登入或應用內權限。"
              footer={otherDirectoryRoles ? otherRolesNote : undefined}
            >
              <RoleRows
                name="app-directory-roles"
                value={directoryRoles}
                onChange={setDirectoryRoles}
              />
            </Section>
          )}
          {ownSignIn && (
            <Section
              caption="誰能登入"
              info="身份服務或 gateway 另外檢查；在入口隱藏不會取消登入資格。"
              footer={otherRoles ? otherRolesNote : undefined}
            >
              <RoleRows name="app-roles" value={roles} onChange={setRoles} />
            </Section>
          )}
          {nasOption && (
            <Section footer="登入時也要有已啟用的 NAS 帳號，以 NAS 使用者名稱登入。">
              <ToggleRow label="需要 NAS 帳號" checked={requiresNas} onChange={setRequiresNas} />
            </Section>
          )}
          {!ownSignIn && app.type !== "BOOKMARK" && (
            <Footnote>
              {app.managedBy === "nas"
                ? "誰能登入 NAS 在 NAS 帳號設定。"
                : "誰能開啟在自架服務的「存取」設定。"}
            </Footnote>
          )}
        </>
      )}
      {section === "listing" && (
        <Section label="列表顯示" footer="數字小的排在前面。">
          <ToggleRow label="顯示於我的應用" checked={listed} onChange={setListed} />
          <FieldRow id="app-order" label="排序">
            <NumberInput
              id="app-order"
              min={0}
              max={9999}
              value={sortOrder}
              onChange={setSortOrder}
              placeholder="0"
              className={`${insetControl} text-right font-mono`}
            />
          </FieldRow>
        </Section>
      )}
      {section === "maintenance" && (
        <Section
          label="維護資訊"
          footer={app.type === "BOOKMARK" ? undefined : "要停止登入，請改用「停用」。"}
        >
          <ToggleRow label="顯示維護資訊" checked={maintenanceOn} onChange={setMaintenanceOn} />
          {maintenanceOn && (
            <>
              <FieldRow id="app-maintenance-reason" label="原因" stacked>
                <Textarea
                  id="app-maintenance-reason"
                  required
                  maxLength={500}
                  rows={3}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  className={textareaControl}
                />
              </FieldRow>
              <FieldRow id="app-alternative-url" label="替代入口">
                <Input
                  id="app-alternative-url"
                  type="url"
                  maxLength={2048}
                  placeholder="選填"
                  value={alternativeUrl}
                  onChange={(event) => setAlternativeUrl(event.target.value)}
                  className={`${insetControl} font-mono text-[14px] md:text-[14px]`}
                />
              </FieldRow>
            </>
          )}
        </Section>
      )}
      <SaveBar label="儲存" busy={busy} disabled={!changed || invalid} />
    </form>
  );
}

const otherRolesNote = "含這裡不支援的角色，儲存會覆蓋。";

function IconSection({
  app,
  busy,
  onUpload,
  onPreset,
  onRemove,
}: {
  app: AdminApp;
  busy: boolean;
  onUpload: (file: File) => Promise<boolean>;
  onPreset: (choice: IconPresetInput) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}) {
  const [picking, setPicking] = useState(false);
  const [session, setSession] = useState(0);
  const [confirming, setConfirming] = useState(false);
  // An upload or removal refuses another at once; the rows grey out only past 300 ms.
  const slow = useDelayedPending(busy);
  return (
    <>
      <div className="flex flex-col items-center px-4 pt-4 pb-8">
        <span className="scale-[1.6] py-3">
          <ApplicationIcon app={app} />
        </span>
      </div>
      <Section label="圖示" footer={app.iconId ? undefined : "沒有圖示時顯示名稱首字。"}>
        <ActionRow
          icon={Shapes}
          label={app.iconId ? "更換圖示" : "選擇圖示"}
          disabled={slow}
          onClick={() => {
            if (busy) return;
            setSession((value) => value + 1);
            setPicking(true);
          }}
        />
        {app.iconId && (
          <ActionRow
            icon={Trash2}
            label="移除圖示"
            destructive
            disabled={slow}
            onClick={() => !busy && setConfirming(true)}
          />
        )}
      </Section>
      {session > 0 && (
        <IconPicker
          key={session}
          open={picking}
          onOpenChange={setPicking}
          title="應用圖示"
          name={app.name}
          preview="app"
          current={{
            source: app.iconId
              ? `/api/v1/apps/${encodeURIComponent(app.id)}/icon?v=${app.iconId}`
              : null,
            preset: app.iconPreset,
          }}
          busy={busy}
          onPreset={onPreset}
          onUpload={onUpload}
          onRemove={onRemove}
        />
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="移除應用圖示？"
        description="我的應用會改顯示名稱首字。"
        confirmLabel="移除圖示"
        destructive
        busy={busy}
        onConfirm={() => {
          void onRemove().then((done) => done && setConfirming(false));
        }}
      />
    </>
  );
}
