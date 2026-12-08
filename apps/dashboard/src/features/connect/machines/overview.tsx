import { useEffect, useState } from "react";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { Button } from "@ncku-hsulab/ui/button";
import { EmptyState, Notice } from "@ncku-hsulab/ui/page-layout";
import { listMachines } from "../api/client";
import { CliLeftovers } from "../handover/cli-leftovers";
import { HandoverStatus } from "../handover/handover-status";
import { useConnect } from "../lib/query";
import { RequestSheet } from "../requests/request-sheet";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { needsPin, PortalKeyPinBanner } from "./portal-key-pin";
import { effectivePolicy, reductionLabel } from "./reductions";
import { AddressRow } from "./addresses";
import { Columns } from "../lib/ui";
import { UsagePanel, UsageRange, type Range } from "./usage";
import { useLiveSamples } from "../api/live";
import { SpecSection } from "./hardware";

/**
 * 概覽 (proposal §2.2): how the machine is doing and what it is. The sub-pages' states are in the
 * split view's list (wide) or the 管理 group under this page (phones), never repeated here.
 */
export function OverviewPage({ machine, access, viewer, reload }: MachineProps) {
  const [requesting, setRequesting] = useState(false);
  // The range and the live stream belong to the page: the title row holds the control, the panel
  // draws. Gated like the panel itself, so a viewer with no access opens no stream.
  const [range, setRange] = useState<Range>(machine.online ? "live" : "24h");
  const canSee = access.can("reduce") || access.grantee;
  const live = useLiveSamples(machine.id, canSee && range === "live" && machine.online);
  // The old 硬體 address (…/hardware) is 規格 on this page: show that address, and scroll to it.
  useEffect(() => {
    if (!/\/hardware\/?$/.test(window.location.pathname)) return;
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname.replace(/\/hardware\/?$/, "") + "#specs",
    );
    document.getElementById("specs")?.scrollIntoView({ block: "start" });
  }, []);
  // The re-pin applies to all of this person's affected machines, so the banner lists them.
  const pinNeeded = access.can("sign") && machine.needsPortalKeyRepin === true;
  const [machines] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal), {
    enabled: pinNeeded,
  });
  const affected = machines.status === "ready" ? needsPin(machines.value.items, viewer) : [];

  // D3: a lab machine the viewer has no access to shows only its name and 請求存取.
  if (!access.can("reduce") && !access.grantee)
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

  const reductions = access.can("reduce") ? effectivePolicy(machine).reductions : [];
  const system = [machine.os, machine.arch].filter(Boolean).join(" · ");

  return (
    <>
      <MachineHeader
        title="概覽"
        actions={
          machine.online ? <UsageRange range={range} onChange={setRange} live={live} /> : undefined
        }
      />
      {pinNeeded && (
        <PortalKeyPinBanner machines={affected.length ? affected : [machine]} className="mb-5" />
      )}
      {!machine.relayHealthy && (
        <Notice tone="warning" className="mb-5">
          暫時收不到機器回報，狀態可能不是最新的。
        </Notice>
      )}
      <HandoverStatus machine={machine} access={access} reload={reload} />
      {reductions.length > 0 && (
        <Notice className="mb-5">
          {`已生效、尚未簽入：${[...new Set(reductions.map(reductionLabel))].join("、")}。${access.can("sign") ? "下次簽署時一併寫入。" : "擁有者下次簽署時一併寫入。"}`}
        </Notice>
      )}
      <UsagePanel machine={machine} range={range} live={live} />
      <CliLeftovers machine={machine} viewerId={viewer.id} />
      {/* Owners, signers and administrators see the details (rev. 4); grantees see usage. */}
      {access.can("reduce") && (
        <>
          <Columns>
            {(machine.addresses.length > 0 || machine.hostname) && (
              <Section caption="主機">
                {machine.hostname && <ValueRow label="主機名稱" value={machine.hostname} mono />}
                {machine.addresses.length > 0 && <AddressRow addresses={machine.addresses} />}
              </Section>
            )}
            {system && (
              <Section caption="軟體">
                <ValueRow label="系統" value={system} />
              </Section>
            )}
          </Columns>
          <div id="specs">
            <SpecSection machine={machine} />
          </div>
        </>
      )}
    </>
  );
}
