import { ExternalLink } from "lucide-react";
import { CopyRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { cliCommands } from "../lib/cli-commands";
import { isDnsLabel, meshAddress } from "../lib/format";
import { Terminal } from "../lib/ui";
import { ServiceAction, serviceAction } from "./service-row";
import { serviceAddress } from "./types";
import type { UsableMachine, UsableService } from "./usable";

/** Which systems find a machine by its name. */
export const nameHint =
  "在已加入 Connect 的電腦使用主機名稱。若無法解析，請更新 Connect 或改用 Mesh IP。Linux 需要 systemd-resolved。";

/** How to connect to one service: its address by name and by number, and the one action. */
export function ServiceConnect({
  machine,
  service,
}: {
  machine: UsableMachine;
  service: UsableService;
}) {
  const { type, port, ports, sources } = service;
  const at = (host: string) => serviceAddress(type, host, port);
  // Its manager may see a service that is not open to them.
  const opens =
    machine.services.some((item) => item.key === service.key) &&
    serviceAction(machine, service)?.kind === "open";
  const setup = cliCommands.setupSmb.replace("<machine>", machine.name);
  return (
    <>
      <Section caption="連線" info={nameHint}>
        {opens && (
          <ValueRow
            icon={ExternalLink}
            label={type.key === "smb" ? "在檔案管理員開啟" : "開啟網址"}
            detail={service.url?.replace("https://", "")}
            trailing={<ServiceAction machine={machine} service={service} />}
          />
        )}
        <CopyRow label="名稱" value={at(meshAddress(machine.name))} stack />
        {machine.address && <CopyRow label="IP 位址" value={at(machine.address)} stack />}
        <ValueRow label="類型" value={type.key === "other" ? ports : `${type.short} · ${ports}`} />
        {sources.length > 0 && !machine.mine && (
          <ValueRow label="來源" value={sources.join("、")} />
        )}
      </Section>
      {type.key === "smb" && isDnsLabel(machine.name) && (
        <Section caption="用指令掛載" footer="在要使用的電腦執行。">
          <Terminal lines={[setup]} copy={setup} />
        </Section>
      )}
    </>
  );
}
