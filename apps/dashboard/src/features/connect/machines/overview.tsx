import {
  Activity,
  Boxes,
  KeyRound,
  Settings2,
  Share2,
  SquareTerminal,
  UsersRound,
} from "lucide-react";
import { useState } from "react";
import { DrillList, type DrillItem } from "@/components/drill-list";
import { Chip } from "@/components/resource-list";
import { Group, SubHeader } from "@/components/settings-page";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { bytesText } from "@/features/operations/status/model";
import { Notice } from "@/components/page-layout";
import { listMachines } from "../api/client";
import { hasUpdate, presence } from "../lib/format";
import { useConnect } from "../lib/query";
import { Facts, Quiet } from "../lib/ui";
import { RequestSheet } from "../requests/request-sheet";
import { connectPath, type MachinePage } from "../views";
import type { MachineProps } from "./machine-screen";
import { needsPin, PortalKeyPinBanner } from "./portal-key-pin";
import { effectivePolicy, reductionLabel } from "./reductions";
import { UsagePanel } from "./usage";

/** 概覽 (proposal §2.2): what the machine is and how it is doing; everything else one tap down. */
export function OverviewPage({ machine, role, viewer, nav }: MachineProps) {
  const [requesting, setRequesting] = useState(false);
  // The re-pin applies to all of this person's affected machines, so the banner lists them.
  const pinNeeded = role.sign && machine.needsPortalKeyRepin === true;
  const [machines] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal), {
    enabled: pinNeeded,
  });
  const affected = machines.status === "ready" ? needsPin(machines.value.items, viewer) : [];
  const state = presence(machine);
  const open = (page: MachinePage) => nav.go({ name: "machine", machine: machine.name, page });
  const href = (page: MachinePage) => connectPath({ name: "machine", machine: machine.name, page });
  const back = () => nav.back({ name: "machines", scope: machine.mine ? "mine" : "shared" });
  const owner = machine.mine ? "你" : (machine.ownerName ?? "其他成員");

  // D3: a lab machine the viewer has no access to shows only its name and 請求存取.
  if (!role.manage && !role.grantee)
    return (
      <>
        <SubHeader
          title={machine.name}
          back="機器"
          onBack={back}
          description={`擁有者 ${owner}`}
          actions={
            <Button className="h-10 rounded-full" onClick={() => setRequesting(true)}>
              請求存取
            </Button>
          }
        />
        <Quiet title="你還沒有這台機器的存取權">
          送出請求後，擁有者或簽署者核准，存取會在你選的時間後自動結束。
        </Quiet>
        <RequestSheet machine={machine} open={requesting} onOpenChange={setRequesting} />
      </>
    );

  const inventory = machine.inventory;
  const gpus = inventory?.gpus ?? [];
  const effective = effectivePolicy(machine);
  const services = effective.services;
  const activeGrants = machine.grants.filter((grant) => !grant.revokedAt);
  const items: DrillItem[] = [
    {
      href: href("services"),
      icon: Boxes,
      title: "服務",
      summary: services.length
        ? `${services.length} 個公開 · ${services.map((service) => service.name).join(", ")}`
        : "還沒有公開服務",
    },
    ...(role.manage
      ? [
          {
            href: href("access"),
            icon: Share2,
            title: "存取與分享",
            summary: [
              activeGrants.length ? `${activeGrants.length} 項存取` : "只有你",
              machine.pendingRequestCount ? `${machine.pendingRequestCount} 個請求待核准` : null,
            ]
              .filter(Boolean)
              .join(" · "),
          },
        ]
      : []),
    {
      href: href("ssh"),
      icon: SquareTerminal,
      title: "SSH",
      summary: machine.policy
        ? effective.sshEnabled
          ? effective.portalCert
            ? "已開啟 · 入口憑證登入"
            : "已開啟"
          : "已關閉"
        : "連線方式",
    },
    ...(role.manage
      ? [
          {
            href: href("accounts"),
            icon: UsersRound,
            title: "本機帳號",
            summary: effective.sharedServer ? "共用伺服器" : "hsulabd 建立的帳號",
          },
          { href: href("activity"), icon: Activity, title: "最近連線", summary: "最近 30 天" },
          {
            href: href("settings"),
            icon: Settings2,
            title: "設定",
            summary: [
              machine.autoUpdate === false ? "手動更新" : "自動更新",
              hasUpdate(machine)
                ? `有新版本 ${machine.latestVersion}`
                : machine.daemonVersion && `${machine.daemonVersion} 是最新版`,
            ]
              .filter(Boolean)
              .join(" · "),
          },
        ]
      : []),
  ];

  return (
    <>
      <SubHeader
        title={machine.name}
        back="機器"
        onBack={back}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {machine.kind === "LAB" && <Chip label="實驗室" tone="info" />}
            <StatusText label={state.label} tone={state.tone} />
            <span>
              擁有者 {owner}
              {machine.os && ` · ${machine.os}`}
              {machine.daemonVersion && ` · hsulabd ${machine.daemonVersion}`}
            </span>
          </span>
        }
        actions={
          role.grantee ? (
            <Button variant="outline" className="h-10 rounded-full" onClick={() => open("ssh")}>
              <KeyRound aria-hidden />
              連線方式
            </Button>
          ) : undefined
        }
      />
      {pinNeeded && (
        <PortalKeyPinBanner machines={affected.length ? affected : [machine]} className="mb-5" />
      )}
      {!machine.relayHealthy && (
        <Notice tone="warning" className="mb-5">
          連線服務異常，機器狀態可能不是最新。
        </Notice>
      )}
      <UsagePanel machine={machine} />
      {role.manage && (
        <Group title="硬體">
          <div className="px-1">
            <Facts
              items={[
                ...(inventory?.cpu?.model
                  ? [
                      {
                        label: "處理器",
                        value: `${inventory.cpu.model}${inventory.cpu.cores ? ` · ${inventory.cpu.cores} 核` : ""}`,
                      },
                    ]
                  : []),
                ...(inventory?.memoryBytes
                  ? [{ label: "記憶體", value: bytesText(inventory.memoryBytes) }]
                  : []),
                ...(gpus.length
                  ? [
                      {
                        label: "GPU",
                        value: gpus
                          .map(
                            (gpu) =>
                              `${gpu.name ?? "GPU"}${gpu.memoryBytes ? ` ${bytesText(gpu.memoryBytes)}` : ""}`,
                          )
                          .join("、"),
                      },
                    ]
                  : []),
                ...(machine.addresses.length
                  ? [{ label: "位址", value: machine.addresses.join(" · ") }]
                  : []),
                ...(machine.hostname ? [{ label: "主機名稱", value: machine.hostname }] : []),
                ...(machine.arch ? [{ label: "架構", value: machine.arch }] : []),
              ]}
            />
          </div>
        </Group>
      )}
      <Group title={role.manage ? "管理" : "你可以使用"}>
        <DrillList items={items} onOpen={(next) => nav.go(viewFromHref(next, machine.name))} />
      </Group>
      {role.manage && effective.reductions.length > 0 && (
        <p className="mt-2 px-1 text-[13px] text-pretty text-muted-foreground">
          已生效、尚未簽入政策：{[...new Set(effective.reductions.map(reductionLabel))].join("、")}
          。{role.sign ? "下次簽署時會一併寫入。" : "擁有者下次簽署時會一併寫入。"}
        </p>
      )}
    </>
  );
}

function viewFromHref(href: string, machine: string) {
  const page = href.split("/").pop() as MachinePage;
  return { name: "machine" as const, machine, page };
}
