import {
  ArrowRight,
  GitCompare,
  Loader2,
  Network,
  Pencil,
  Plus,
  TriangleAlert,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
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
} from "@/api/routePlanner";
import { CardItem } from "@/components/filter-tabs";
import {
  Card,
  DataState,
  EmptyState,
  Notice,
  PageHeader,
  RefreshButton,
} from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { cn } from "@/lib/utils";

const emptyForm: RouteDraftInput = { name: "", hostnameLabel: "", suffix: "", upstreamKey: "" };
const fieldLabels = { name: "名稱", hostname: "主機名稱", upstream: "上游目標" } as const;

async function loadPlanner(signal: AbortSignal) {
  const [options, drafts] = await Promise.all([getPlannerOptions(signal), getRouteDrafts(signal)]);
  return { options, drafts };
}

/** Local reverse-proxy route drafts: preview a semantic diff, then save. Nothing is published. */
export function RoutePlannerPage() {
  const reduced = useReducedMotion();
  const [resource, reload] = useResource(loadPlanner);
  const [selected, setSelected] = useState<RouteDraft | null>(null);
  const [form, setForm] = useState<RouteDraftInput>(emptyForm);
  const [preview, setPreview] = useState<RoutePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  function editField<K extends keyof RouteDraftInput>(key: K, value: RouteDraftInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setPreview(null);
    setMessage(null);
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
    setMessage(null);
    document
      .getElementById("route-draft-form")
      ?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
  }
  function report(error: unknown) {
    setMessage({
      ok: false,
      text: error instanceof Error ? error.message : "草稿操作暫時無法完成。",
    });
  }
  async function showPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setPreview(null);
    try {
      setPreview(await previewRouteDraft({ ...form, ...(selected ? { id: selected.id } : {}) }));
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!preview) return;
    setBusy(true);
    setMessage(null);
    try {
      if (selected) {
        if (preview.baselineRevision !== selected.revision) {
          setMessage({ ok: false, text: "預覽基準已變更；請重新載入草稿並再次預覽。" });
          return;
        }
        await updateRouteDraft(selected.id, { ...form, expectedRevision: selected.revision });
      } else {
        await createRouteDraft(form);
      }
      setMessage({ ok: true, text: "草稿已儲存在本地資料庫；沒有發布或變更代理、DNS、TLS。" });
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
      <PageHeader
        eyebrow="管理"
        title="反向代理路由草稿"
        description="僅限本機草稿，不會發布路由。"
        actions={<RefreshButton onClick={reload} />}
      />
      <div
        role="note"
        className="mb-6 flex gap-3 rounded-2xl border border-warning/25 bg-warning-soft/70 p-4 text-sm leading-6 text-foreground"
      >
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <p>
          <strong className="font-semibold">尚未發布。</strong>
          此功能沒有發布按鈕或外部供應商連線。DNS、憑證、Traefik、上游可達性與 SSO
          權限均未檢查；儲存草稿不會使路由生效。
        </p>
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
            <Notice className="mb-6">
              尚未配置核准清單。伺服器需設定{" "}
              <code className="font-mono">ROUTE_PLANNER_SUFFIXES</code> 與{" "}
              <code className="font-mono">ROUTE_PLANNER_UPSTREAMS_JSON</code>
              ；不會使用猜測的網域或上游。
            </Notice>
          )}
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.75fr)]">
            <Card className="p-5 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">{selected ? "修改草稿" : "建立草稿"}</h2>
                {selected && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="rounded-full"
                    onClick={() => select(null)}
                  >
                    <Plus />
                    新增另一筆
                  </Button>
                )}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                先取得語意差異預覽，再明確儲存。伺服器會重新驗證所有欄位。
              </p>
              <form
                id="route-draft-form"
                onSubmit={showPreview}
                className="mt-6 grid gap-4 sm:grid-cols-2"
              >
                <div className="grid gap-1.5 sm:col-span-2">
                  <Label htmlFor="route-name">顯示名稱</Label>
                  <Input
                    id="route-name"
                    required
                    maxLength={120}
                    value={form.name}
                    onChange={(event) => editField("name", event.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="route-label">主機標籤</Label>
                  <Input
                    id="route-label"
                    required
                    maxLength={63}
                    pattern="[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?"
                    title="小寫字母、數字與中間連字號；不可使用保留名稱。"
                    value={form.hostnameLabel}
                    onChange={(event) =>
                      editField("hostnameLabel", event.target.value.toLowerCase())
                    }
                    placeholder="notebook"
                    className="font-mono"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="route-suffix">核准網域尾碼</Label>
                  <Select value={form.suffix} onValueChange={(value) => editField("suffix", value)}>
                    <SelectTrigger id="route-suffix" className="w-full font-mono">
                      <SelectValue placeholder="請選擇" />
                    </SelectTrigger>
                    <SelectContent>
                      {data?.options.suffixes.map((suffix) => (
                        <SelectItem key={suffix} value={suffix} className="font-mono">
                          {suffix}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5 sm:col-span-2">
                  <Label htmlFor="route-upstream">核准上游</Label>
                  <Select
                    value={form.upstreamKey}
                    onValueChange={(value) => editField("upstreamKey", value)}
                  >
                    <SelectTrigger id="route-upstream" className="w-full">
                      <SelectValue placeholder="請選擇" />
                    </SelectTrigger>
                    <SelectContent>
                      {data?.options.upstreams.map((item) => (
                        <SelectItem key={item.key} value={item.key}>
                          {item.key} · {item.origin}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <p className="text-xs leading-6 text-muted-foreground sm:col-span-2">
                  這裡僅選擇預先核准的上游；不能輸入任意 URL。路徑、公開存取、SSO
                  與發布策略尚不在此草稿切片。
                </p>
                <div className="sm:col-span-2">
                  <Button
                    type="submit"
                    className="rounded-full"
                    disabled={
                      busy || !data?.options.configured || !form.suffix || !form.upstreamKey
                    }
                  >
                    {busy ? <Loader2 className="animate-spin" /> : <GitCompare />}
                    {busy ? "處理中…" : "預覽草稿差異"}
                  </Button>
                </div>
              </form>
              {message && (
                <Notice tone={message.ok ? "success" : "error"} className="mt-5">
                  {message.text}
                </Notice>
              )}
              <AnimatePresence initial={false}>
                {preview && (
                  <motion.section
                    aria-label="草稿差異預覽"
                    initial={reduced ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    className="mt-6 rounded-2xl border border-primary/20 bg-accent/60 p-5"
                  >
                    <h3 className="font-semibold">語意差異預覽 · 不會發布</h3>
                    <p className="mt-2 flex flex-wrap items-center gap-2 font-mono text-sm break-all">
                      {preview.targetHostname}
                      <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      {preview.targetUpstreamOrigin}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      比較基準：
                      {preview.baseline === "SAVED_DRAFT"
                        ? `已儲存草稿 v${preview.baselineRevision}`
                        : "空白草稿"}
                      。實際發布狀態未查詢。
                    </p>
                    {preview.changes.length ? (
                      <ul className="mt-4 grid gap-2 text-sm">
                        {preview.changes.map((change) => (
                          <li key={change.field} className="rounded-xl bg-card px-3 py-2 break-all">
                            <strong className="font-medium">{fieldLabels[change.field]}</strong>：
                            <span className="text-muted-foreground line-through decoration-destructive/40">
                              {change.from ?? "（未設定）"}
                            </span>{" "}
                            → {change.to}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-4 text-sm">與已儲存草稿相同，沒有欄位差異。</p>
                    )}
                    <p className="mt-4 text-xs leading-6 text-muted-foreground">
                      未檢查：DNS、TLS、Traefik 與上游可達性。此預覽不是實際環境差異。
                    </p>
                    <Button
                      className="mt-4 rounded-full"
                      disabled={busy || preview.changes.length === 0}
                      onClick={() => void save()}
                    >
                      {selected ? "儲存草稿變更" : "儲存新草稿"}
                    </Button>
                  </motion.section>
                )}
              </AnimatePresence>
            </Card>
            <section aria-labelledby="saved-drafts">
              <h2 id="saved-drafts" className="mb-3 text-sm font-semibold">
                已儲存草稿
              </h2>
              {data?.drafts.length === 0 ? (
                <EmptyState
                  icon={<Network />}
                  title="尚無路由草稿"
                  description="新增後只會出現在本地草稿列表，不會對外提供服務。"
                />
              ) : (
                <ul className="grid gap-2">
                  {data?.drafts.map((draft, index) => (
                    <CardItem key={draft.id} index={index}>
                      <article
                        className={cn(
                          "rounded-2xl border bg-card p-4 shadow-soft",
                          selected?.id === draft.id ? "border-primary/40" : "border-border",
                        )}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <h3 className="font-semibold">{draft.name}</h3>
                          <StatusBadge label="未發布" tone="warn" />
                        </div>
                        <p className="mt-1.5 font-mono text-sm break-all">{draft.hostname}</p>
                        <p className="mt-1 text-xs break-all text-muted-foreground">
                          上游：{draft.upstreamKey} · {draft.upstreamOrigin} · 草稿 v
                          {draft.revision}
                        </p>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="mt-2 -ml-2 rounded-full"
                          onClick={() => select(draft)}
                        >
                          <Pencil />
                          編輯與預覽
                        </Button>
                      </article>
                    </CardItem>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}
