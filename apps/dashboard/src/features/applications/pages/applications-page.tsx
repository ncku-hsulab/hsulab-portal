import { applicationCategory } from "@/lib/application-category";
import { AppWindow } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  createApplication,
  disableApplication,
  enableApplication,
  getAdminApps,
  removeApplicationIcon,
  updateApplication,
  uploadApplicationIcon,
  type CreateApplicationInput,
} from "@/api/client";
import type { RoutePath } from "@/app/routes";
import { DataState, PageHeader } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import type { AppChanges } from "../components/app-shared";
import { AppSectionView } from "../components/app-section-view";
import { AppView, OverviewView } from "../components/app-views";
import { NewAppView } from "../components/new-app-view";
import { SsoPage } from "../components/sso-settings-panel";
import { parentView, useAppPages, viewDepth, viewPath } from "../lib/views";

/**
 * 應用目錄: the directory, one page per app, one page per setting, the SSO settings and a
 * step-by-step new app. Each has its own URL below /admin/apps.
 */
export function ApplicationsPage({
  goTo,
  viewer,
}: {
  goTo: (path: RoutePath) => void;
  /** Admins see every app; members only their own. */
  viewer: { id: string; isAdmin: boolean };
}) {
  const [resource, reload] = useResource(getAdminApps, ["admin", "apps"], true, true);
  const { view, go, replace, back } = useAppPages();
  const [busy, setBusy] = useState(false);
  const [ssoBusy, setSsoBusy] = useState(false);
  const [createError, setCreateError] = useState("");
  const reauth = useReauth();
  const up = () => back(parentView(view) ?? { name: "overview" });

  /** Runs one change, reports it and reloads; true when it worked. */
  async function run(action: () => Promise<unknown>, success: string, failure: string) {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      reload();
      return true;
    } catch (error) {
      toast.error(errorMessage(error, failure));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function create(input: CreateApplicationInput) {
    setBusy(true);
    setCreateError("");
    try {
      const app = await reauth(() => createApplication(input));
      toast.success(`已建立「${app.name}」草稿`);
      reload();
      replace(input.protocolSettings ? { name: "sso", id: app.id } : { name: "app", id: app.id });
      return true;
    } catch (error) {
      if (!(error instanceof ReauthCancelled))
        setCreateError(errorMessage(error, "暫時無法建立應用。"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (resource.status !== "ready")
    return (
      <div className="mx-auto w-full max-w-3xl">
        <PageHeader title="應用目錄" />
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
          rows={4}
        />
      </div>
    );
  const apps = resource.value.map((app) => ({
    ...app,
    category: applicationCategory(app.category),
  }));
  const categories = [...new Set(apps.map((app) => app.category))];
  const app = "id" in view ? apps.find((item) => item.id === view.id) : undefined;
  const pending = busy || ssoBusy;

  let content: React.ReactNode;
  if ("id" in view && !app)
    content = (
      <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
        <AppWindow className="mb-3 size-8 text-muted-foreground" aria-hidden />
        <p className="mb-5 font-medium">找不到這個應用</p>
        <Button
          variant="outline"
          className="rounded-full"
          onClick={() => replace({ name: "overview" })}
        >
          回到應用目錄
        </Button>
      </div>
    );
  else if (view.name === "app" && app)
    content = (
      <AppView
        app={app}
        showOwner={viewer.isAdmin}
        busy={pending}
        go={go}
        run={run}
        onEnable={() =>
          run(
            () => enableApplication(app.id),
            `已啟用「${app.name}」`,
            "暫時無法啟用，請確認設定。",
          )
        }
        onDisable={() =>
          run(() => disableApplication(app.id), `已停用「${app.name}」`, "暫時無法停用。")
        }
      />
    );
  else if (view.name === "section" && app)
    content = (
      <AppSectionView
        key={`${app.id}:${view.section}`}
        app={app}
        section={view.section}
        categories={categories}
        busy={pending}
        back={up}
        onSave={(changes: AppChanges) =>
          run(() => updateApplication(app.id, changes), "已儲存", "暫時無法儲存。")
        }
        onIconUpload={(file) =>
          run(() => uploadApplicationIcon(app.id, file, app.iconId), "圖示已更新", "圖示上傳失敗。")
        }
        onIconRemove={() =>
          app.iconId
            ? run(
                () => removeApplicationIcon(app.id, app.iconId!),
                "圖示已移除",
                "暫時無法移除圖示。",
              )
            : Promise.resolve(false)
        }
      />
    );
  else if ((view.name === "sso" || view.name === "sso-edit") && app)
    content = (
      <SsoPage
        app={app}
        editing={view.name === "sso-edit"}
        back={up}
        goEdit={() => go({ name: "sso-edit", id: app.id })}
        onChange={reload}
        onBusyChange={setSsoBusy}
      />
    );
  else if (view.name === "new")
    content = (
      <NewAppView
        categories={categories}
        customClientId={viewer.isAdmin}
        busy={busy}
        error={createError}
        back={up}
        onSubmit={create}
      />
    );
  else content = <OverviewView apps={apps} viewer={viewer} go={go} goTo={goTo} reload={reload} />;

  return (
    <ViewTransition viewKey={viewPath(view)} depth={viewDepth(view)} className="max-w-3xl">
      {content}
    </ViewTransition>
  );
}
