import { Network, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  addUpstreamNetwork,
  deleteUpstreamNetwork,
  type AppRoutesOverview,
  type UpstreamNetwork,
} from "../client";
import { Group, routeErrorMessage, SaveBar, SubHeader } from "./shared";

/** The private networks routes may point into; an approval is needed before any route. */
export function NetworksView({
  data,
  back,
  reload,
}: {
  data: AppRoutesOverview;
  back: () => void;
  reload: () => void;
}) {
  const [cidr, setCidr] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<UpstreamNetwork | null>(null);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const network = await addUpstreamNetwork(cidr, label);
      toast.success(`已核准 ${network.cidr}。`);
      setCidr("");
      setLabel("");
      reload();
    } catch (failure) {
      setError(routeErrorMessage(failure, "暫時無法核准這個網段。"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      await deleteUpstreamNetwork(removing.id);
      toast.success(`已移除 ${removing.cidr}。`);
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
      <SubHeader
        back="應用路由"
        onBack={back}
        title="核准的目的網段"
        info="路由只能轉送到這些私有網段內的 IP。本機、叢集內部、metadata 與營運者封鎖的位址永遠不允許。"
      />
      <Group title={`已核准 · ${data.networks.length}`}>
        {data.networks.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            尚未核准
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {data.networks.map((network) => (
              <li key={network.id} className="flex min-h-16 items-center gap-3.5 px-4 py-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                  <Network className="size-[18px]" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[15px]">{network.cidr}</span>
                  <span className="block truncate text-[13px] text-muted-foreground">
                    {network.label} · {network.routes ? `${network.routes} 條路由` : "未使用"}
                  </span>
                </span>
                <Button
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
      </Group>

      <form onSubmit={(event) => void add(event)}>
        <Group
          title="核准新網段"
          info="只接受私有網段：10/8、172.16/12、192.168/16、100.64/10、fc00::/7。"
        >
          <div className="grid gap-4 rounded-2xl border border-border bg-card p-4">
            <div className="grid gap-2">
              <Label htmlFor="network-cidr" className="text-[13px] text-muted-foreground">
                網段（CIDR）
              </Label>
              <Input
                id="network-cidr"
                value={cidr}
                onChange={(event) => setCidr(event.target.value.trim())}
                required
                spellCheck={false}
                autoCapitalize="off"
                inputMode="decimal"
                placeholder="10.70.0.0/16"
                className="h-12 rounded-xl font-mono text-[15px]"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="network-label" className="text-[13px] text-muted-foreground">
                說明
              </Label>
              <Input
                id="network-label"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                required
                maxLength={80}
                placeholder="例如：實驗室伺服器"
                className="h-12 rounded-xl text-[15px]"
              />
            </div>
          </div>
        </Group>
        <SaveBar label="核准網段" busy={busy} disabled={!cidr || !label.trim()} error={error} />
      </form>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        destructive
        busy={busy}
        title={`移除 ${removing?.cidr ?? "網段"}？`}
        description="之後不能再新增指向它的路由。"
        confirmLabel="移除"
        onConfirm={() => void remove()}
      />
    </>
  );
}
