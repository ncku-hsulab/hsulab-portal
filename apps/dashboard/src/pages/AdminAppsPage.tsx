import { ArrowUpRight, Plus } from "lucide-react";
import { useState } from "react";
import {
  ApiError,
  createApplication,
  enableApplication,
  getAdminApps,
  type CreateApplicationInput,
} from "../api/client";
import type { AdminApp } from "../api/contract";
import { useResource } from "../useResource";
import {
  ActionButton,
  DataState,
  EmptyState,
  PageHeading,
  Panel,
  RefreshButton,
  StatusPill,
} from "../ui";
import { CreateApplicationForm } from "./CreateApplicationForm";

type Feedback = {
  kind: "success" | "error";
  message: string;
  signIn?: boolean;
};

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

export function AdminAppsPage() {
  const [resource, reload] = useResource(getAdminApps);
  const [showForm, setShowForm] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const apps = resource.status === "ready" ? resource.value : [];
  const confirmingApp = apps.find((app) => app.id === confirmingId && !app.enabled);

  async function create(input: CreateApplicationInput) {
    setBusy(true);
    setFeedback(null);
    try {
      const app = await createApplication(input);
      setShowForm(false);
      setFeedback({
        kind: "success",
        message: `「${app.name}」已建立為未啟用草稿。請從列表確認資料，再明確執行啟用。`,
      });
      reload();
    } catch (error) {
      setFeedback(failureFeedback(error));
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
      setFeedback(failureFeedback(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeading
        title="應用目錄"
        description="建立與啟用應用入口。"
        aside={
          <div className="flex flex-wrap gap-3">
            <RefreshButton onClick={reload} />
            <ActionButton
              disabled={busy || resource.status !== "ready"}
              onClick={() => {
                setShowForm((value) => !value);
                setConfirmingId(null);
                setFeedback(null);
              }}
            >
              <Plus size={16} aria-hidden="true" /> 新增應用
            </ActionButton>
          </div>
        }
      />
      <Panel className="mb-7 px-5 py-4 text-sm leading-6 sm:px-6">
        <p>
          <strong>BOOKMARK：</strong>只控制入口目錄可見性，不保護目的網址。
        </p>
        <p className="text-muted mt-1">
          <strong>OIDC／SAML／ForwardAuth：</strong>
          啟用前必須完成伺服器端配置；啟用不是互通、路由或健康檢查的證明。
        </p>
      </Panel>
      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`mb-6 flex flex-wrap items-center gap-4 rounded-xl border px-5 py-4 text-sm leading-6 ${feedback.kind === "error" ? "border-[#e9c5b9] bg-[#fff4f0] text-[#87412f]" : "border-[#c8d9bc] bg-[#edf5e6] text-[#355b3c]"}`}
        >
          <span className="flex-1">{feedback.message}</span>
          {feedback.signIn && (
            <a href="/login" className="font-semibold underline">
              重新登入
            </a>
          )}
        </div>
      )}
      {showForm && resource.status === "ready" && (
        <CreateApplicationForm busy={busy} onSubmit={create} onCancel={() => setShowForm(false)} />
      )}
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : apps.length === 0 ? (
        <EmptyState
          title="尚無登錄應用"
          description="管理 API 目前沒有回傳應用；可先建立未啟用草稿。"
        />
      ) : (
        <Panel className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-left text-sm">
            <caption className="sr-only">完整管理應用列表</caption>
            <thead>
              <tr className="text-muted border-b border-line text-xs">
                <th scope="col" className="px-6 py-4 font-medium">
                  應用
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  類別
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  接入類型
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  狀態
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  入口
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  操作
                </th>
              </tr>
            </thead>
            <tbody>
              {apps.map((app) => (
                <tr key={app.id} className="border-b border-line last:border-0">
                  <th scope="row" className="px-6 py-5 font-semibold">
                    {app.name}
                    <span className="text-muted mt-1 block font-mono text-xs font-normal">
                      {app.slug}
                    </span>
                  </th>
                  <td className="text-muted px-6 py-5">{app.category}</td>
                  <td className="px-6 py-5">
                    <StatusPill label={app.type.replace("_", " ")} />
                  </td>
                  <td className="px-6 py-5">
                    <StatusPill
                      label={app.enabled ? "已啟用" : "未啟用"}
                      tone={app.enabled ? "good" : "neutral"}
                    />
                    <span className="text-muted mt-1 block text-xs">
                      {app.listed
                        ? app.enabled
                          ? "顯示於入口"
                          : "啟用後顯示於入口"
                        : "不顯示於入口"}
                    </span>
                  </td>
                  <td className="px-6 py-5">
                    <a
                      href={app.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`開啟${app.name}（新分頁）`}
                      className="inline-flex items-center gap-1 text-[#355b3c] hover:underline"
                    >
                      開啟 <ArrowUpRight size={15} aria-hidden="true" />
                    </a>
                  </td>
                  <td className="px-6 py-5">
                    {!app.enabled ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setConfirmingId(app.id);
                          setFeedback(null);
                        }}
                        className="min-h-10 rounded-full border border-line px-4 text-sm font-semibold text-[#355b3c] hover:bg-paper disabled:opacity-50"
                      >
                        檢查並啟用
                      </button>
                    ) : (
                      <span className="text-muted text-xs">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
      {confirmingApp && (
        <Panel className="mt-6 p-6 sm:p-8">
          <h2 className="text-xl font-semibold">確認啟用「{confirmingApp.name}」</h2>
          <p className="text-muted mt-2 break-all text-sm">{confirmingApp.url}</p>
          <p className="mt-4 text-sm leading-7">{activationNote(confirmingApp)}</p>
          <p className="text-muted mt-2 text-xs leading-6">
            只會向入口 API 送出啟用請求；伺服器會再次檢查權限與設定。此介面不會修改身份服務或
            gateway 配置。
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <ActionButton disabled={busy} onClick={() => enable(confirmingApp)}>
              {busy ? "啟用中…" : "確認送出啟用"}
            </ActionButton>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmingId(null)}
              className="min-h-11 rounded-full border border-line px-5 text-sm hover:bg-paper disabled:opacity-50"
            >
              取消
            </button>
          </div>
        </Panel>
      )}
      <p className="text-muted mt-6 text-xs leading-6">
        目前 API 未提供此頁的編輯、停用或接入測試操作。
      </p>
    </>
  );
}
