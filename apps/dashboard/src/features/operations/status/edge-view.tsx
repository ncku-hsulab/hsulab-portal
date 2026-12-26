import { WafEvents } from "./waf-events";
import { useState } from "react";
import { toast } from "sonner";
import { ActionRow, Row, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { loadNetwork, loadWaf, changeWaf } from "./client";
import { IncidentList } from "./incidents-view";

export function NetworkView() {
  const [resource, reload] = useResource(loadNetwork, ["status", "network"], true, false, 60000);
  if (resource.status !== "ready")
    return (
      <PageState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="two-line" rows={3} />}
      />
    );
  const { state, incidents } = resource.value;
  return (
    <>
      <Section
        caption="外網"
        info="由實驗室閘道對外檢查。至少三個不同目標的連線成功率同時低於一半，才會將該時段的對外探測失敗從服務統計排除。無法據此判定是學校或電信商故障。"
      >
        <ValueRow
          label="對外連線"
          value={{ up: "正常", down: "異常", unknown: "無法確認" }[state]}
          tone={state === "down" ? "bad" : "default"}
        />
        <ValueRow
          label="近 30 天異常"
          value={state === "unknown" && !incidents.length ? "—" : incidents.length + " 次"}
        />
      </Section>
      <IncidentList incidents={incidents} />
    </>
  );
}
const labels = { protect: "分級封鎖", monitor: "僅偵測" };
const count = (value: number | null) => (value === null ? "—" : Math.round(value).toLocaleString());
export function WafView() {
  const [resource, reload] = useResource(loadWaf, ["admin", "status", "waf"], true, false, 30000);
  const [pending, setPending] = useState<Parameters<typeof changeWaf>[0] | null>(null);
  const [busy, setBusy] = useState(false);
  const reauth = useReauth();
  async function save() {
    if (!pending || busy) return;
    setBusy(true);
    try {
      await reauth(() => changeWaf(pending));
      toast.success("政策已更新，等待入口流量確認");
    } catch (e) {
      if (!(e instanceof ReauthCancelled)) toast.error(errorMessage(e, "無法更新防護政策。"));
    } finally {
      setBusy(false);
      setPending(null);
      reload();
    }
  }
  if (resource.status !== "ready")
    return (
      <PageState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="two-line" rows={4} />}
      />
    );
  const waf = resource.value;
  const next = waf.mode === "monitor" ? "protect" : "monitor";
  return (
    <>
      <Section
        caption="防護政策"
        info="分級封鎖只攔截已知漏洞與敏感檔案探測。一般可疑查詢只記錄。切換後持續生效，直到管理員再次變更。"
      >
        <ValueRow label="設定" value={labels[waf.mode]} />
        <ValueRow
          label="最近一分鐘"
          value={
            waf.engine === false ? "引擎離線" : waf.observed ? labels[waf.observed] : "等待流量確認"
          }
          tone={waf.engine === false ? "bad" : "default"}
        />
        <ActionRow
          label={"改為" + labels[next]}
          onClick={() => setPending({ mode: next, revision: waf.revision })}
        />
      </Section>
      <Section caption="近一小時" footer="依監控取樣估算，攔截次數不含手動測試。">
        <ValueRow label="檢查請求" value={count(waf.checked)} />
        <ValueRow label="攔截請求" value={count(waf.blocked)} />
        <ValueRow label="封鎖測試" value={count(waf.tests)} />
      </Section>
      <Section
        caption="查驗"
        info="管理員可在 hsulab-infra 執行 uv run --locked python operations/waf/lookup.py 查驗碼，依時間核對事件。"
      >
        <Row label="查看規則與趨勢" href="https://grafana.infra.hsulab.net/d/hsulab-waf" />
        {waf.mode === "protect" && (
          <Row label="測試封鎖頁" href="https://hsulab.net/__hsulab/waf-check" />
        )}
      </Section>
      <Section
        caption="IP 封鎖"
        footer="WAF 只攔截當次請求，不會封鎖整個 IP。登入失敗的限制可在登入防護解除。"
      >
        <Row label="登入防護與解除限制" href="/admin/system/sign-in" />
      </Section>
      <WafEvents />
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setPending(null);
        }}
        busy={busy}
        title={"改為" + labels[pending?.mode ?? next] + "？"}
        description={
          pending?.mode === "monitor"
            ? "所有入口將停止攔截，直到管理員重新啟用。"
            : "所有入口將攔截已知漏洞與敏感檔案探測。"
        }
        confirmLabel="確認切換"
        destructive={pending?.mode === "monitor"}
        onConfirm={() => void save()}
      />
    </>
  );
}
