import { AppWindow, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  ApiError,
  createApplication,
  disableApplication,
  enableApplication,
  getAdminApps,
  updateApplication,
  uploadApplicationIcon,
  removeApplicationIcon,
  type CreateApplicationInput,
} from "@/api/client";
import type { AdminApp } from "@/api/contract";
import { CardItem, FilterTabs } from "@/components/filter-tabs";
import { DataState, EmptyState, Notice, PageHeader, RefreshButton } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { ApplicationIcon } from "@/components/application-icon";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { ApplicationSheet } from "../components/application-sheet";
import { CreateApplicationDialog } from "../components/create-application-dialog";

type Feedback = { kind: "success" | "error"; message: string; signIn?: boolean };

function failureFeedback(error: unknown): Feedback {
  return {
    kind: "error",
    message: errorMessage(error, "操作暫時無法完成。"),
    signIn: error instanceof ApiError && error.status === 401,
  };
}

function SignInLink({ feedback }: { feedback: Feedback }) {
  return feedback.signIn ? (
    <a href="/login" className="font-semibold underline underline-offset-4">
      重新登入
    </a>
  ) : null;
}

type Filter = "all" | "enabled" | "disabled";
const filters = [
  { value: "all", label: "全部" },
  { value: "enabled", label: "已啟用" },
  { value: "disabled", label: "未啟用" },
] as const satisfies readonly { value: Filter; label: string }[];

const typeShort: Record<AdminApp["type"], string> = {
  BOOKMARK: "書籤",
  OIDC: "OIDC",
  SAML: "SAML",
  FORWARD_AUTH: "前置驗證",
};

/**
 * The app directory: a short list, one line per app; opening one shows its details, where it
 * can be edited, enabled or disabled. New apps start as disabled drafts.
 */
export function ApplicationsPage() {
  const [resource, reload] = useResource(getAdminApps, ["admin", "apps"]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<Feedback | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState(false);
  const apps = resource.status === "ready" ? resource.value : [];
  const openApp = apps.find((app) => app.id === openId) ?? null;
  const categories = [...new Set(apps.map((app) => app.category))];
  const shown = apps.filter(
    (app) => filter === "all" || (filter === "enabled" ? app.enabled : !app.enabled),
  );

  async function create(input: CreateApplicationInput) {
    setBusy(true);
    try {
      const app = await createApplication(input);
      setCreating(false);
      toast.success(`「${app.name}」已建立為未啟用的草稿。`);
      reload();
      setOpenId(app.id);
      return true;
    } catch (error) {
      setCreateError(failureFeedback(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Runs one change, reports it, and reloads the list; true when it worked. */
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

  return (
    <>
      <PageHeader
        title="應用目錄"
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button
              className="rounded-full"
              disabled={busy || resource.status !== "ready"}
              onClick={() => {
                setCreating(true);
                setCreateError(null);
              }}
            >
              <Plus />
              新增應用
            </Button>
          </>
        }
      />
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : apps.length === 0 ? (
        <EmptyState
          icon={<AppWindow />}
          title="尚無登錄應用"
          description="新增的應用會先成為未啟用的草稿。"
        />
      ) : (
        <>
          <FilterTabs
            label="依狀態篩選"
            className="mb-4"
            value={filter}
            options={filters}
            onChange={setFilter}
          />
          {shown.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
              沒有{filter === "enabled" ? "已啟用" : "未啟用"}的應用。
            </p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {shown.map((app, index) => (
                <CardItem key={app.id} index={index}>
                  <button
                    type="button"
                    onClick={() => setOpenId(app.id)}
                    className="group flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
                  >
                    <ApplicationIcon app={app} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{app.name}</span>
                      <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
                        {app.category} · {typeShort[app.type]}
                        {!app.listed && " · 不顯示於列表"}
                      </span>
                    </span>
                    <StatusBadge
                      label={app.enabled ? "已啟用" : "未啟用"}
                      tone={app.enabled ? "good" : "neutral"}
                    />
                    <ChevronRight
                      className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </button>
                </CardItem>
              ))}
            </ul>
          )}
        </>
      )}

      <ApplicationSheet
        app={openApp}
        categories={categories}
        busy={busy}
        onClose={() => setOpenId(null)}
        onSave={(app, changes) =>
          run(() => updateApplication(app.id, changes), "已儲存變更。", "暫時無法儲存變更。")
        }
        onEnable={(app) =>
          run(
            () => enableApplication(app.id),
            `已啟用「${app.name}」。`,
            "暫時無法啟用，請確認伺服器設定。",
          )
        }
        onDisable={(app) =>
          run(() => disableApplication(app.id), `已停用「${app.name}」。`, "暫時無法停用。")
        }
        onIconUpload={(app, file) =>
          run(
            () => uploadApplicationIcon(app.id, file, app.iconId),
            "圖示已儲存。",
            "圖示上傳失敗。",
          )
        }
        onIconRemove={(app) =>
          app.iconId
            ? run(
                () => removeApplicationIcon(app.id, app.iconId!),
                "圖示已移除。",
                "暫時無法移除圖示。",
              )
            : Promise.resolve(false)
        }
      />
      <CreateApplicationDialog
        open={creating}
        onOpenChange={setCreating}
        busy={busy}
        onSubmit={create}
        error={
          createError && (
            <Notice tone="error" action={<SignInLink feedback={createError} />}>
              {createError.message}
            </Notice>
          )
        }
      />
    </>
  );
}
