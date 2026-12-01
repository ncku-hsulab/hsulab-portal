import {
  ArrowRight,
  ArrowUpRight,
  Image as ImageIcon,
  KeyRound,
  ListOrdered,
  Tag,
  UsersRound,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import type { AdminApp } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataState } from "@/components/page-layout";
import { DrillList } from "@/components/drill-list";
import { Group, SubHeader, SwitchRow } from "@/components/settings-page";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import type { AppRoute, AppRoutesOverview } from "@/features/app-routes/client";
import { DeleteRoute, RouteSummary } from "@/features/app-routes/components/route-view";
import { AppLinks } from "@/features/applications/components/app-links";
import {
  CopyRow,
  listClass,
  roleText,
  typeNote,
} from "@/features/applications/components/app-shared";
import type { AppSection } from "@/features/applications/lib/views";
import { cn } from "@/lib/utils";
import { DeleteApp } from "./delete-app";
import { hostOf, kindLabel, kindMeta, kindOf } from "./model";
import { RouteSso } from "./route-sso";
import type { CatalogView } from "./views";

type Run = (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;
/** The route behind a route entry, or why it is not at hand yet. */
export type RouteState =
  | { status: "ready"; data: AppRoutesOverview; route: AppRoute }
  | { status: "loading" | "error"; message?: string; retry: () => void };

/**
 * One entry, whichever list it was opened from: the part its kind adds (單一登入, the route
 * and what waits for 套用, or where the NAS settings live), then the settings every entry
 * shares, its links and what identifies it.
 */
export function ItemDetail({
  app,
  route,
  linkedSso,
  ssoCandidates,
  backLabel,
  onBack,
  showOwner,
  busy,
  hrefOf,
  go,
  goTo,
  run,
  reload,
  onEnable,
  onDisable,
  onDeleted,
}: {
  app: AdminApp;
  /** Only for route entries. */
  route: RouteState | null;
  /** A route's linked sign-in app, when the viewer manages it. */
  linkedSso: AdminApp | undefined;
  /** OIDC/SAML apps a route without one may attach. */
  ssoCandidates: AdminApp[];
  backLabel: string;
  onBack: () => void;
  /** Admins see who besides them manages the entry. */
  showOwner: boolean;
  busy: boolean;
  hrefOf: (view: CatalogView) => string;
  go: (view: CatalogView) => void;
  goTo: (path: RoutePath) => void;
  run: Run;
  reload: () => void;
  onEnable: () => Promise<boolean>;
  onDisable: () => Promise<boolean>;
  /** The entry (or its route) was deleted. */
  onDeleted: () => void;
}) {
  const [confirm, setConfirm] = useState<"enable" | "disable" | null>(null);
  const kind = kindOf(app);
  const meta = kindMeta[kind];
  const Icon = meta.icon;
  const section = (name: AppSection) => hrefOf({ name: "section", id: app.id, section: name });
  const openSection = (href: string) => {
    const last = href.split("/").at(-1)!;
    go(
      last === "sso"
        ? { name: "sso", id: app.id }
        : { name: "section", id: app.id, section: last as AppSection },
    );
  };
  const ownSwitch = kind === "bookmark" || kind === "sso" || kind === "gateway";

  return (
    <>
      <SubHeader
        back={backLabel}
        onBack={onBack}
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
      <div className="-mt-2 mb-5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className={cn("inline-flex items-center gap-1.5 text-[13px] font-medium", meta.text)}>
          <Icon className="size-4" aria-hidden />
          {kindLabel(app)}
        </span>
        {kind !== "route" && (
          <StatusBadge
            label={app.enabled ? "已啟用" : "未啟用"}
            tone={app.enabled ? "good" : "neutral"}
          />
        )}
        {app.maintenance && <StatusBadge label="維護中" tone="warn" />}
        {!app.listed && <StatusBadge label="不顯示於列表" />}
        {showOwner && (
          <StatusBadge label={app.owner ? `負責人：${app.owner.name}` : "管理員管理"} />
        )}
      </div>

      {route?.status === "ready" && (
        <RouteSummary
          data={route.data}
          route={route.route}
          settingsHref={hrefOf({ name: "item", id: app.id })}
          rulesHref={hrefOf({ name: "rules", id: app.id })}
          openRules={() => go({ name: "rules", id: app.id })}
          reload={reload}
          onDeleted={onDeleted}
        />
      )}
      {route?.status === "ready" && (
        <RouteSso
          entryId={app.id}
          routeId={route.route.id}
          linkedId={app.ssoApplicationId}
          linked={linkedSso}
          candidates={ssoCandidates}
          busy={busy}
          hrefOf={hrefOf}
          go={go}
          run={run}
          reload={reload}
        />
      )}
      {route && route.status !== "ready" && (
        <div className="mb-6">
          <DataState status={route.status} message={route.message} onRetry={route.retry} rows={2} />
        </div>
      )}

      {kind === "nas" && (
        <Group title="NAS" info="NAS 的單一登入、啟用和帳號都在 NAS 帳號管理設定。">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-card px-4 py-3">
            <p className="min-w-0 flex-1 text-[15px]">
              登入與啟用在 NAS 帳號管理
              <span className="block text-[13px] text-muted-foreground">
                {app.enabled ? "已啟用" : "未啟用"} · 能登入：{roleText(app.roles)}
              </span>
            </p>
            <Button variant="secondary" className="rounded-full" onClick={() => goTo("/admin/nas")}>
              前往 NAS 帳號管理
              <ArrowRight />
            </Button>
          </div>
        </Group>
      )}

      {ownSwitch && (
        <Group
          title="狀態"
          info="停用後不出現在應用列表，也不能再經入口登入；已發出的登入由目的應用自行管理。"
        >
          <div className="overflow-hidden rounded-2xl bg-card">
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

      {kind === "sso" && (
        <Group title="單一登入">
          <DrillList
            label="單一登入"
            onOpen={openSection}
            items={[
              {
                href: hrefOf({ name: "sso", id: app.id }),
                icon: KeyRound,
                title: "SSO 設定與憑證",
                summary: app.type === "OIDC" ? (app.oidcClientId ?? "Client ID") : "SAML metadata",
              },
            ]}
          />
        </Group>
      )}

      <Group title={kind === "route" ? "入口顯示" : "設定"}>
        <DrillList
          label="項目設定"
          onOpen={openSection}
          items={[
            {
              href: section("basics"),
              icon: Tag,
              title: kind === "route" ? "名稱與類別" : "名稱與網址",
              summary: kind === "route" ? app.category : `${app.category} · ${hostOf(app.url)}`,
            },
            {
              href: section("access"),
              icon: UsersRound,
              title:
                kind === "bookmark" || kind === "route" || kind === "nas"
                  ? "誰看得到"
                  : "誰看得到、誰能登入",
              summary:
                kind === "bookmark" || kind === "route" || kind === "nas"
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

      <Group title="識別資訊" info="建立後不能更改；需要時請建立新的項目。">
        <ul className={listClass}>
          <CopyRow label="識別碼（slug）" value={app.slug} />
          {app.oidcClientId && <CopyRow label="OIDC client ID" value={app.oidcClientId} />}
        </ul>
      </Group>

      {kind !== "route" && <DeleteApp app={app} onDeleted={onDeleted} />}
      {route?.status === "ready" && (
        <DeleteRoute
          route={route.route}
          linkedSso={
            app.ssoApplicationId
              ? { name: linkedSso?.name ?? null, manageable: Boolean(linkedSso) }
              : null
          }
          onDeleted={onDeleted}
        />
      )}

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
