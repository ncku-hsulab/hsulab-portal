import { AppLaunchRow } from "@/components/app-launch-link";
import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import {
  CalendarClock,
  Globe,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  ListOrdered,
  Plus,
  Power,
  Route as RouteIcon,
  Tag,
  UserRound,
  UsersRound,
  Wrench,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AdminApp } from "@/api/contract";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { CopyRow, NavigationRow, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { Button } from "@ncku-hsulab/ui/button";
import { DocLink } from "@/features/docs/doc-link";
import { AppLinks } from "@/features/applications/components/app-links";
import { roleText, typeNote } from "@/features/applications/components/app-shared";
import { formatDate } from "@ncku-hsulab/ui/lib/format";
import { AppLink } from "@ncku-hsulab/ui/navigation/link";
import { hostOf, kindLabel, kindMeta, kindOf } from "./model";
import { entryView, type CatalogView, type SettingPage } from "./views";

type Run = (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;

/** Kinds whose own switch turns them on and off (a route's is on the route, NAS's in NAS). */
export const hasOwnSwitch = (app: AdminApp) => {
  const kind = kindOf(app);
  return kind === "bookmark" || kind === "sso" || kind === "gateway";
};

/**
 * 概覽 of an app: whether it is on, then what it is at a glance. Every fact that can change
 * opens the page where it changes.
 */
export function AppOverview({
  app,
  console,
  busy,
  hrefOf,
  go,
  onEnable,
  onDisable,
}: {
  app: AdminApp;
  /** 管理主控台: owners and the NAS settings are shown. */
  console: boolean;
  busy: boolean;
  hrefOf: (view: CatalogView) => string;
  go: (view: CatalogView) => void;
  onEnable: () => Promise<boolean>;
  onDisable: () => Promise<boolean>;
}) {
  const [confirm, setConfirm] = useState<"enable" | "disable" | null>(null);
  const slow = useDelayedPending(busy);
  const kind = kindOf(app);
  const link = (view: CatalogView) => ({ href: hrefOf(view), onNavigate: () => go(view) });
  const section = (name: SettingPage): CatalogView => ({
    name: "section",
    id: app.id,
    section: name,
  });
  return (
    <>
      {kind === "nas" && <NasNotice console={console} />}

      {hasOwnSwitch(app) && (
        <Section
          caption="狀態"
          info={
            kind === "bookmark"
              ? "停用後，「應用」頁不再列出它。"
              : "停用後，「應用」頁不再列出它，也不能用 HsuLab 登入。"
          }
          footer={
            kind === "sso" && !app.enabled ? (
              <>
                先完成
                <AppLink
                  {...link(entryView(app.id, "sso"))}
                  className="text-link underline-offset-4 hover:underline"
                >
                  登入設定
                </AppLink>
                再啟用。
              </>
            ) : undefined
          }
        >
          <ToggleRow
            icon={Power}
            label="啟用"
            checked={app.enabled}
            busy={busy && confirm === null}
            disabled={slow}
            onChange={(next) => !busy && setConfirm(next ? "enable" : "disable")}
          />
        </Section>
      )}

      <Section caption="資訊">
        <ValueRow icon={kindMeta[kind].icon} label="類型" value={kindLabel(app)} />
        <AppLaunchRow icon={Globe} title="網址" value={hostOf(app.url)} href={app.url} />
        <NavigationRow icon={Tag} title="類別" value={app.category} {...link(section("basics"))} />
        {console && (
          <ValueRow
            icon={app.owner.kind === "role" ? UsersRound : UserRound}
            label="負責人"
            value={app.owner.name}
          />
        )}
        <ValueRow icon={CalendarClock} label="更新" value={formatDate(app.updatedAt)} />
      </Section>

      <Section caption="存取">
        <NavigationRow
          icon={UsersRound}
          title="誰看得到"
          value={roleText(app.directoryRoles)}
          {...link(entryView(app.id, "access"))}
        />
        {kind !== "bookmark" && (
          <NavigationRow
            icon={KeyRound}
            title="誰能登入"
            value={roleText(app.roles)}
            {...link(entryView(app.id, "access"))}
          />
        )}
        <NavigationRow
          icon={ListOrdered}
          title="列表顯示"
          value={app.listed ? "顯示" : "不顯示"}
          {...link(section("listing"))}
        />
        {app.maintenance && (
          <NavigationRow
            icon={Wrench}
            title="維護中"
            value={app.maintenance.reason}
            tone="warn"
            {...link(section("maintenance"))}
          />
        )}
      </Section>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        destructive={confirm === "disable"}
        busy={busy}
        title={confirm === "enable" ? `啟用「${app.name}」？` : `停用「${app.name}」？`}
        description={
          confirm === "enable"
            ? typeNote(app)
            : kind === "bookmark"
              ? "「應用」頁不再列出它。"
              : "「應用」頁不再列出它，也不能用 HsuLab 登入。"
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

/** The NAS app's sign-in, switch and accounts live in NAS 帳號 (管理主控台). */
export function NasNotice({ console }: { console: boolean }) {
  return (
    <Section
      label="NAS"
      footer={console ? "單一登入、啟用與帳號都在「NAS 帳號」設定。" : undefined}
    >
      {console ? (
        <NavigationRow icon={HardDrive} title="NAS 帳號" href="/admin/nas" />
      ) : (
        <ValueRow icon={HardDrive} label="NAS 帳號" value="由管理員設定" />
      )}
    </Section>
  );
}

/**
 * 路由 of an app that is not a route itself: whether a route signs in with it, and a way to give
 * the service an address of its own.
 */
export function AppRoutesTab({ app, newRouteHref }: { app: AdminApp; newRouteHref: string }) {
  const kind = kindOf(app);
  if (app.routeApplicationId)
    return (
      <EmptyState
        icon={<RouteIcon />}
        title="已附加在自架服務"
        info="要解除連結，到那個自架服務的「存取」。"
      />
    );
  return (
    <EmptyState
      icon={<RouteIcon />}
      title="還沒有自架服務"
      info={
        kind === "sso"
          ? "建立自架服務後，在它的「存取」附加這個應用。"
          : "自架服務有實驗室網址，也可以要求登入。"
      }
      action={
        <Button asChild className="rounded-full">
          <AppLink href={newRouteHref}>
            <Plus aria-hidden />
            新增自架服務
          </AppLink>
        </Button>
      }
    />
  );
}

/**
 * 設定 of any entry: its name, listing, icon and maintenance (each its own page), the extra
 * links, what identifies it, and deletion (the existing review), last.
 */
export function EntrySettings({
  app,
  busy,
  hrefOf,
  go,
  run,
  owner,
  deletion,
}: {
  app: AdminApp;
  busy: boolean;
  hrefOf: (view: CatalogView) => string;
  go: (view: CatalogView) => void;
  run: Run;
  /** 負責人, handed off from here (AppOwner). */
  owner?: ReactNode;
  /** DeleteApp or DeleteRoute. */
  deletion: ReactNode;
}) {
  const kind = kindOf(app);
  const page = (section: SettingPage) => {
    const view: CatalogView = { name: "section", id: app.id, section };
    return { href: hrefOf(view), onNavigate: () => go(view) };
  };
  return (
    <>
      <Section caption="基本資料">
        <NavigationRow
          icon={Tag}
          title={kind === "route" ? "名稱與類別" : "名稱與網址"}
          value={app.name}
          {...page("basics")}
        />
        <NavigationRow
          icon={ListOrdered}
          title="列表顯示"
          value={app.listed ? "顯示" : "不顯示"}
          {...page("listing")}
        />
        <NavigationRow
          icon={ImageIcon}
          title="圖示"
          value={app.iconId ? "已上傳" : "名稱首字"}
          {...page("icon")}
        />
        <NavigationRow
          icon={Wrench}
          title="維護資訊"
          value={app.maintenance ? "維護中" : "關閉"}
          tone={app.maintenance ? "warn" : "default"}
          {...page("maintenance")}
        />
      </Section>

      <AppLinks app={app} busy={busy} run={run} />

      <Section caption="識別資訊" info="建立後不能更改。">
        <CopyRow label="識別碼" value={app.slug} />
        {app.oidcClientId && <CopyRow label="OIDC client ID" value={app.oidcClientId} />}
      </Section>

      {kind === "route" && (
        <Section caption="說明">
          <DocLink topic="gateway-identity" variant="row">
            在服務中取得登入身分
          </DocLink>
          <DocLink topic="access-protection" variant="row">
            存取保護與外部人員
          </DocLink>
        </Section>
      )}
      {kind === "sso" && (
        <Section caption="說明">
          <DocLink topic="sso-apps" section="settings" variant="row">
            把設定填進服務
          </DocLink>
        </Section>
      )}

      {owner}

      {deletion}
    </>
  );
}
