import { Activity, Boxes, Settings2, Share2, SquareTerminal, UsersRound } from "lucide-react";
import { useState } from "react";
import { type DrillItem } from "@/components/drill-list";
import { NavigationRow, Section, ValueRow } from "@/components/list";
import { Button } from "@/components/ui/button";
import { bytesText } from "@/features/operations/status/model";
import { EmptyState, Notice } from "@/components/page-layout";
import { listMachines } from "../api/client";
import { hasUpdate } from "../lib/format";
import { useConnect } from "../lib/query";
import { RequestSheet } from "../requests/request-sheet";
import type { MachinePage } from "../views";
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
  const href = (page: MachinePage) => nav.href({ name: "machine", machine: machine.name, page });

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
            ? "已開啟 · HsuLab 帳號登入"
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

  const hardware = [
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
    ...(machine.addresses.length ? [{ label: "位址", value: machine.addresses.join(" · ") }] : []),
    ...(machine.hostname ? [{ label: "主機名稱", value: machine.hostname }] : []),
    ...(machine.arch ? [{ label: "架構", value: machine.arch }] : []),
  ];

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
      <UsagePanel machine={machine} />
      {role.manage && hardware.length > 0 && (
        <Section caption="硬體">
          {hardware.map((fact) => (
            <ValueRow key={fact.label} label={fact.label} value={fact.value} />
          ))}
        </Section>
      )}
      <Section
        caption={role.manage ? "管理" : "你可以使用"}
        footer={
          role.manage && effective.reductions.length > 0
            ? `已生效、尚未簽入政策：${[...new Set(effective.reductions.map(reductionLabel))].join("、")}。${role.sign ? "下次簽署時會一併寫入。" : "擁有者下次簽署時會一併寫入。"}`
            : undefined
        }
      >
        {items.map((item) => (
          <NavigationRow
            key={item.href}
            icon={item.icon}
            title={item.title}
            value={item.summary}
            href={item.href}
            onNavigate={() => nav.go(viewFromHref(item.href, machine.name))}
          />
        ))}
      </Section>
    </>
  );
}

function viewFromHref(href: string, machine: string) {
  const page = href.split("/").pop() as MachinePage;
  return { name: "machine" as const, machine, page };
}
