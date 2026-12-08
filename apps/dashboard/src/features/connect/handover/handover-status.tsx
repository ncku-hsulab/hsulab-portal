import { useState } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { cancelAuthority, submitAuthority } from "../api/authority";
import type { AuthorityChange, MachineDetail } from "../api/types";
import type { Access } from "../machines/capabilities";
import { useConnectRefresh } from "../lib/query";
import { SigningSheet } from "../signing/signing-sheet";
import { handoverFailure, targetLabel } from "./document";
import { completePreparer } from "./prepare";

/**
 * The open change of authority, on the machine's overview (PROTOCOL.md 12.1b). Only viewers with
 * the handover capability see it; the server states the change and what it waits for.
 */
export function HandoverStatus({
  machine,
  access,
  reload,
}: {
  machine: MachineDetail;
  access: Access;
  reload: () => void;
}) {
  const change = machine.pendingAuthorityChange;
  const refresh = useConnectRefresh();
  const [signing, setSigning] = useState<AuthorityChange | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!change || !access.can("handover")) return null;

  const who = targetLabel(change);
  async function cancel() {
    if (!change || busy) return;
    setBusy(true);
    setError("");
    try {
      await cancelAuthority(machine.id, change.id);
      refresh();
      reload();
    } catch (failure) {
      setError(handoverFailure(failure, "暫時無法取消移交。"));
    } finally {
      setBusy(false);
    }
  }
  const cancelButton = (
    <Button variant="ghost" size="sm" onClick={cancel} disabled={busy}>
      取消移交
    </Button>
  );

  // The machine's head moved after the offer: nothing can be accepted or signed any more.
  if (change.stale)
    return (
      <>
        <Notice tone="warning" action={cancelButton}>
          機器的設定已變更，這次移交已失效。取消後可以重新移交。
        </Notice>
        {error && <Notice tone="error">{error}</Notice>}
      </>
    );

  if (change.status === "PENDING_ACCEPTANCE")
    return (
      <>
        <Notice tone="info" action={cancelButton}>
          等待 {who} 接受
        </Notice>
        {error && <Notice tone="error">{error}</Notice>}
      </>
    );

  if (change.status === "PENDING_SIGNATURE")
    return (
      <>
        <Notice
          tone="info"
          action={
            <span className="flex items-center gap-2">
              <Button size="sm" onClick={() => setSigning(change)}>
                完成移交
              </Button>
              {cancelButton}
            </span>
          }
        >
          {change.target.type === "lab" ? "等待你用 Passkey 簽署" : `${who} 已接受，等待你簽署`}
        </Notice>
        {error && <Notice tone="error">{error}</Notice>}
        <SigningSheet
          open={signing !== null}
          onOpenChange={(open) => !open && setSigning(null)}
          title="完成移交"
          machine={machine.name}
          link="設定"
          doneTitle="已完成移交"
          prepare={() => completePreparer(machine.name, change)}
          submit={(envelope) => submitAuthority(machine.id, change.id, envelope)}
          onDone={() => {
            refresh();
            reload();
          }}
        />
      </>
    );

  return null;
}
