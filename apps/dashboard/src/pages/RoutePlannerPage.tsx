import { useState, type FormEvent } from "react";
import {
  createRouteDraft,
  getPlannerOptions,
  getRouteDrafts,
  previewRouteDraft,
  updateRouteDraft,
  type RouteDraft,
  type RouteDraftInput,
  type RoutePreview,
} from "../api/routePlanner";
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

const emptyForm: RouteDraftInput = { name: "", hostnameLabel: "", suffix: "", upstreamKey: "" };
const inputClass =
  "mt-2 w-full rounded-xl border border-line bg-white px-4 py-3 text-sm outline-none focus:border-[#8aad59]";
const fieldLabels = { name: "名稱", hostname: "主機名稱", upstream: "上游目標" } as const;

async function loadPlanner(signal: AbortSignal) {
  const [options, drafts] = await Promise.all([getPlannerOptions(signal), getRouteDrafts(signal)]);
  return { options, drafts };
}

export function RoutePlannerPage() {
  const [resource, reload] = useResource(loadPlanner);
  const [selected, setSelected] = useState<RouteDraft | null>(null);
  const [form, setForm] = useState<RouteDraftInput>(emptyForm);
  const [preview, setPreview] = useState<RoutePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  function editField<K extends keyof RouteDraftInput>(key: K, value: RouteDraftInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setPreview(null);
    setMessage("");
  }
  function select(draft: RouteDraft | null) {
    setSelected(draft);
    setForm(
      draft
        ? {
            name: draft.name,
            hostnameLabel: draft.hostnameLabel,
            suffix: draft.suffix,
            upstreamKey: draft.upstreamKey,
          }
        : emptyForm,
    );
    setPreview(null);
    setMessage("");
    document.getElementById("route-draft-form")?.scrollIntoView({ behavior: "smooth" });
  }
  function report(error: unknown) {
    setMessage(error instanceof Error ? error.message : "草稿操作暫時無法完成。");
  }
  async function showPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setPreview(null);
    try {
      const result = await previewRouteDraft({ ...form, ...(selected ? { id: selected.id } : {}) });
      setPreview(result);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!preview) return;
    setBusy(true);
    setMessage("");
    try {
      if (selected) {
        if (preview.baselineRevision !== selected.revision) {
          setMessage("預覽基準已變更；請重新載入草稿並再次預覽。");
          return;
        }
        await updateRouteDraft(selected.id, { ...form, expectedRevision: selected.revision });
      } else {
        await createRouteDraft(form);
      }
      setMessage("草稿已儲存在本地資料庫；沒有發布或變更代理、DNS、TLS。");
      setSelected(null);
      setForm(emptyForm);
      setPreview(null);
      reload();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  const data = resource.status === "ready" ? resource.value : null;
  return (
    <>
      <PageHeading
        title="反向代理路由草稿"
        description="僅限本機草稿，不會發布路由。"
        aside={<RefreshButton onClick={reload} />}
      />
      <div
        className="mb-7 rounded-2xl border border-[#d8c291] bg-[#fbf5e4] p-5 text-sm leading-7 text-[#5e4b27]"
        role="note"
      >
        <strong>尚未發布。</strong>{" "}
        此功能沒有發布按鈕或外部供應商連線。DNS、憑證、Traefik、上游可達性與 SSO
        權限均未檢查；儲存草稿不會使路由生效。
      </div>
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : (
        <>
          {!data?.options.configured && (
            <output className="mb-7 block rounded-2xl border border-line bg-surface p-6 text-sm leading-7">
              尚未配置核准清單。伺服器需設定 <code>ROUTE_PLANNER_SUFFIXES</code> 與{" "}
              <code>ROUTE_PLANNER_UPSTREAMS_JSON</code>；不會使用猜測的網域或上游。
            </output>
          )}
          <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.72fr)]">
            <Panel className="p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-semibold">{selected ? "修改草稿" : "建立草稿"}</h2>
                {selected && (
                  <button
                    type="button"
                    onClick={() => select(null)}
                    className="text-sm font-semibold text-[#355b3c] underline-offset-4 hover:underline"
                  >
                    新增另一筆
                  </button>
                )}
              </div>
              <p className="text-muted mt-2 text-sm leading-6">
                先取得語意差異預覽，再明確儲存。伺服器會重新驗證所有欄位。
              </p>
              <form
                id="route-draft-form"
                onSubmit={showPreview}
                className="mt-7 grid gap-5 sm:grid-cols-2"
              >
                <label className="block text-sm font-medium sm:col-span-2">
                  顯示名稱
                  <input
                    required
                    maxLength={120}
                    value={form.name}
                    onChange={(event) => editField("name", event.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block text-sm font-medium">
                  主機標籤
                  <input
                    required
                    maxLength={63}
                    pattern="[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?"
                    title="小寫字母、數字與中間連字號；不可使用保留名稱。"
                    value={form.hostnameLabel}
                    onChange={(event) =>
                      editField("hostnameLabel", event.target.value.toLowerCase())
                    }
                    className={inputClass}
                    placeholder="notebook"
                  />
                </label>
                <label className="block text-sm font-medium">
                  核准網域尾碼
                  <select
                    required
                    value={form.suffix}
                    onChange={(event) => editField("suffix", event.target.value)}
                    className={inputClass}
                  >
                    <option value="">請選擇</option>
                    {data?.options.suffixes.map((suffix) => (
                      <option key={suffix} value={suffix}>
                        {suffix}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm font-medium sm:col-span-2">
                  核准上游
                  <select
                    required
                    value={form.upstreamKey}
                    onChange={(event) => editField("upstreamKey", event.target.value)}
                    className={inputClass}
                  >
                    <option value="">請選擇</option>
                    {data?.options.upstreams.map((item) => (
                      <option key={item.key} value={item.key}>
                        {item.key} · {item.origin}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="text-muted text-xs leading-6 sm:col-span-2">
                  這裡僅選擇預先核准的上游；不能輸入任意 URL。路徑、公開存取、SSO
                  與發布策略尚不在此草稿切片。
                </p>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={busy || !data?.options.configured}
                    className="min-h-11 rounded-full bg-forest px-5 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {busy ? "處理中…" : "預覽草稿差異"}
                  </button>
                </div>
              </form>
              {message && (
                <p
                  role="alert"
                  className="mt-5 rounded-xl bg-[#f1ede4] px-4 py-3 text-sm leading-6"
                >
                  {message}
                </p>
              )}
              {preview && (
                <section
                  aria-label="草稿差異預覽"
                  className="mt-7 rounded-2xl border border-[#bad293] bg-[#f3f8e8] p-5"
                >
                  <h3 className="font-semibold">語意差異預覽 · 不會發布</h3>
                  <p className="text-muted mt-2 break-all text-sm">
                    {preview.targetHostname} → {preview.targetUpstreamOrigin}
                  </p>
                  <p className="text-muted mt-2 text-xs">
                    比較基準：
                    {preview.baseline === "SAVED_DRAFT"
                      ? `已儲存草稿 v${preview.baselineRevision}`
                      : "空白草稿"}
                    。實際發布狀態未查詢。
                  </p>
                  {preview.changes.length ? (
                    <ul className="mt-4 space-y-2 text-sm">
                      {preview.changes.map((change) => (
                        <li key={change.field} className="break-all">
                          <strong>{fieldLabels[change.field]}</strong>：
                          {change.from ?? "（未設定）"} → {change.to}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-4 text-sm">與已儲存草稿相同，沒有欄位差異。</p>
                  )}
                  <p className="text-muted mt-4 text-xs leading-6">
                    未檢查：DNS、TLS、Traefik 與上游可達性。此預覽不是實際環境差異。
                  </p>
                  <div className="mt-5">
                    <ActionButton disabled={busy || preview.changes.length === 0} onClick={save}>
                      {selected ? "儲存草稿變更" : "儲存新草稿"}
                    </ActionButton>
                  </div>
                </section>
              )}
            </Panel>
            <div>
              <h2 className="mb-4 text-lg font-semibold">已儲存草稿</h2>
              {data?.drafts.length === 0 ? (
                <EmptyState
                  title="尚無路由草稿"
                  description="新增後只會出現在本地草稿列表，不會對外提供服務。"
                />
              ) : (
                <div className="space-y-3">
                  {data?.drafts.map((draft) => (
                    <Panel key={draft.id} className="p-5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="font-semibold">{draft.name}</h3>
                        <StatusPill label="未發布" tone="warn" />
                      </div>
                      <p className="mt-2 break-all text-sm text-muted">{draft.hostname}</p>
                      <p className="mt-1 break-all text-xs text-muted">
                        上游：{draft.upstreamKey} · {draft.upstreamOrigin} · 草稿 v{draft.revision}
                      </p>
                      <button
                        type="button"
                        onClick={() => select(draft)}
                        className="mt-4 min-h-10 text-sm font-semibold text-[#355b3c] underline-offset-4 hover:underline"
                      >
                        編輯與預覽
                      </button>
                    </Panel>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
