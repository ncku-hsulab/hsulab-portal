import { useState } from "react";
import { Section, ValueRow } from "@/components/list";
import { Button } from "@/components/ui/button";
import { bytesText } from "@/features/operations/status/model";
import { EmptyState, Notice } from "@/components/page-layout";
import { listMachines } from "../api/client";
import { useConnect } from "../lib/query";
import { RequestSheet } from "../requests/request-sheet";
import type { MachineProps } from "./machine-screen";
import { needsPin, PortalKeyPinBanner } from "./portal-key-pin";
import { effectivePolicy, reductionLabel } from "./reductions";
import { AddressRow } from "./addresses";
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

  const inventory = machine.inventory;
  const gpus = inventory?.gpus ?? [];
  const reductions = role.manage ? effectivePolicy(machine).reductions : [];
  const system = [machine.os, machine.arch].filter(Boolean).join(" · ");

  return (
    <>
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
        <Section caption="資訊">
          {inventory?.cpu?.model && (
            <ValueRow
              label="處理器"
              value={`${inventory.cpu.model}${inventory.cpu.cores ? ` · ${inventory.cpu.cores} 核` : ""}`}
            />
          )}
          {inventory?.memoryBytes ? (
            <ValueRow label="記憶體" value={bytesText(inventory.memoryBytes)} />
          ) : null}
          {gpus.length > 0 && <ValueRow label="GPU" value={gpuSummary(gpus)} />}
          {machine.addresses.length > 0 && <AddressRow addresses={machine.addresses} />}
          {machine.hostname && <ValueRow label="主機名稱" value={machine.hostname} mono />}
          {system && <ValueRow label="系統" value={system} />}
          {machine.daemonVersion && <ValueRow label="hsulabd" value={machine.daemonVersion} mono />}
        </Section>
      )}
    </>
  );
}

/** 「2 × RTX 4090 24 GiB」, or each name when they differ. */
export function gpuSummary(gpus: { name?: string | null; memoryBytes?: number | null }[]) {
  const label = (gpu: (typeof gpus)[number]) =>
    `${gpu.name ?? "GPU"}${gpu.memoryBytes ? ` ${bytesText(gpu.memoryBytes)}` : ""}`;
  const labels = gpus.map(label);
  return new Set(labels).size === 1 && labels.length > 1
    ? `${labels.length} × ${labels[0]}`
    : labels.join("、");
}
