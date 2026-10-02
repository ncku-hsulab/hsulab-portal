import { ArrowLeft, ArrowUpRight, Loader2, Pencil, Power, PowerOff } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState, type ReactNode } from "react";
import { isAssignedRole } from "@/api/contract";
import type { AdminApp, AssignedRole } from "@/api/contract";
import { StatusBadge } from "@/components/status-badge";
import { ApplicationIcon } from "@/components/application-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useMediaQuery } from "@/hooks/use-media-query";
import { ApplicationRolePicker } from "./application-role-picker";
import { ApplicationIconEditor, type IconActions } from "./application-icon-editor";

export type AppChanges = {
  name?: string;
  description?: string;
  category?: string;
  url?: string;
  roles?: AssignedRole[];
  directoryRoles?: AssignedRole[];
  listed?: boolean;
  sortOrder?: number;
  maintenance?: AdminApp["maintenance"];
};

const typeLabel: Record<AdminApp["type"], string> = {
  BOOKMARK: "書籤",
  OIDC: "OIDC 登入",
  SAML: "SAML 登入",
  FORWARD_AUTH: "前置驗證",
};

/** What enabling means for each type, shown before it is confirmed. */
function typeNote(app: AdminApp): string {
  switch (app.type) {
    case "BOOKMARK":
      return "書籤只決定誰在入口看得到它，不保護目的網址。";
    case "OIDC":
      return `需要伺服器已配置 OIDC client「${app.oidcClientId ?? "未提供"}」。啟用不代表登入互通已測試。`;
    case "SAML":
      return `需要伺服器已配置 SAML issuer 與 slug「${app.slug}」的 SP。啟用不代表斷言互通已測試。`;
    case "FORWARD_AUTH":
      return "需要伺服器已配置 ForwardAuth gateway 與金鑰。啟用不代表代理路由已部署。";
  }
}

type View = "detail" | "edit" | "enable" | "disable";
const depth: Record<View, number> = { detail: 0, edit: 1, enable: 1, disable: 1 };

/**
 * One app, one level below the list: its details first, then editing or enabling slide in.
 * A sheet from the right on wide screens and from the bottom on phones.
 */
