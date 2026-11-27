import { Network, Plus, Trash2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  addUpstreamNetwork,
  deleteUpstreamNetwork,
  type AppRoutesOverview,
  type UpstreamNetwork,
} from "../client";
import { routeErrorMessage } from "./shared";

/**
 * The approved public/private networks routes may point into. A setting made once, so it lives in a sheet
 * off the route list rather than on it; adding one is a step you open, not a form left open.
 */
export function NetworksSheet({
  data,
  open,
  onOpenChange,
  reload,
}: {
  data: AppRoutesOverview;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reload: () => void;
}) {
  const reduced = useReducedMotion();
  const [adding, setAdding] = useState(false);
  const [cidr, setCidr] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<UpstreamNetwork | null>(null);

  function close(next: boolean) {
    if (!next) {
      setAdding(false);
      setCidr("");
      setLabel("");
      setError("");
    }
    onOpenChange(next);
  }

  async function add() {
    setBusy(true);
    setError("");
    try {
      const network = await addUpstreamNetwork(cidr, label);
      toast.success(`已新增 ${network.cidr}`);
      setCidr("");
      setLabel("");
      setAdding(false);
      reload();
    } catch (failure) {
      setError(routeErrorMessage(failure, "暫時無法新增這個網段。"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      await deleteUpstreamNetwork(removing.id);
      toast.success(`已移除 ${removing.cidr}`);
      reload();
    } catch (failure) {
      toast.error(routeErrorMessage(failure, "暫時無法移除網段。"));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  return (
    <>
      <EditSheet
        open={open}
        onOpenChange={close}
        title="可轉送網段"
        info={
          data.allowAnyUpstream
            ? "目前可直接指定 IPv4／IPv6，包含一般 Pod／Service IP，不需登錄網段；這份舊模式清單不限制目前目的地。本機、metadata、Kubernetes API、控制節點、入口 VIP、本代理與管理員封鎖位址仍禁止。"
            : "路由只能轉送到已核准網段內的 IP，可使用公網或私網的 IPv4／IPv6。本機、叢集內部、metadata 與營運者封鎖的位址永遠不允許。"
        }
        submitLabel={adding ? "新增網段" : undefined}
        busy={busy}
        disabled={!cidr || !label.trim()}
        error={error}
        onSubmit={() => void add()}
        footer={
          adding ? undefined : (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="ghost"
                className="h-11 rounded-full"
                onClick={() => close(false)}
              >
                完成
              </Button>
            </div>
          )
        }
      >
        {data.networks.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            {data.allowAnyUpstream
              ? "目前不需預先登錄網段，可直接建立 IP 路由。"
              : "尚未設定，新增後才能建立路由"}
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {data.networks.map((network) => (
              <li key={network.id} className="flex min-h-16 items-center gap-3.5 px-4 py-3">
                <Network className="size-[18px] shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[15px]">{network.cidr}</span>
                  <span className="block truncate text-[13px] text-muted-foreground">
                    {network.label} · {network.routes ? `${network.routes} 條路由` : "未使用"}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 rounded-full text-muted-foreground hover:text-destructive"
                  aria-label={
                    network.routes
                      ? `${network.cidr} 仍有路由使用，無法移除`
                      : `移除 ${network.cidr}`
                  }
                  disabled={network.routes > 0}
                  onClick={() => setRemoving(network)}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}

        <AnimatePresence initial={false} mode="wait">
          {adding ? (
            <motion.div
              key="form"
              initial={reduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-5 grid gap-4"
            >
              <div className="grid gap-2">
                <Label htmlFor="network-cidr" className="text-[13px] text-muted-foreground">
                  網段（CIDR）
                </Label>
                <Input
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
                  className="h-12 rounded-xl bg-card font-mono text-[15px]"
                />
                <p className="text-[12px] text-muted-foreground">
                  支援公網與私網 IPv4／IPv6 CIDR，例如
                  140.116.0.0/16、10.70.0.0/16、2001:db8::/32；網段位址不可帶主機位元。
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="network-label" className="text-[13px] text-muted-foreground">
                  說明
                </Label>
                <Input
                  id="network-label"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  maxLength={80}
                  placeholder="例如：實驗室伺服器"
                  className="h-12 rounded-xl bg-card text-[15px]"
                />
              </div>
            </motion.div>
          ) : (
            <motion.button
              key="add"
              type="button"
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setAdding(true)}
              className="mt-3 flex min-h-12 w-full items-center gap-2.5 rounded-2xl px-4 text-[15px] font-medium text-primary hover:bg-muted/60"
            >
              <Plus className="size-4" aria-hidden />
              新增網段
            </motion.button>
          )}
        </AnimatePresence>
      </EditSheet>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        destructive
        busy={busy}
        title={`移除 ${removing?.cidr ?? "網段"}？`}
        description="之後不能再新增指向它的路由。"
        confirmLabel="移除網段"
        onConfirm={() => void remove()}
      />
    </>
  );
}
