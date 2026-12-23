import { useState } from "react";
import { uploadPolicy } from "../api/client";
import type { MachineDetail } from "../api/types";
import { useConnectRefresh } from "../lib/query";
import type { PolicyChange } from "../signing/document";
import { announceApplied } from "../signing/review";
import { SigningSheet } from "../signing/signing-sheet";
import { policyPreparer } from "../signing/use-signing";
import { namesFor } from "./machine-screen";

type Pending = { title: string; change: PolicyChange; signLabel?: string };

/**
 * One signed policy change without a form (a switch, a removal): the review and signature in
 * a sheet, then 「已生效」. Who may use the machine is `useSharing`, not this.
 */
export function usePolicySigner(machine: MachineDetail) {
  const [pending, setPending] = useState<Pending | null>(null);
  const refresh = useConnectRefresh();
  const sheet = (
    <SigningSheet
      open={pending !== null}
      onOpenChange={(open) => !open && setPending(null)}
      title={pending?.title ?? ""}
      machine={machine.name}
      link="設定"
      signLabel={pending?.signLabel}
      prepare={() => policyPreparer(machine.id, pending!.change, namesFor(machine))}
      submit={(envelope) => uploadPolicy(machine.id, envelope)}
      onDone={(applied) => {
        void refresh();
        announceApplied({ machine: machine.name, applied });
      }}
    />
  );
  return {
    sign: (title: string, change: PolicyChange, signLabel?: string) =>
      setPending({ title, change, signLabel }),
    sheet,
  };
}
