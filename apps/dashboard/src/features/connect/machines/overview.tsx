import { useState } from "react";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { Button } from "@ncku-hsulab/ui/button";
import { EmptyState, Notice } from "@ncku-hsulab/ui/page-layout";
import { listMachines } from "../api/client";
import { useConnect } from "../lib/query";
import { RequestSheet } from "../requests/request-sheet";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { needsPin, PortalKeyPinBanner } from "./portal-key-pin";
import { effectivePolicy, reductionLabel } from "./reductions";
import { AddressRow } from "./addresses";
import { Columns } from "../lib/ui";
import { UsagePanel } from "./usage";

/**
 * 概覽 (proposal §2.2): how the machine is doing and what it is. The sub-pages' states are in the
 * split view's list (wide) or the 管理 group under this page (phones), never repeated here.
 */
export function OverviewPage({ machine, role, viewer }: MachineProps) {
  const [requesting, setRequesting] = useState(false);
  // The re-pin applies to all of this person's affected machines, so the banner lists them.
  const pinNeeded = role.sign && machine.needsPortalKeyRepin === true;
  const [machines] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal), {
    enabled: pinNeeded,
  });
  const affected = machines.status === "ready" ? needsPin(machines.value.items, viewer) : [];

  // D3: a lab machine the viewer has no access to shows only its name and 請求存取.
  if (!role.manage && !role.grantee)
    return (
      <>
        <EmptyState
          title="你還沒有這台機器的存取權"
          info="核准後，存取到你選的時間自動結束。"
          action={
            <Button className="h-10 rounded-full" onClick={() => setRequesting(true)}>
              請求存取
            </Button>
          }
        />
        <RequestSheet machine={machine} open={requesting} onOpenChange={setRequesting} />
      </>
    );

  const reductions = role.manage ? effectivePolicy(machine).reductions : [];
  const system = [machine.os, machine.arch].filter(Boolean).join(" · ");

  return (
    <>
      <MachineHeader title="概覽" />
      {pinNeeded && (
        <PortalKeyPinBanner machines={affected.length ? affected : [machine]} className="mb-5" />
      )}
      {!machine.relayHealthy && (
        <Notice tone="warning" className="mb-5">
          暫時收不到機器回報，狀態可能不是最新的。
        </Notice>
      )}
      {reductions.length > 0 && (
        <Notice className="mb-5">
          {`已生效、尚未簽入：${[...new Set(reductions.map(reductionLabel))].join("、")}。${role.sign ? "下次簽署時一併寫入。" : "擁有者下次簽署時一併寫入。"}`}
        </Notice>
      )}
      <UsagePanel machine={machine} />
      {/* Owners, signers and administrators see the details (rev. 4); grantees see usage. */}
      {role.manage && (
        <Columns>
          {(machine.addresses.length > 0 || machine.hostname) && (
            <Section caption="主機">
              {machine.hostname && <ValueRow label="主機名稱" value={machine.hostname} mono />}
              {machine.addresses.length > 0 && <AddressRow addresses={machine.addresses} />}
            </Section>
          )}
          {(system || machine.daemonVersion) && (
            <Section caption="軟體">
              {system && <ValueRow label="系統" value={system} />}
              {machine.daemonVersion && (
                <ValueRow label="hsulabd" value={machine.daemonVersion} mono />
              )}
            </Section>
          )}
        </Columns>
      )}
    </>
  );
}
