import { ImageUp, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { isAssignedRole, type AdminApp } from "@/api/contract";
import { ApplicationIcon } from "@/components/application-icon";
import { CategoryField } from "@/components/category-field";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  Field,
  Group,
  RoleChips,
  SaveBar,
  settingsInput,
  SubHeader,
} from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { AppSection } from "../lib/views";
import { listClass, roleChoices, type AppChanges } from "./app-shared";

const titles: Record<AppSection, string> = {
  basics: "名稱與網址",
  icon: "圖示",
  access: "誰看得到、誰能登入",
  listing: "列表顯示",
  maintenance: "維護資訊",
};

const urlInfo = "HTTPS；本機可用 HTTP。不可含帳密、查詢參數或片段。";
const sameRoles = (a: string[], b: string[]) =>
  a.length === b.length && a.every((role) => b.includes(role));

/** One setting of one app, on its own page; saving returns to the app. */
export function AppSectionView({
  app,
  section,
  categories,
  busy,
  back,
  onSave,
  onIconUpload,
  onIconRemove,
  signInOnly = false,
  backLabel,
}: {
  app: AdminApp;
  section: AppSection;
  categories: string[];
  busy: boolean;
  back: () => void;
  onSave: (changes: AppChanges) => Promise<boolean>;
  onIconUpload: (file: File) => Promise<boolean>;
  onIconRemove: () => Promise<boolean>;
  /** A route's sign-in app: only who may sign in (the route decides who sees the entry). */
  signInOnly?: boolean;
  backLabel?: string;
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
  const [sortOrder, setSortOrder] = useState(String(app.sortOrder));
  const [maintenanceOn, setMaintenanceOn] = useState(app.maintenance !== null);
  const [reason, setReason] = useState(app.maintenance?.reason ?? "");
  const [alternativeUrl, setAlternativeUrl] = useState(app.maintenance?.alternativeUrl ?? "");

  // A route's address and sign-in rules belong to the route; the NAS app's to its settings.
  const ownUrl = app.managedBy !== "app-route";
  const ownSignIn = app.type !== "BOOKMARK" && app.managedBy === null;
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
        back={back}
        onUpload={onIconUpload}
        onRemove={onIconRemove}
      />
    );

  return (
    <form onSubmit={(event) => void submit(event)}>
      <SubHeader
        back={backLabel ?? app.name}
        onBack={back}
        title={
          section === "basics" && !ownUrl
            ? "名稱與類別"
            : section === "access" && signInOnly
              ? "誰能登入"
              : section === "access" && !ownSignIn
                ? "誰看得到"
                : titles[section]
        }
      />
      {section === "basics" && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <Field id="app-name" label="名稱">
            <Input
              id="app-name"
              value={name}
              maxLength={120}
              required
              onChange={(event) => setName(event.target.value)}
              className={settingsInput}
            />
          </Field>
          <CategoryField
            id="app-category"
            value={category}
            categories={categories}
            onChange={setCategory}
          />
          {ownUrl ? (
            <Field id="app-url" label="網址" info={urlInfo}>
              <Input
                id="app-url"
                type="url"
                inputMode="url"
                value={url}
                required
                onChange={(event) => setUrl(event.target.value)}
                className={`${settingsInput} font-mono`}
              />
            </Field>
          ) : (
            <p className="px-1 text-[13px] text-muted-foreground">
              網址跟著路由走，在路由設定的「網址」修改。
            </p>
          )}
          <Field id="app-description" label="說明">
            <Textarea
              id="app-description"
              value={description}
              maxLength={500}
              rows={3}
              onChange={(event) => setDescription(event.target.value)}
              className="rounded-xl bg-card text-[15px]"
            />
          </Field>
        </div>
      )}
      {section === "access" && (
        <>
          {!signInOnly && (
            <Group title="誰在入口看得到" info="只決定入口顯示，不授予登入或應用內權限。">
              <RoleChips
                label="誰在入口看得到"
                roles={roleChoices}
                value={directoryRoles}
                onChange={setDirectoryRoles}
              />
              {otherDirectoryRoles && <OtherRoles />}
            </Group>
          )}
          {!ownSignIn && app.type !== "BOOKMARK" && (
            <p className="px-1 text-[13px] text-muted-foreground">
              {app.managedBy === "nas"
                ? "誰能登入 NAS 在 NAS 帳號管理設定。"
                : "誰能開啟在路由設定的「誰可以開啟」修改。"}
            </p>
          )}
          {ownSignIn && (
            <Group
              title="誰能登入"
              info="身份服務或 gateway 獨立檢查；在入口隱藏不會取消登入資格。"
            >
              <RoleChips label="誰能登入" roles={roleChoices} value={roles} onChange={setRoles} />
              {otherRoles && <OtherRoles />}
            </Group>
          )}
        </>
      )}
      {section === "listing" && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <label
            htmlFor="app-listed"
            className="flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl bg-card px-4 py-3"
          >
            <span className="min-w-0 flex-1 text-[15px] font-medium">顯示於應用列表</span>
            <Switch id="app-listed" checked={listed} onCheckedChange={setListed} />
          </label>
          <Field id="app-order" label="排序" info="數字小的在前；關閉列表顯示不會撤銷登入權限。">
            <Input
              id="app-order"
              type="number"
              inputMode="numeric"
              min={0}
              max={9999}
              value={sortOrder}
              onChange={(event) => setSortOrder(event.target.value)}
              className={`${settingsInput} w-32 font-mono`}
            />
          </Field>
        </div>
      )}
      {section === "maintenance" && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <label
            htmlFor="app-maintenance"
            className="flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl bg-card px-4 py-3"
          >
            <span className="min-w-0 flex-1 text-[15px] font-medium">顯示維護資訊</span>
            <Switch
              id="app-maintenance"
              checked={maintenanceOn}
              onCheckedChange={setMaintenanceOn}
            />
          </label>
          {maintenanceOn && (
            <>
              <Field
                id="app-maintenance-reason"
                label="維護原因"
                info={
                  app.type === "BOOKMARK"
                    ? "成員會看到原因與替代入口；外部網站仍管理自己的存取。"
                    : "成員會看到原因與替代入口；要停止新的登入請改用「停用」。"
                }
              >
                <Textarea
                  id="app-maintenance-reason"
                  required
                  maxLength={500}
                  rows={3}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  className="rounded-xl bg-card text-[15px]"
                />
              </Field>
              <Field id="app-alternative-url" label="替代入口（選填）" info={urlInfo}>
                <Input
                  id="app-alternative-url"
                  type="url"
                  maxLength={2048}
                  value={alternativeUrl}
                  onChange={(event) => setAlternativeUrl(event.target.value)}
                  className={`${settingsInput} font-mono`}
                />
              </Field>
            </>
          )}
        </div>
      )}
      <SaveBar label="儲存" busy={busy} disabled={!changed || invalid} />
    </form>
  );
}

