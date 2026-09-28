import { AppWindow, ArrowUpRight, Info, Plus, Power } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  ApiError,
  createApplication,
  enableApplication,
  getAdminApps,
  type CreateApplicationInput,
} from "@/api/client";
import type { AdminApp } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CardItem } from "@/components/filter-tabs";
import { DataState, EmptyState, Notice, PageHeader, RefreshButton } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { CreateApplicationDialog } from "../components/create-application-dialog";

type Feedback = { kind: "success" | "error"; message: string; signIn?: boolean };

function failureFeedback(error: unknown): Feedback {
  return {
    kind: "error",
    message: error instanceof Error ? error.message : "操作暫時無法完成。",
    signIn: error instanceof ApiError && error.status === 401,
  };
}

function activationNote(app: AdminApp): string {
  switch (app.type) {
    case "BOOKMARK":
      return "只會讓符合角色的使用者在入口看到書籤；目的網站的存取控制不會因此改變。";
    case "OIDC":
      return `伺服器必須已配置 OIDC client ${app.oidcClientId ?? "（未提供 ID）"}。啟用成功不代表登入互通測試通過。`;
    case "SAML":
      return `伺服器必須已配置 SAML issuer 與對應 slug「${app.slug}」的 SP。啟用成功不代表斷言互通測試通過。`;
    case "FORWARD_AUTH":
      return "伺服器必須已配置 ForwardAuth gateway 與必要金鑰。啟用成功不代表代理路由已部署。";
  }
}

function SignInLink({ feedback }: { feedback: Feedback }) {
  return feedback.signIn ? (
    <a href="/login" className="font-semibold underline underline-offset-4">
      重新登入
    </a>
  ) : null;
}

/** The app directory: register apps as drafts and enable them after checking the setup. */
export function ApplicationsPage() {
  const [resource, reload] = useResource(getAdminApps);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<Feedback | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const apps = resource.status === "ready" ? resource.value : [];
  const confirmingApp = apps.find((app) => app.id === confirmingId && !app.enabled) ?? null;

  async function create(input: CreateApplicationInput) {
    setBusy(true);
    setFeedback(null);
    try {
      const app = await createApplication(input);
      setCreating(false);
      toast.success(`「${app.name}」已建立為未啟用草稿。請從列表確認資料，再明確執行啟用。`);
      reload();
      return true;
    } catch (error) {
      setCreateError(failureFeedback(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function enable(app: AdminApp) {
    setBusy(true);
    setFeedback(null);
    try {
      await enableApplication(app.id);
      setConfirmingId(null);
      setFeedback({
        kind: "success",
        message: `伺服器已確認啟用「${app.name}」；正在重新讀取列表。這不代表目的服務已通過端到端測試。`,
      });
      reload();
    } catch (error) {
      setConfirmingId(null);
      setFeedback(failureFeedback(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="管理"
        title="應用目錄"
        description="建立與啟用入口中的應用。"
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button
              className="rounded-full"
              disabled={busy || resource.status !== "ready"}
              onClick={() => {
                setCreating(true);
                setCreateError(null);
                setFeedback(null);
              }}
            >
              <Plus />
              新增應用
            </Button>
          </>
        }
      />
      <div className="mb-6 flex gap-3 rounded-2xl border border-border bg-card p-4 text-sm leading-6 shadow-soft">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div>
          <p>
            <strong className="font-semibold">BOOKMARK</strong>
            ：只控制入口目錄可見性，不保護目的網址。
          </p>
          <p className="text-muted-foreground">
            <strong className="font-semibold text-foreground">OIDC／SAML／ForwardAuth</strong>
            ：啟用前必須完成伺服器端配置；啟用不是互通、路由或健康檢查的證明。
          </p>
        </div>
      </div>
      {feedback && (
        <Notice
          tone={feedback.kind === "error" ? "error" : "success"}
          className="mb-5"
          action={<SignInLink feedback={feedback} />}
        >
          {feedback.message}
        </Notice>
      )}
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
          description="管理 API 目前沒有回傳應用；可先建立未啟用草稿。"
        />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {apps.map((app, index) => (
            <CardItem key={app.id} index={index}>
              <article className="flex h-full flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-soft">
                <div className="flex items-start gap-3.5">
                  <span
                    aria-hidden
                    className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-base font-semibold text-accent-foreground"
                  >
                    {app.name.slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-semibold">{app.name}</h3>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {app.slug} · {app.category}
                    </p>
                  </div>
                  <StatusBadge
                    label={app.enabled ? "已啟用" : "未啟用"}
                    tone={app.enabled ? "good" : "neutral"}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full border border-border px-2 py-0.5 font-mono">
                    {app.type.replace("_", " ")}
                  </span>
                  <span className="text-muted-foreground">
                    {app.listed
                      ? app.enabled
                        ? "顯示於入口"
                        : "啟用後顯示於入口"
                      : "不顯示於入口"}
                  </span>
                </div>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <a
                    href={app.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`開啟${app.name}（新分頁）`}
                    className="inline-flex min-w-0 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
                  >
                    <span className="truncate">{app.url}</span>
                    <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
                  </a>
                  {!app.enabled && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-full"
                      disabled={busy}
                      onClick={() => {
                        setConfirmingId(app.id);
                        setFeedback(null);
                      }}
                    >
                      <Power />
                      檢查並啟用
                    </Button>
                  )}
                </div>
              </article>
            </CardItem>
          ))}
        </ul>
      )}
      <p className="mt-6 text-xs leading-6 text-muted-foreground">
        目前 API 未提供此頁的編輯、停用或接入測試操作。
      </p>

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
      <ConfirmDialog
        open={confirmingApp !== null}
        onOpenChange={(open) => !open && setConfirmingId(null)}
        busy={busy}
        onConfirm={() => confirmingApp && void enable(confirmingApp)}
        title={`確認啟用「${confirmingApp?.name ?? ""}」`}
        description={confirmingApp?.url}
        confirmLabel={busy ? "啟用中…" : "確認送出啟用"}
      >
        {confirmingApp && (
          <div className="grid gap-2 text-sm leading-6">
            <p>{activationNote(confirmingApp)}</p>
            <p className="text-xs text-muted-foreground">
              只會向入口 API 送出啟用請求；伺服器會再次檢查權限與設定。此介面不會修改身份服務或
              gateway 配置。
            </p>
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}
