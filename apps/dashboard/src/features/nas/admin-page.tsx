import { useIsFetching } from "@tanstack/react-query";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { Notice, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Settings2, UsersRound } from "lucide-react";
import { SectionLayout } from "@ncku-hsulab/ui/section-layout";
import { StatusText } from "@ncku-hsulab/ui/status-text";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useResource } from "@/hooks/use-resource";
import { AppLink } from "@ncku-hsulab/ui/navigation/link";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { NasAccountDetail } from "./admin-account-detail";
import { NasAccountList } from "./admin-accounts";
import {
  nasDepth,
  nasNotice,
  nasParent,
  nasStatusLine,
  nasTabOf,
  nasTone,
  nasViewPath,
  parseNasView,
  type NasTab,
} from "./admin-model";
import { NasMissing, NasSettingsView, NasSso } from "./admin-settings";
import { getNasOverview, nasStatus, type NasOverview } from "./client";

const root: Crumb = { label: "管理主控台", href: "/admin" };
const tabLabel: Record<NasTab, string> = { accounts: "帳號", settings: "設定" };

/**
 * NAS 帳號: the accounts Portal manages (a list with a toolbar, each account its own page) and
 * 設定 (connection, single sign-on and group mapping), as two URL tabs under one header.
 */
export function NasAdminPage({ currentUserId = "" }: { currentUserId?: string }) {
  const [resource, reload] = useResource(getNasOverview, ["nas", "admin"], true, true);
  const { view, go, replace, back } = useNestedPages(parseNasView, nasViewPath);
  const refreshing = useIsFetching({ queryKey: ["nas", "admin"] }) > 0;
  const section: Crumb = {
    label: "NAS 帳號",
    href: "/admin/nas",
    onNavigate: () => back({ name: "list" }),
  };
  const up = () => back(nasParent(view));
  const rows = useRememberedCount(
    "nas-admin",
    resource.status === "ready" ? resource.value.items.length : undefined,
    5,
  );

  let content: React.ReactNode;
  if (resource.status !== "ready")
    content = (
      <>
        <PageHeader
          phoneTitle="bar"
          breadcrumbs={[root, { label: "NAS 帳號", href: "/admin/nas" }]}
          title="NAS 帳號"
        />
        <PageState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
          skeleton={<ListSkeleton variant="profile" rows={rows} />}
        />
      </>
    );
  else {
    const data = resource.value;
    if (view.name === "sso" || view.name === "sso-edit")
      // The app's own single sign-on pages bring their header and way back.
      content = data.app ? (
        <NasSso
          appId={data.app.id}
          editing={view.name === "sso-edit"}
          back={up}
          goEdit={() => go({ name: "sso-edit" })}
          onChange={reload}
        />
      ) : (
        <NasMissing text="尚未設定 NAS 單一登入" back={() => replace({ name: "settings" })} />
      );
    else if (view.name === "account") {
      const item = data.items.find((entry) => entry.userId === view.id);
      content = (
        <>
          <PageHeader
            phoneTitle="bar"
            breadcrumbs={[root, section, { label: item?.displayName ?? "帳號", href: "" }]}
            title={
              item ? (
                <span className="inline-flex items-center gap-3">
                  <InitialAvatar name={item.displayName} className="size-9 text-sm" />
                  {item.displayName}
                </span>
              ) : (
                "NAS 帳號"
              )
            }
            status={
              item && <StatusText label={nasStatus[item.status]} tone={nasTone[item.status]} />
            }
            navTitle={item?.displayName}
            copyId={item ? { value: item.username, label: "NAS 帳號" } : undefined}
            refreshing={refreshing}
          />
          {item ? (
            <NasAccountDetail item={item} data={data} currentUserId={currentUserId} />
          ) : (
            <NasMissing text="找不到這個 NAS 帳號" back={() => replace({ name: "list" })} />
          )}
        </>
      );
    } else
      content = (
        <>
          <SectionLayout
            label="NAS 帳號頁面"
            title="NAS 帳號"
            crumbs={[root, { label: "NAS 帳號", href: "/admin/nas" }]}
            header={<Header data={data} refreshing={refreshing} />}
            value={nasTabOf(view)}
            root="accounts"
            phoneRoot="list+content"
            onSelect={(tab) =>
              replace(tab === "accounts" ? { name: "list" } : { name: "settings" })
            }
            pages={(["accounts", "settings"] as const).map((tab) => ({
              value: tab,
              label: tabLabel[tab],
              icon: tab === "accounts" ? UsersRound : Settings2,
              href: nasViewPath(tab === "accounts" ? { name: "list" } : { name: "settings" }),
            }))}
          >
            {view.name === "settings" ? (
              <NasSettingsView data={data} goSso={() => go({ name: "sso" })} reload={reload} />
            ) : (
              <>
                <PageNotice data={data} openSettings={() => replace({ name: "settings" })} />
                <NasAccountList items={data.items} onOpen={(id) => go({ name: "account", id })} />
              </>
            )}
          </SectionLayout>
        </>
      );
  }

  // The two tabs share one key, so switching keeps the header; deeper pages slide.
  const viewKey =
    view.name === "list" || view.name === "settings" ? "/admin/nas" : nasViewPath(view);
  return (
    <ViewTransition viewKey={viewKey} depth={nasDepth(view)}>
      {content}
    </ViewTransition>
  );
}

function Header({ data, refreshing }: { data: NasOverview; refreshing: boolean }) {
  const status = nasStatusLine(data);
  return (
    <PageHeader
      phoneTitle="bar"
      breadcrumbs={[root, { label: "NAS 帳號", href: "/admin/nas" }]}
      title="NAS 帳號"
      refreshing={refreshing}
      // The connection beside the title; the rest (sync, counts) behind the ⓘ.
      status={<StatusText label={status.parts[0]!} tone={status.tone} className="font-normal" />}
      info={status.parts.slice(1).join(" · ") || undefined}
      className="lg:mb-6"
    />
  );
}

/** The one thing that needs doing, if anything. */
function PageNotice({ data, openSettings }: { data: NasOverview; openSettings: () => void }) {
  const notice = nasNotice(data);
  if (!notice) return null;
  return (
    <Notice
      tone="warning"
      className="mb-5"
      action={
        notice.action === "settings" ? (
          <button
            type="button"
            onClick={openSettings}
            className="shrink-0 font-medium underline underline-offset-4"
          >
            前往設定
          </button>
        ) : (
          <AppLink
            href="/admin/nas?state=ERROR"
            className="shrink-0 font-medium underline underline-offset-4"
          >
            查看
          </AppLink>
        )
      }
    >
      {notice.text}
    </Notice>
  );
}
