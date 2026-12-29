import { useNow } from "@/features/app-routes/lib/lease";
import { useState } from "react";
import { toast } from "sonner";
import { Shield, ListFilter, ShieldCheck } from "lucide-react";
import { ActionRow, ChoiceRow, Row, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useInfiniteQuery } from "@tanstack/react-query";
import { requests, impact, olderCursor } from "./waf-review";
import { loadEvents, loadWaf, changeWaf, loadPolicy, editPolicy, type WafEdit } from "./client";

export const modes = { protect: "標準", monitor: "只觀察", custom: "自訂" };
type Mode = keyof typeof modes;
type Policy = Awaited<ReturnType<typeof loadPolicy>>;
type Group = Policy["block"][number];
const groups: Record<Group, [string, string]> = {
  patch: ["已知漏洞", "虛擬修補，含 Git 與環境設定檔"],
  files: ["敏感路徑", "本機檔案與目錄探測"],
  sql: ["SQL 注入", "資料查詢語法可能誤判"],
  xss: ["跨網站指令碼", "網頁腳本與表單內容"],
  code: ["程式碼注入", "遠端檔案、命令與程式碼"],
  scanner: ["掃描工具", "自動工具與掃描器特徵"],
  protocol: ["HTTP 異常", "格式、編碼與通訊協定"],
};
const keys = Object.keys(groups) as Group[];
type Write = WafEdit | Parameters<typeof changeWaf>[0];
function usePolicyWrite() {
  const [resource, reload] = useResource(loadPolicy, ["admin", "waf-policy"], false, true, 15000);
  const [status, refresh] = useResource(loadWaf, ["admin", "status", "waf"], false, true, 30000);
  const [pending, set] = useState<{ input: Write; description: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const reauth = useReauth();
  const current = status.status === "ready" ? status.value : null;
  const policy = resource.status === "ready" ? resource.value : null;
  async function save() {
    if (!pending || busy) return;
    setBusy(true);
    const { input } = pending;
    try {
      if ("mode" in input) await reauth(() => changeWaf(input));
      else await reauth(() => editPolicy(input));
      toast.success(
        "mode" in input
          ? "模式已切換，等待流量確認"
          : current?.mode === "custom"
            ? "已儲存，等待入口載入"
            : "已儲存，切換到自訂後生效",
      );
    } catch (e) {
      if (!(e instanceof ReauthCancelled))
        toast.error(errorMessage(e, "無法更新，請確認最新設定後再試。"));
    } finally {
      setBusy(false);
      set(null);
      reload();
      refresh();
    }
  }
  const dialog = (
    <ConfirmDialog
      open={!!pending}
      busy={busy}
      onOpenChange={(open) => {
        if (!open && !busy) set(null);
      }}
      title="確認變更防護？"
      description={pending?.description ?? ""}
      confirmLabel="確認變更"
      destructive
      onConfirm={() => void save()}
    />
  );
  return {
    current,
    policy,
    dialog,
    set,
    retry: () => {
      refresh();
      reload();
    },
    failed: resource.status === "error" || status.status === "error",
  };
}

export function WafPolicy({ panel, go }: { panel: string; go: (q: string) => void }) {
  const { current, policy, dialog, set, failed, retry } = usePolicyWrite();
  const now = useNow();
  if (!current)
    return (
      <PageState
        status={failed ? "error" : "loading"}
        message="無法讀取入口狀態"
        onRetry={retry}
        skeleton={<ListSkeleton variant="two-line" rows={4} />}
      />
    );
  const custom = current.mode === "custom";
  const notes: Record<Mode, string> = {
    monitor: "全部放行，保留命中紀錄",
    protect: "攔截已知漏洞，其餘觀察",
    custom: "套用規則群組和白名單",
  };
  const scope = custom ? "儲存後全站生效" : "目前為" + modes[current.mode] + "，切換到自訂後生效";
  const active = policy?.exceptions.filter((x) => !x.until || x.until * 1000 > now).length ?? 0;
  const fallback = (
    <ActionRow label={failed ? "無法讀取自訂設定，重試" : "正在讀取自訂設定"} onClick={retry} />
  );
  return (
    <>
      {panel === "policy" ? (
        <>
          <Section caption="入口模式" footer="只攔截當次請求，不封鎖來源 IP。">
            {(Object.keys(modes) as Mode[]).map((mode) => (
              <ChoiceRow
                key={mode}
                label={modes[mode]}
                detail={notes[mode]}
                selected={mode === current.mode}
                disabled={mode === "custom" && !policy?.ready}
                onSelect={() => {
                  if (mode !== current.mode)
                    set({
                      input: { mode, revision: current.revision },
                      description:
                        "所有網站改為「" +
                        modes[mode] +
                        "」。" +
                        notes[mode] +
                        "。" +
                        (mode === "custom" && policy
                          ? "攔截群組：" +
                            (policy.block.map((g) => groups[g][0]).join("、") || "無") +
                            "。白名單 " +
                            active +
                            " 筆。"
                          : ""),
                    });
                }}
              />
            ))}
          </Section>
          <Section caption="自訂設定" footer={scope}>
            {policy ? (
              <>
                <Row
                  icon={Shield}
                  label="規則群組"
                  value={policy.block.length + " / " + keys.length + " 攔截"}
                  onClick={() => go("panel=groups")}
                />
                <Row
                  icon={ShieldCheck}
                  label="白名單"
                  value={active + " 筆"}
                  onClick={() => go("panel=exceptions")}
                />
                <ValueRow
                  label="設定同步"
                  value={policy.ready ? "入口已載入" : "等待入口載入"}
                  tone={policy.ready ? "good" : "warn"}
                />
              </>
            ) : (
              fallback
            )}
          </Section>
          <Section caption="入口狀態">
            <ValueRow
              label="最近一分鐘"
              value={
                current.engine === false
                  ? "引擎離線"
                  : current.observed
                    ? modes[current.observed]
                    : "等待流量確認"
              }
              tone={current.engine === false ? "bad" : "default"}
            />
            <Row
              icon={ListFilter}
              label="規則與趨勢"
              href="https://grafana.infra.hsulab.net/d/hsulab-waf"
            />
            {current.mode !== "monitor" && (
              <Row label="測試封鎖頁" href="https://hsulab.net/__hsulab/waf-check" />
            )}
            <Row label="登入防護與解除限制" href="/admin/system/sign-in" />
          </Section>
        </>
      ) : !policy ? (
        <Section>{fallback}</Section>
      ) : panel === "groups" ? (
        <GroupEditor
          key={policy.revision}
          policy={policy}
          scope={scope}
          save={(block) =>
            set({
              input: { op: "groups", block, revision: policy.revision },
              description:
                scope +
                "。攔截：" +
                (block.map((g) => groups[g][0]).join("、") || "無") +
                "。其餘僅觀察。請先確認正常查詢不會被誤擋。",
            })
          }
        />
      ) : (
        <Section
          caption={"白名單 · " + active + " 筆有效"}
          footer="從請求明細點選命中規則即可新增。只在自訂模式生效。"
        >
          {!policy.exceptions.length && <ValueRow label="例外" value="尚未新增" />}
          {policy.exceptions.map((x, index) => (
            <Row
              key={index}
              label={
                <span className="break-all">
                  {x.method} {x.site}
                  {x.path}
                </span>
              }
              detail={
                <span className="break-all">
                  {x.rule} · {x.action === "skip" ? "略過紀錄" : "只觀察"} ·{" "}
                  {!x.until
                    ? "永久"
                    : x.until * 1000 <= now
                      ? "已到期"
                      : new Date(x.until * 1000).toLocaleString("zh-TW") + " 到期"}
                </span>
              }
              value="移除"
              onClick={() =>
                set({
                  input: { op: "revoke", index, revision: policy.revision },
                  description:
                    "移除 " +
                    x.method +
                    " " +
                    x.site +
                    x.path +
                    " 的 " +
                    x.rule +
                    " 例外，恢復群組判定。",
                })
              }
            />
          ))}
        </Section>
      )}
      {dialog}
    </>
  );
}
function GroupEditor({
  policy,
  scope,
  save,
}: {
  policy: Policy;
  scope: string;
  save: (groups: Group[]) => void;
}) {
  const [block, set] = useState(policy.block);
  const history = useInfiniteQuery({
    queryKey: ["admin", "waf-impact", policy.revision],
    initialPageParam: "",
    enabled: false,
    gcTime: 0,
    retry: false,
    queryFn: async ({ pageParam, signal }) => {
      let before = pageParam;
      const items = [];
      for (let i = 0; i < 10; i++) {
        const page = await loadEvents(before ? "before=" + before : "", signal);
        items.push(...page.items);
        before = olderCursor(page.items) ?? "";
        if (!before) break;
      }
      return { items, before };
    },
    getNextPageParam: (page) => page.before || undefined,
  });
  const hits = requests(history.data?.pages.flatMap((page) => page.items) ?? []);
  const preview = impact(hits, block, policy.exceptions, Math.floor(useNow() / 1000));
  const changed = keys.some((g) => block.includes(g) !== policy.block.includes(g));
  return (
    <>
      <Section
        caption="歷史試算"
        footer="只計已載入的命中，未記錄的流量無法試算。請核對誤判，試算不會修改入口。"
      >
        <ActionRow
          label="試算強化方案"
          detail="加入已知漏洞、SQL 注入、XSS 和命令執行"
          detailLines={2}
          disabled={history.isFetching}
          onClick={() => {
            set([...new Set<Group>([...block, "patch", "sql", "xss", "code"])]);
            if (!history.data) void history.refetch();
          }}
        />
        {history.data && (
          <>
            <ValueRow
              label={`已比對 ${hits.length} 筆請求`}
              value={`新增攔截 ${preview.count} 筆`}
            />
            {preview.review > 0 && (
              <ValueRow
                label="優先核對誤判"
                detail="Grafana 查詢或 PVE 虛擬機操作"
                tone="warn"
                value={preview.review + " 筆"}
              />
            )}
            {preview.released > 0 && (
              <ValueRow label="原攔截可能放行" tone="bad" value={preview.released + " 筆"} />
            )}
            {preview.sites.slice(0, 10).map(([name, n]) => (
              <ValueRow
                key={name}
                label={<span className="break-all">{name}</span>}
                value={n + " 筆"}
              />
            ))}
            {preview.sites.length > 10 && (
              <ValueRow label="其餘命中組合" value={String(preview.sites.length - 10)} />
            )}
          </>
        )}
        {history.isError && <ValueRow label="試算資料載入失敗" tone="bad" />}
        {(!history.data || history.hasNextPage) && (
          <ActionRow
            label={history.data ? "再比對前 500 筆命中" : "試算目前選擇"}
            busy={history.isFetching}
            onClick={() => void history.fetchNextPage()}
          />
        )}
      </Section>
      <Section caption="攔截群組" footer="開啟會攔截，關閉只觀察。未分類規則只觀察。">
        {keys.map((g) => (
          <ToggleRow
            key={g}
            label={groups[g][0]}
            detail={groups[g][1]}
            checked={block.includes(g)}
            onChange={(on) => set((prev) => (on ? [...prev, g] : prev.filter((x) => x !== g)))}
          />
        ))}
      </Section>
      <Section footer={scope}>
        <ActionRow label="儲存變更" disabled={!changed} onClick={() => save(block)} />
        <ActionRow label="套用標準群組" onClick={() => set(["patch"])} />
      </Section>
    </>
  );
}

export function ExceptionEditor({
  event,
  rule,
  site,
  path,
  method,
}: {
  event: string;
  rule: string;
  site: string;
  path: string;
  method: string;
}) {
  const { policy, current, set, dialog, failed, retry } = usePolicyWrite();
  const [skip, toggle] = useState(false);
  const [permanent, keep] = useState(false);
  const target = method + " " + site + path;
  return (
    <>
      <Section
        caption="加入白名單"
        footer="完全符合網站、方法、路徑及這條規則才適用。所有來源及查詢參數皆適用。"
      >
        <p className="px-4 py-3 font-mono text-xs break-all">{target}</p>
        <ToggleRow
          label="略過紀錄"
          detail={skip ? "放行且不列入網站事件" : "只觀察，保留事件"}
          checked={skip}
          onChange={toggle}
        />
        <ToggleRow
          label="永久有效"
          detail={permanent ? "直到手動撤銷" : "24 小時後失效"}
          checked={permanent}
          onChange={keep}
        />
        {failed ? (
          <ActionRow label="重新讀取設定" onClick={retry} />
        ) : (
          <ActionRow
            label="新增或取代例外"
            disabled={!policy || !current}
            onClick={() => {
              if (policy)
                set({
                  input: {
                    revision: policy.revision,
                    op: "add",
                    event,
                    rule,
                    action: skip ? "skip" : "observe",
                    permanent,
                  },
                  description:
                    target +
                    " 的 " +
                    rule +
                    " 將" +
                    (skip ? "略過紀錄" : "只觀察") +
                    "，" +
                    (permanent ? "永久有效" : "有效 24 小時") +
                    "。其他規則仍可攔截。" +
                    (current?.mode === "custom" ? "同步後生效。" : "需切換至自訂模式。"),
                });
            }}
          />
        )}
      </Section>
      {dialog}
    </>
  );
}
