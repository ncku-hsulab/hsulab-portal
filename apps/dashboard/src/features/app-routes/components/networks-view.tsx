import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { Network, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import {
  ActionRow,
  FieldRow,
  insetControl,
  RowButton,
  Section,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  addUpstreamNetwork,
  deleteUpstreamNetwork,
  upstreamNetworkDeletion,
  type AppRoutesOverview,
  type NetworkDeletion,
  type UpstreamNetwork,
} from "../client";
import { routeErrorMessage } from "./shared";
import { ValueText } from "@ncku-hsulab/ui/value-text";

/**
 * 管理主控台 › 系統設定 › 網段: the approved public/private networks routes may point into. The
 * list is the page; adding one opens a short sheet, removing one shows what stops being served.
 */
export function NetworksPage({ data, reload }: { data: AppRoutesOverview; reload: () => void }) {
  const [adding, setAdding] = useState(false);
  const [cidr, setCidr] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<{
    network: UpstreamNetwork;
    /** Null while it is being read. */
    preview: NetworkDeletion | null;
  } | null>(null);
  // While a network is being added or one removal is under way, other 移除 take no press at
  // once and grey out only past 300 ms.
  const slow = useDelayedPending(busy || removing !== null);

  function openAdd(next: boolean) {
    if (next) {
      setCidr("");
      setLabel("");
      setError("");
    }
    setAdding(next);
  }

  async function add() {
    setBusy(true);
    setError("");
    try {
      const network = await addUpstreamNetwork(cidr, label);
      toast.success(`已新增 ${network.cidr}`);
      setAdding(false);
      reload();
    } catch (failure) {
      setError(routeErrorMessage(failure, "暫時無法新增這個網段。"));
    } finally {
      setBusy(false);
    }
  }

  /** Reads what removing it changes first; the review lists those routes. */
  async function review(network: UpstreamNetwork) {
    if (busy || removing) return;
    setRemoving({ network, preview: null });
    try {
      const preview = await upstreamNetworkDeletion(network.id);
      setRemoving((current) =>
        current?.network.id === network.id ? { network, preview } : current,
      );
    } catch (failure) {
      setRemoving(null);
      toast.error(routeErrorMessage(failure, "暫時無法讀取這個網段的影響範圍。"));
    }
  }

  async function remove(): Promise<boolean> {
    if (!removing) return false;
    try {
      await deleteUpstreamNetwork(removing.network.id);
      toast.success(`已移除 ${removing.network.cidr}`);
      reload();
      return true;
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法移除網段。"));
      return false;
    }
  }

  return (
    <>
      <Section
        caption="可轉送網段"
        info={
          data.allowAnyUpstream
            ? "目前可直接指定 IPv4／IPv6，不需登錄網段，這些網段可以移除。本機、metadata、Kubernetes API、控制節點、入口 VIP 與封鎖位址仍禁止。"
            : "直接連線只能連到這些網段內的 IP（公網或私網 IPv4／IPv6）。本機、叢集內部、metadata 與封鎖的位址永遠不允許。"
        }
        footer={data.allowAnyUpstream ? "目前不限制目的地。" : undefined}
      >
        {data.networks.map((network) => (
          <ValueRow
            key={network.id}
            icon={Network}
            label={
              <ValueText truncate="middle" mono>
                {network.cidr}
              </ValueText>
            }
            detail={`${network.label} · ${network.routes ? `${network.routes} 個自架服務` : "未使用"}`}
            trailing={
              <RowButton
                destructive
                label={`移除 ${network.cidr}`}
                busy={removing?.network.id === network.id && !removing.preview}
                disabled={slow && removing?.network.id !== network.id}
                onClick={() => void review(network)}
              >
                移除
              </RowButton>
            }
          />
        ))}
        <ActionRow icon={Plus} label="新增網段" onClick={() => openAdd(true)} />
      </Section>

      <EditSheet
        open={adding}
        onOpenChange={openAdd}
        title="新增網段"
        info="公網或私網 IPv4／IPv6 CIDR，網段位址不可帶主機位元。"
        submitLabel="新增"
        busy={busy}
        disabled={!cidr || !label.trim()}
        error={error}
        onSubmit={() => void add()}
      >
        <Section label="網段" footer="例如 10.70.0.0/16、2001:db8::/32。">
          <FieldRow id="network-cidr" label="CIDR">
            <input
              id="network-cidr"
              value={cidr}
              onChange={(event) => {
                setCidr(event.target.value.trim());
                setError("");
              }}
              spellCheck={false}
              autoCapitalize="off"
              inputMode="text"
              placeholder="10.70.0.0/16"
              className={cn(insetControl, "font-mono")}
            />
          </FieldRow>
          <FieldRow id="network-label" label="說明">
            <input
              id="network-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              maxLength={80}
              placeholder="實驗室伺服器"
              className={insetControl}
            />
          </FieldRow>
        </Section>
      </EditSheet>

      {removing?.preview && (
        <NetworkDeletionReview
          preview={removing.preview}
          onOpenChange={(next) => !next && setRemoving(null)}
          onDelete={remove}
        />
      )}
    </>
  );
}

/**
 * Removing a network is never blocked. Routes only it covered stay saved but the gateway stops
 * serving them (their status says 目的地不在核准網段) until a network covers them again; machine
 * routes it gave a direct path keep working through the tunnel. When routes stop being served,
 * the deletion takes the hold step too.
 */
export function networkDeletionLines({ network, unserved, relayed }: NetworkDeletion) {
  return {
    removed: [
      `網段 ${network.cidr}（${network.label}）`,
      ...unserved.map((route) => `${route.hostname}：閘道停止提供（設定保留）`),
    ],
    kept: [
      ...relayed.map((route) => `${route.hostname}：改經中繼，照常運作`),
      unserved.length
        ? "暫停的自架服務標示「目的地不在核准網段」，補上網段後恢復"
        : "沒有自架服務只靠這個網段，全部照常運作",
    ],
    hold: unserved.length > 0,
    summary: `${network.cidr} 會移除，${unserved.length}\u00a0個自架服務會停止提供。`,
  };
}

function NetworkDeletionReview({
  preview,
  onOpenChange,
  onDelete,
}: {
  preview: NetworkDeletion;
  onOpenChange: (open: boolean) => void;
  onDelete: () => Promise<boolean>;
}) {
  const lines = networkDeletionLines(preview);
  return (
    <DeletionReview
      open
      onOpenChange={onOpenChange}
      title={`移除 ${preview.network.cidr}？`}
      removed={lines.removed}
      kept={lines.kept}
      hold={lines.hold}
      summary={lines.summary}
      confirmLabel="移除網段"
      onDelete={onDelete}
    />
  );
}
