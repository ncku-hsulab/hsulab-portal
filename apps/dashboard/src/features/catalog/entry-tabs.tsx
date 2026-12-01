import {
  ArrowRight,
  BookOpen,
  Image as ImageIcon,
  ListOrdered,
  Plus,
  Route as RouteIcon,
  Tag,
  Wrench,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AdminApp } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DrillList } from "@/components/drill-list";
import { EmptyState, Notice } from "@/components/page-layout";
import { Rows, rowsClass } from "@/components/rows";
import { Group, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { GATEWAY_DOCS_PATH } from "@/features/integration-docs/link";
import { AppLinks } from "@/features/applications/components/app-links";
import {
  CopyRow,
  listClass,
  roleText,
  typeNote,
} from "@/features/applications/components/app-shared";
import { formatDate } from "@/lib/format-date";
import { AppLink } from "@/lib/navigate";
import { hostOf, kindLabel, kindOf } from "./model";
import { entryView, type CatalogView, type SettingPage } from "./views";

type Run = (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;

/** A fact about the entry: its name on the left, the value on the right (stacked on phones). */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 px-4 py-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** Kinds whose own switch turns them on and off (a route's is on the route, NAS's in NAS). */
export const hasOwnSwitch = (app: AdminApp) => {
  const kind = kindOf(app);
  return kind === "bookmark" || kind === "sso" || kind === "gateway";
};

/**
 * 概覽 of an app: whether it is on (with the next step when it is still a draft), then what it
 * is at a glance. Every fact links to the tab where it changes.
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
  const kind = kindOf(app);
  const tabLink = (tab: "sso" | "access" | "settings", label: string) => (
    <AppLink
      href={hrefOf(entryView(app.id, tab))}
      onNavigate={() => go(entryView(app.id, tab))}
      className="text-link underline-offset-4 hover:underline"
    >
      {label}
    </AppLink>
  );
  return (
    <>
      {kind === "nas" && <NasNotice console={console} />}
      {kind === "sso" && !app.enabled && (
        <Notice className="mb-6">
          這是未啟用的草稿。先在{tabLink("sso", "登入設定")}確認接入方式並填入目的應用，再回來啟用。
        </Notice>
      )}

      {hasOwnSwitch(app) && (
        <Group
          title="狀態"
          info="停用後不出現在應用列表，也不能再經入口登入；已發出的登入由目的應用自行管理。"
        >
          <div className={rowsClass}>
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
      )}

      <Group title="摘要">
        <dl className={listClass}>
          <Fact label="類型">{kindLabel(app)}</Fact>
          <Fact label="網址">
            <a
              href={app.url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-[13px] underline-offset-4 hover:underline"
            >
              {hostOf(app.url)}
            </a>
          </Fact>
          <Fact label="類別">{app.category}</Fact>
          <Fact label="誰看得到">{roleText(app.directoryRoles)}</Fact>
          {kind !== "bookmark" && <Fact label="誰能登入">{roleText(app.roles)}</Fact>}
          <Fact label="列表顯示">
            {app.listed ? "顯示" : "不顯示"} · 排序 {app.sortOrder}
          </Fact>
          {app.maintenance && <Fact label="維護中">{app.maintenance.reason}</Fact>}
          {console && <Fact label="負責人">{app.owner?.name ?? "管理員管理"}</Fact>}
          <Fact label="最後更新">{formatDate(app.updatedAt)}</Fact>
        </dl>
        <p className="mt-2 px-1 text-[13px] text-muted-foreground">
          {tabLink("access", "存取")}決定誰看得到與誰能登入；名稱、圖示與列表在
          {tabLink("settings", "設定")}。
        </p>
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

/** The NAS app's sign-in, switch and accounts live in NAS 帳號管理 (管理主控台). */
export function NasNotice({ console }: { console: boolean }) {
  return (
    <Notice
      className="mb-6"
      action={
        console && (
          <Button asChild variant="secondary" className="rounded-full">
            <AppLink href="/admin/nas">
              前往 NAS 帳號管理
              <ArrowRight aria-hidden />
            </AppLink>
          </Button>
        )
      }
    >
      NAS 的單一登入、啟用和帳號都在 NAS 帳號管理設定。
    </Notice>
  );
}

/**
 * 路由 of an app that is not a route itself: whether a route signs in with it, and how to give
 * the service an address of its own when it has none.
 */
export function AppRoutesTab({ app, newRouteHref }: { app: AdminApp; newRouteHref: string }) {
  const kind = kindOf(app);
  if (app.routeApplicationId)
    return (
      <Notice>
        這個應用是一條路由的單一登入；那條路由由其他人管理，在它的「存取」可以解除連結。
      </Notice>
    );
  return (
    <EmptyState
      icon={<RouteIcon />}
      title="沒有路由使用這個應用"
      description={
        kind === "sso"
          ? "服務需要實驗室網址時，先建立一條路由，再在路由的「存取」把這個應用附加為它的單一登入，入口只會顯示一項。"
          : "書籤只是入口上的連結。要讓實驗室的服務有自己的網址並要求先登入，建立一條路由。"
      }
      action={
        <Button asChild className="rounded-full">
          <AppLink href={newRouteHref}>
            <Plus aria-hidden />
            新增路由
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
  deletion,
}: {
  app: AdminApp;
  busy: boolean;
  hrefOf: (view: CatalogView) => string;
  go: (view: CatalogView) => void;
  run: Run;
  /** DeleteApp or DeleteRoute. */
  deletion: ReactNode;
}) {
  const kind = kindOf(app);
  const page = (section: SettingPage) => hrefOf({ name: "section", id: app.id, section });
  return (
    <>
      <Group title="入口顯示">
        <DrillList
          label="入口顯示"
          onOpen={(href) =>
            go({
              name: "section",
              id: app.id,
              section: href.split("/").at(-1) as SettingPage,
            })
          }
          items={[
            {
              href: page("basics"),
              icon: Tag,
              title: kind === "route" ? "名稱與類別" : "名稱與網址",
              summary: kind === "route" ? app.category : `${app.category} · ${hostOf(app.url)}`,
            },
            {
              href: page("listing"),
              icon: ListOrdered,
              title: "列表顯示",
              summary: `${app.listed ? "顯示" : "不顯示"} · 排序 ${app.sortOrder}`,
            },
            {
              href: page("icon"),
              icon: ImageIcon,
              title: "圖示",
              summary: app.iconId ? "已上傳" : "使用名稱首字",
            },
            {
              href: page("maintenance"),
              icon: Wrench,
              title: "維護資訊",
              summary: app.maintenance ? "維護中" : "無",
              tone: app.maintenance ? "default" : "muted",
            },
          ]}
        />
      </Group>

      <AppLinks app={app} busy={busy} run={run} />

      <Group title="識別資訊" info="建立後不能更改；需要時請建立新的項目。">
        <ul className={listClass}>
          <CopyRow label="識別碼（slug）" value={app.slug} />
          {app.oidcClientId && <CopyRow label="OIDC client ID" value={app.oidcClientId} />}
        </ul>
      </Group>

      {kind === "route" && (
        <Group title="整合">
          <Rows label="整合">
            <li>
              <AppLink
                href={GATEWAY_DOCS_PATH}
                className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-muted/60"
              >
                <BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium">應用整合</span>
                  <span className="block text-[13px] text-muted-foreground">
                    在服務中取得並驗證登入身分
                  </span>
                </span>
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
              </AppLink>
            </li>
          </Rows>
        </Group>
      )}

      {deletion}
    </>
  );
}