function OtherRoles() {
  return (
    <p className="mt-2 px-1 text-xs text-warning">
      目前設定含此介面不支援的角色，儲存會覆蓋；請先確認。
    </p>
  );
}

function IconSection({
  app,
  busy,
  back,
  onUpload,
  onRemove,
}: {
  app: AdminApp;
  busy: boolean;
  back: () => void;
  onUpload: (file: File) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <SubHeader
        back={app.name}
        onBack={back}
        title="圖示"
        info="靜態 PNG、JPEG 或 WebP，最多 2 MiB；會保留比例與安全邊距，存成 128×128 WebP。"
      />
      <div className={`${listClass} flex flex-col items-center gap-4 px-4 py-8`}>
        <span className="scale-[1.6] py-3">
          <ApplicationIcon app={app} />
        </span>
        <p className="text-sm text-muted-foreground">
          {app.iconId ? "已上傳圖示" : "未上傳，使用名稱首字"}
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (file.size > 2 * 1024 * 1024) return setError("圖片不可超過 2 MiB。");
              setError("");
              await onUpload(file);
            }}
          />
          <Button className="rounded-full" disabled={busy} onClick={() => input.current?.click()}>
            <ImageUp />
            {app.iconId ? "更換圖示" : "上傳圖示"}
          </Button>
          {app.iconId && (
            <Button
              variant="ghost"
              className="rounded-full text-destructive hover:text-destructive"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              <Trash2 />
              移除
            </Button>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="移除應用圖示？"
        description="應用列表會改顯示名稱的第一個字。"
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
