import {
  AppWindow,
  ArrowUpRight,
  Image as ImageIcon,
  KeyRound,
  ListOrdered,
  Plus,
  Tag,
  UsersRound,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import type { AdminApp } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { RoutePath } from "@/app/routes";
import { DrillList } from "@/components/drill-list";
import { ResourceList } from "@/components/resource-list";
import { FilterTabs } from "@/components/filter-tabs";
import { InfoTip } from "@/components/info-tip";
import { EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { Group, SubHeader, SwitchRow } from "@/components/settings-page";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { viewPath, type AppSection, type View } from "../lib/views";
import { AppLinks } from "./app-links";
import { CopyRow, isSso, listClass, roleText, typeMeta, typeNote } from "./app-shared";

type Filter = "all" | "enabled" | "disabled" | "mine";
const filters = [
  { value: "all", label: "全部" },
  { value: "enabled", label: "已啟用" },
  { value: "disabled", label: "未啟用" },
] as const satisfies readonly { value: Filter; label: string }[];
/** Admins also see everyone else's apps, so they can narrow to their own. */
const adminFilters = [
  ...filters,
  { value: "mine", label: "只看我的" },
] as const satisfies readonly { value: Filter; label: string }[];
const emptyText: Record<Filter, string> = {
  all: "沒有應用",
  enabled: "沒有已啟用的應用",
  disabled: "沒有未啟用的應用",
  mine: "你還沒有建立應用",
};

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** The directory: one line per app, state first so phones keep it when the line is cut. */
export function OverviewView({
  apps,
  viewer,
  go,
  goTo,
  reload,
}: {
  apps: AdminApp[];
  viewer: { id: string; isAdmin: boolean };
  go: (view: View) => void;
  goTo: (path: RoutePath) => void;
  reload: () => void;
}) {
  // Apps owned elsewhere open where they are managed.
  const open = (href: string) => {
    const app = apps.find((item) => item.id === href.split("/").at(-1));
    if (app?.managedBy === "nas") goTo("/admin/nas");
    else if (app?.managedBy === "app-route") goTo("/admin/routes");
    else if (app) go({ name: "app", id: app.id });
  };
  const [filter, setFilter] = useState<Filter>("all");
  const shown = apps.filter((app) =>
    filter === "all"
      ? true
      : filter === "mine"
        ? app.owner?.id === viewer.id
        : filter === "enabled"
          ? app.enabled
          : !app.enabled,
  );
  const categories = [...new Set(shown.map((app) => app.category))];
  return (
    <>
      <PageHeader
        title={
          <>
            應用目錄
            <InfoTip label="應用目錄" className="ml-1.5 -translate-y-0.5">
              入口列出的應用與它們的登入方式。新應用先是未啟用的草稿，確認設定後再啟用。
              {viewer.isAdmin ? "" : "這裡只列出你建立的應用。"}
            </InfoTip>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button
              className="rounded-full"
              data-tour="apps-new"
              onClick={() => go({ name: "new" })}
            >
              <Plus />
              新增應用
            </Button>
          </>
        }
      />
      <div data-tour="apps-directory">
        {apps.length === 0 ? (
          <EmptyState
            icon={<AppWindow />}
            title={viewer.isAdmin ? "尚無應用" : "你還沒有建立應用"}
            description="新增的應用會先成為未啟用的草稿。"
          />
        ) : (
          <>
            <FilterTabs
              label="依狀態篩選"
              className="mb-5"
              value={filter}
              options={viewer.isAdmin ? adminFilters : filters}
              onChange={setFilter}
            />
            {shown.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                {emptyText[filter]}
              </p>
            ) : (
              categories.map((category, index) => {
                const items = shown.filter((app) => app.category === category);
                return (
                  <Group key={category} title={`${category} · ${items.length}`}>
                    {/* The tour points at one group, not the whole (tall) directory. */}
                    <div data-tour={index === 0 ? "apps-first" : undefined}>
                      <ResourceList
                        label={category}
                        onOpen={open}
                        items={items.map((app) => ({
                          href: viewPath({ name: "app", id: app.id }),
                          icon: typeMeta[app.type].icon,
                          title: app.name,
                          address: hostOf(app.url),
                          chips: [
                            ...(app.managedBy === "nas"
                              ? [{ label: "由 NAS 設定管理", tone: "info" as const }]
                              : app.managedBy === "app-route"
                                ? [{ label: "由應用路由管理", tone: "info" as const }]
                                : []),
                            ...(app.enabled ? [] : [{ label: "未啟用" }]),
                            ...(app.maintenance
                              ? [{ label: "維護中", tone: "warn" as const }]
                              : []),
                            { label: typeMeta[app.type].short },
                            ...(app.listed ? [] : [{ label: "不顯示於列表" }]),
                            ...(viewer.isAdmin && app.owner && app.owner.id !== viewer.id
                              ? [{ label: app.owner.name }]
                              : []),
                          ],
                          muted: !app.enabled,
                        }))}
                      />
                    </div>
                  </Group>
                );
              })
            )}
          </>
        )}
      </div>
    </>
  );
}

/** One app: state at hand, every setting one tap away on its own page. */
export function AppView({
  app,
  showOwner,
  busy,
  go,
  onEnable,
  onDisable,
  run,
}: {
  app: AdminApp;
  /** Admins see who besides them manages the app. */
  showOwner: boolean;
  busy: boolean;
  go: (view: View) => void;
  onEnable: () => Promise<boolean>;
  onDisable: () => Promise<boolean>;
  run: (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;
}) {
  const [confirm, setConfirm] = useState<"enable" | "disable" | null>(null);
  const section = (name: AppSection) => viewPath({ name: "section", id: app.id, section: name });
  const openSection = (href: string) => {
    const last = href.split("/").at(-1)!;
    go(
      last === "sso"
        ? { name: "sso", id: app.id }
        : { name: "section", id: app.id, section: last as AppSection },
    );
  };
  return (
    <>
      <SubHeader
        back="應用目錄"
        onBack={() => go({ name: "overview" })}
        title={app.name}
        description={
          <a
            href={app.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono break-all text-foreground underline-offset-4 hover:underline"
          >
            {hostOf(app.url)}
            <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
          </a>
        }
      />
      <div className="-mt-2 mb-5 flex flex-wrap gap-1.5">
        <StatusBadge
          label={app.enabled ? "已啟用" : "未啟用"}
          tone={app.enabled ? "good" : "neutral"}
        />
        <StatusBadge label={typeMeta[app.type].label} />
        {app.maintenance && <StatusBadge label="維護中" tone="warn" />}
        {!app.listed && <StatusBadge label="不顯示於列表" />}
        {showOwner && (
          <StatusBadge label={app.owner ? `負責人：${app.owner.name}` : "管理員管理"} />
        )}
      </div>

      <Group
        title="狀態"
        info="停用後不出現在應用列表，也不能再經入口登入；已發出的登入由目的應用自行管理。"
      >
        <div className={listClass}>
          <SwitchRow
            id="app-enabled"
            title="啟用"
            hint={app.enabled ? undefined : "目前是草稿"}
            checked={app.enabled}
            disabled={busy}
            onChange={(next) => setConfirm(next ? "enable" : "disable")}
          />
        </div>
      </Group>

      {isSso(app) && (
        <Group title="單一登入">
          <DrillList
            label="單一登入"
            onOpen={openSection}
            items={[
              {
                href: viewPath({ name: "sso", id: app.id }),
                icon: KeyRound,
                title: "SSO 設定與憑證",
                summary: app.type === "OIDC" ? (app.oidcClientId ?? "Client ID") : "SAML metadata",
              },
            ]}
          />
        </Group>
      )}

      <Group title="設定">
        <DrillList
          label="應用設定"
          onOpen={openSection}
          items={[
            {
              href: section("basics"),
              icon: Tag,
              title: "名稱與網址",
              summary: `${app.category} · ${hostOf(app.url)}`,
            },
            {
              href: section("access"),
              icon: UsersRound,
              title: app.type === "BOOKMARK" ? "誰看得到" : "誰看得到、誰能登入",
              summary:
                app.type === "BOOKMARK"
                  ? roleText(app.directoryRoles)
                  : `看得到：${roleText(app.directoryRoles)} · 登入：${roleText(app.roles)}`,
            },
            {
              href: section("listing"),
              icon: ListOrdered,
              title: "列表顯示",
              summary: `${app.listed ? "顯示" : "不顯示"} · 排序 ${app.sortOrder}`,
            },
            {
              href: section("icon"),
              icon: ImageIcon,
              title: "圖示",
              summary: app.iconId ? "已上傳" : "使用名稱首字",
            },
            {
              href: section("maintenance"),
              icon: Wrench,
              title: "維護資訊",
              summary: app.maintenance ? "維護中" : "無",
              tone: app.maintenance ? "default" : "muted",
            },
          ]}
        />
      </Group>

      <AppLinks app={app} busy={busy} run={run} />

      <Group title="識別資訊" info="建立後不能更改；需要時請建立新的應用。">
        <ul className={listClass}>
          <CopyRow label="識別碼（slug）" value={app.slug} />
          {app.oidcClientId && <CopyRow label="OIDC client ID" value={app.oidcClientId} />}
        </ul>
      </Group>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        destructive={confirm === "disable"}
        busy={busy}
        title={confirm === "enable" ? `啟用「${app.name}」？` : `停用「${app.name}」？`}
        description={
          confirm === "enable"
            ? `${typeNote(app)} 伺服器會再次檢查設定。`
            : "停用後它不會出現在應用列表，也不能再經入口登入。"
        }
        confirmLabel={confirm === "enable" ? "啟用" : "停用"}
        onConfirm={async () => {
          const done = await (confirm === "enable" ? onEnable() : onDisable());
          if (done) setConfirm(null);
        }}
      />
    </>
  );
}