export function ApplicationSheet({
  app,
  categories,
  busy,
  onClose,
  onSave,
  onEnable,
  onDisable,
  onIconUpload,
  onIconRemove,
}: {
  app: AdminApp | null;
  categories: string[];
  busy: boolean;
  onClose: () => void;
  onSave: (app: AdminApp, changes: AppChanges) => Promise<boolean>;
  onEnable: (app: AdminApp) => Promise<boolean>;
  onDisable: (app: AdminApp) => Promise<boolean>;
} & IconActions) {
  const desktop = useMediaQuery("(min-width: 640px)");
  return (
    <Sheet open={app !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <SheetContent
        side={desktop ? "right" : "bottom"}
        className={
          desktop
            ? "w-full gap-0 overflow-y-auto sm:max-w-md"
            : "max-h-[90dvh] gap-0 overflow-y-auto rounded-t-[28px] border-0"
        }
      >
        {app && (
          <ApplicationPanel
            key={app.id}
            app={app}
            categories={categories}
            busy={busy}
            onSave={onSave}
            onEnable={onEnable}
            onDisable={onDisable}
            onIconUpload={onIconUpload}
            onIconRemove={onIconRemove}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{children}</dd>
    </div>
  );
}

function ApplicationPanel({
  app,
  categories,
  busy,
  onSave,
  onEnable,
  onDisable,
  onIconUpload,
  onIconRemove,
}: {
  app: AdminApp;
  categories: string[];
  busy: boolean;
  onSave: (app: AdminApp, changes: AppChanges) => Promise<boolean>;
  onEnable: (app: AdminApp) => Promise<boolean>;
  onDisable: (app: AdminApp) => Promise<boolean>;
} & IconActions) {
  const reduced = useReducedMotion();
  const [view, setView] = useState<View>("detail");
  const [direction, setDirection] = useState(1);
  const go = (next: View) => {
    setDirection(depth[next] >= depth[view] ? 1 : -1);
    setView(next);
  };

  // Edit form state, starting from the saved values.
  const [name, setName] = useState(app.name);
  const [description, setDescription] = useState(app.description);
  const [category, setCategory] = useState(app.category);
  const [url, setUrl] = useState(app.url);
  const [roles, setRoles] = useState(app.roles.filter(isAssignedRole));
  const hasOtherRoles = app.roles.some((role) => !isAssignedRole(role));
  const [directoryRoles, setDirectoryRoles] = useState(app.directoryRoles.filter(isAssignedRole));
  const hasOtherDirectoryRoles = app.directoryRoles.some((role) => !isAssignedRole(role));
  const [listed, setListed] = useState(app.listed);
  const [sortOrder, setSortOrder] = useState(String(app.sortOrder));
  const [maintenanceEnabled, setMaintenanceEnabled] = useState(app.maintenance !== null);
  const [maintenanceReason, setMaintenanceReason] = useState(app.maintenance?.reason ?? "");
  const [alternativeUrl, setAlternativeUrl] = useState(app.maintenance?.alternativeUrl ?? "");
  const maintenance = maintenanceEnabled
    ? {
        reason: maintenanceReason.trim(),
        alternativeUrl: alternativeUrl.trim() || null,
      }
    : null;

  const changes: AppChanges = {
    ...(name.trim() !== app.name ? { name: name.trim() } : {}),
    ...(description.trim() !== app.description ? { description: description.trim() } : {}),
    ...(category.trim() !== app.category ? { category: category.trim() } : {}),
    ...(url.trim() !== app.url ? { url: url.trim() } : {}),
    ...(app.type !== "BOOKMARK" &&
    !hasOtherRoles &&
    (roles.length !== app.roles.length || roles.some((role) => !app.roles.includes(role)))
      ? { roles }
      : {}),
    ...(!hasOtherDirectoryRoles &&
    (directoryRoles.length !== app.directoryRoles.length ||
      directoryRoles.some((role) => !app.directoryRoles.includes(role)))
      ? { directoryRoles }
      : {}),
    ...(listed !== app.listed ? { listed } : {}),
    ...(Number(sortOrder) !== app.sortOrder && sortOrder !== ""
      ? { sortOrder: Number(sortOrder) }
      : {}),
    ...((maintenance?.reason ?? null) !== (app.maintenance?.reason ?? null) ||
    (maintenance?.alternativeUrl ?? null) !== (app.maintenance?.alternativeUrl ?? null)
      ? { maintenance }
      : {}),
  };
  const invalid =
    !name.trim() ||
    !category.trim() ||
    !url.trim() ||
    (!hasOtherDirectoryRoles && directoryRoles.length === 0) ||
    (app.type !== "BOOKMARK" && !hasOtherRoles && roles.length === 0) ||
    (maintenanceEnabled && !maintenanceReason.trim());
  const changed = Object.keys(changes).length > 0;

  const back = (
    <button
      type="button"
      disabled={busy}
      onClick={() => go("detail")}
      className="-ml-2 inline-flex h-9 w-fit items-center gap-1.5 rounded-full px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden />
      返回
    </button>
  );

  let body: ReactNode;
  if (view === "detail")
    body = (
      <div className="grid gap-5">
        <dl className="divide-y divide-border rounded-2xl border border-border bg-card px-4 text-sm">
          <Row label="網址">
            <a
              href={app.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 hover:underline"
            >
              <span className="break-all">{app.url}</span>
              <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
            </a>
          </Row>
          <Row label="類別">{app.category}</Row>
          <Row label="接入方式">{typeLabel[app.type]}</Row>
          {app.oidcClientId && <Row label="OIDC client">{app.oidcClientId}</Row>}
          <Row label="目錄可見角色">
            <span className="font-mono text-[13px]">{app.directoryRoles.join(", ") || "無"}</span>
          </Row>
          {app.type !== "BOOKMARK" && (
            <Row label="允許登入角色">
              <span className="font-mono text-[13px]">{app.roles.join(", ") || "無"}</span>
            </Row>
          )}
          <Row label="顯示於應用列表">{app.listed ? "是" : "否"}</Row>
          <Row label="維護資訊">{app.maintenance ? "維護中" : "無"}</Row>
          <Row label="識別碼">
            <span className="font-mono text-[13px]">{app.slug}</span>
          </Row>
        </dl>
        <ApplicationIconEditor
          app={app}
          busy={busy}
          onIconUpload={onIconUpload}
          onIconRemove={onIconRemove}
        />
        {app.description && (
          <p className="px-1 text-sm leading-6 text-muted-foreground">{app.description}</p>
        )}
        {app.maintenance && (
          <div className="grid gap-2 rounded-xl bg-warning-soft/50 p-4 text-sm">
            <StatusBadge label="維護中" tone="warn" />
            <p className="whitespace-pre-wrap break-words leading-6">{app.maintenance.reason}</p>
            {app.maintenance.alternativeUrl && (
              <a
                href={app.maintenance.alternativeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-fit font-medium underline underline-offset-4"
              >
                替代入口（新分頁）
              </a>
            )}
          </div>
        )}
        <p className="rounded-xl bg-muted px-4 py-3 text-[13px] leading-6 text-muted-foreground">
          {typeNote(app)}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="rounded-full" onClick={() => go("edit")}>
            <Pencil />
            編輯
          </Button>
          {app.enabled ? (
            <Button
              variant="outline"
              className="rounded-full text-destructive hover:text-destructive"
              onClick={() => go("disable")}
            >
              <PowerOff />
              停用
            </Button>
          ) : (
            <Button className="rounded-full" onClick={() => go("enable")}>
              <Power />
              檢查並啟用
            </Button>
          )}
        </div>
      </div>
    );
  else if (view === "edit")
    body = (
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await onSave(app, changes)) go("detail");
        }}
      >
        {back}
        <div className="grid gap-1.5">
          <Label htmlFor="app-name">名稱</Label>
          <Input
            id="app-name"
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="app-description">說明</Label>
          <Textarea
            id="app-description"
            value={description}
            maxLength={500}
            onChange={(event) => setDescription(event.target.value)}
            className="min-h-20"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="app-category">類別</Label>
          <Input
            id="app-category"
            value={category}
            maxLength={80}
            list="app-categories"
            onChange={(event) => setCategory(event.target.value)}
          />
          <datalist id="app-categories">
            {categories.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </datalist>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="app-url">網址</Label>
          <Input
            id="app-url"
            type="url"
            inputMode="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            HTTPS；本機可用 HTTP。不可含帳密、查詢參數或片段。
          </p>
        </div>
        <ApplicationRolePicker
          id="edit-directory-role"
          label="目錄可見角色"
          hint="只決定入口顯示，不授予登入或應用內權限。"
          value={directoryRoles}
          onChange={setDirectoryRoles}
          disabled={hasOtherDirectoryRoles}
        />
        {app.type !== "BOOKMARK" && (
          <ApplicationRolePicker
            id="edit-access-role"
            label="允許登入角色"
            hint="身份服務／gateway 獨立檢查；隱藏入口不會取消已授予的登入資格。"
            value={roles}
            onChange={setRoles}
            disabled={hasOtherRoles}
          />
        )}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-3.5 py-3">
          <Label htmlFor="app-listed" className="font-normal">
            顯示於應用列表
          </Label>
          <Switch id="app-listed" checked={listed} onCheckedChange={setListed} />
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          關閉列表顯示不會撤銷登入權限；目的應用仍管理自己的資料與功能權限。
        </p>
        <div className="grid gap-1.5">
          <Label htmlFor="app-order">排序（數字小的在前）</Label>
          <Input
            id="app-order"
            type="number"
            inputMode="numeric"
            min={0}
            max={9999}
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value)}
            className="w-32"
          />
        </div>
        <div className="grid gap-3">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-3.5 py-3">
            <Label htmlFor="app-maintenance" className="font-normal">
              顯示維護資訊
            </Label>
            <Switch
              id="app-maintenance"
              checked={maintenanceEnabled}
              onCheckedChange={setMaintenanceEnabled}
            />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {app.type === "BOOKMARK"
              ? "成員可看見原因與替代入口；外部網站仍管理自己的存取權。"
              : "成員可看見原因與替代入口；要停止新的登入請使用「停用」。"}
          </p>
          {maintenanceEnabled && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="app-maintenance-reason">維護原因</Label>
                <Textarea
                  id="app-maintenance-reason"
                  required
                  maxLength={500}
                  rows={3}
                  value={maintenanceReason}
                  onChange={(event) => setMaintenanceReason(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="app-alternative-url">替代入口（選填）</Label>
                <Input
                  id="app-alternative-url"
                  type="url"
                  maxLength={2048}
                  value={alternativeUrl}
                  onChange={(event) => setAlternativeUrl(event.target.value)}
                />
                <p className="text-xs leading-5 text-muted-foreground">
                  HTTPS；本機可用 HTTP。不可含帳密、查詢參數或片段。
                </p>
              </div>
            </>
          )}
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          識別碼、接入方式與 OIDC client 建立後不能更改；需要時請建立新的應用。
        </p>
        <Button type="submit" className="rounded-full" disabled={busy || invalid || !changed}>
          {busy && <Loader2 className="animate-spin" />}
          儲存變更
        </Button>
      </form>
    );
  else
    body = (
      <div className="grid gap-5">
        {back}
        <div
          className={
            view === "disable"
              ? "rounded-2xl border border-destructive/25 bg-destructive/5 p-4 text-sm leading-6"
              : "rounded-2xl border border-warning/30 bg-warning-soft/60 p-4 text-sm leading-6"
          }
        >
          <h3 className="font-semibold">
            {view === "enable" ? `啟用「${app.name}」` : `停用「${app.name}」`}
          </h3>
          <p className="mt-1.5">
            {view === "enable"
              ? typeNote(app)
              : "停用後它不會出現在應用列表，也不能再透過入口登入；已發出的登入不會立即失效。"}
          </p>
          {view === "enable" && (
            <p className="mt-2 text-xs text-muted-foreground">伺服器會再次檢查權限與設定。</p>
          )}
        </div>
        <Button
          variant={view === "disable" ? "destructive" : "default"}
          className="rounded-full"
          disabled={busy}
          onClick={async () => {
            if (await (view === "enable" ? onEnable(app) : onDisable(app))) go("detail");
          }}
        >
          {busy && <Loader2 className="animate-spin" />}
          {view === "enable" ? "確認啟用" : "確認停用"}
        </Button>
      </div>
    );

  return (
    <>
      <SheetHeader className="border-b border-border pb-4">
        {/* Room on the right for the sheet's close button. */}
        <div className="flex items-center gap-3 pr-8">
          <ApplicationIcon app={app} />
          <div className="min-w-0 flex-1">
            <SheetTitle className="truncate">{app.name}</SheetTitle>
            <SheetDescription className="truncate">{app.category}</SheetDescription>
          </div>
          <StatusBadge
            label={app.enabled ? "已啟用" : "未啟用"}
            tone={app.enabled ? "good" : "neutral"}
          />
        </div>
      </SheetHeader>
      <div className="relative overflow-hidden p-4">
        <AnimatePresence mode="popLayout" initial={false} custom={direction}>
          <motion.div
            key={view}
            initial={reduced ? false : { opacity: 0, x: 28 * direction }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduced ? undefined : { opacity: 0, x: -28 * direction }}
            transition={{ type: "spring", stiffness: 420, damping: 40 }}
          >
            {body}
          </motion.div>
        </AnimatePresence>
      </div>
    </>
  );
}
