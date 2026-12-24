import { KeyRound } from "lucide-react";
import { useEffect } from "react";
import { ActionRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { Button } from "@ncku-hsulab/ui/button";
import { EmptyState, Notice } from "@ncku-hsulab/ui/page-layout";
import { CliLeftovers } from "../handover/cli-leftovers";
import { HandoverStatus } from "../handover/handover-status";
import { newDraft } from "../requests/draft";
import { useRequestSheet } from "../requests/request-sheet";
import { hasReported, JoinPending } from "../enroll/join-words";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { effectivePolicy, reductionLabel } from "./reductions";
import { canSignMesh } from "./mesh-read";
import { FirstAccessRow } from "./first-access";
import { MeshInfo } from "./mesh-info";
import { ReconfirmSection } from "./reconfirm";
import { MachineServices } from "../services/machine-services";
import { useMachineServices } from "../services/use-usable";
import { MemberAccess } from "./my-access";
import { AddressRow } from "./addresses";
import { UsagePanel } from "./usage";
import { SpecSection } from "./hardware";

/**
 * 概覽 (proposal §2.2): how the machine is doing and what it is. The sub-pages' states are in the
 * split view's list (wide) or the 管理 group under this page (phones), never repeated here.
 */
export function OverviewPage({ machine, access, viewer, reload, nav }: MachineProps) {
  const request = useRequestSheet((sent) => nav.go({ name: "request", id: sent.id }));
  const usable = useMachineServices(machine);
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

  // D3: a lab machine the viewer cannot open shows its name, the ports shared with them, and
  // 請求存取.
  if (!access.can("reduce") && !access.can("view_all"))
    return (
      <>
        {usable?.services.length ? (
          <>
            <MachineServices machine={usable} nav={nav} />
            <Section label="存取">
              <ActionRow
                icon={KeyRound}
                label="請求更多存取"
                onClick={() => request.ask(machine, newDraft(machine.permissions))}
              />
            </Section>
          </>
        ) : (
          <EmptyState
            title="你還沒有這台機器的存取權"
            action={
              <Button className="h-10 rounded-full" onClick={() => request.ask(machine)}>
                請求存取
              </Button>
            }
          />
        )}
        {request.sheet}
      </>
    );

  const reductions = access.can("reduce") ? effectivePolicy(machine).reductions : [];
  const system = [machine.os, machine.arch].filter(Boolean).join(" · ");

  return (
    <>
      <MachineHeader title="概覽" />
      {!machine.relayHealthy && (
        <Notice tone="warning" className="mb-5">
          暫時收不到機器回報，狀態可能不是最新的。
        </Notice>
      )}
      <ReconfirmSection machine={machine} />
      <HandoverStatus machine={machine} access={access} reload={reload} />
      {reductions.length > 0 && (
        <Notice className="mb-5">
          {`已送出：${[...new Set(reductions.map(reductionLabel))].join("、")}。${access.can("sign") ? "" : machine.kind === "LAB" ? "管理員" : "擁有者"}下次簽署時寫入設定。`}
        </Notice>
      )}
      {access.can("sign") && <JoinPending machine={machine} nav={nav} />}
      {!access.can("reduce") && (
        <MemberAccess machine={machine} viewer={viewer} ask={request.ask} />
      )}
      {usable && <MachineServices machine={usable} nav={nav} />}
      <div className="@container mb-6">
        <div className="grid items-start gap-6 @2xl:grid-cols-2 [&>section]:mb-0">
          {/* A machine that has not joined yet has one thing to do: 等待加入 above. */}
          {hasReported(machine) && (
            <MeshInfo
              key={machine.id}
              machineId={machine.id}
              nav={nav}
              confirm={
                access.can("sign") && canSignMesh(machine) && <FirstAccessRow machine={machine} />
              }
            />
          )}
          <Section caption="主機資訊">
            <ValueRow label="類型" value={machine.kind === "LAB" ? "實驗室機器" : "個人機器"} />
            {machine.kind !== "LAB" && !machine.mine && (
              <ValueRow
                label="分享者"
                value={machine.ownerUsername ?? machine.ownerName ?? "其他成員"}
              />
            )}
            {access.can("reduce") && (
              <>
                {machine.hostname && <ValueRow label="主機名稱" value={machine.hostname} mono />}
                {system && <ValueRow label="系統" value={system} />}
                {machine.addresses.length > 0 && <AddressRow addresses={machine.addresses} />}
              </>
            )}
          </Section>
        </div>
      </div>
      <UsagePanel key={machine.id} machine={machine} />
      <CliLeftovers machine={machine} viewerId={viewer.id} />
      {access.can("reduce") && (
        <div id="specs">
          <SpecSection machine={machine} />
        </div>
      )}
      {request.sheet}
    </>
  );
}
