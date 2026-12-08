import { Cpu, HardDrive, MemoryStick, Monitor, Network, Server } from "lucide-react";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { Row, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { bytesText } from "@/features/operations/status/model";
import {
  clockText,
  coresText,
  driveKind,
  driveSize,
  gpuDetail,
  interfaceKind,
  memoryKind,
  speedText,
  withVendor,
} from "../lib/hardware";
import { Columns, Glyph } from "../lib/ui";
import { MachineHeader, type MachineProps } from "./machine-screen";

/**
 * 硬體: what the machine is made of, as hsulabd read it. Grouped like iOS 關於本機; a fact the
 * machine did not report has no row (never a placeholder). On wide screens related groups sit
 * side by side.
 */
export function HardwarePage({ machine }: MachineProps) {
  const inventory = machine.inventory;
  if (!inventory)
    return (
      <>
        <MachineHeader title="硬體" />
        <EmptyState title="還沒有硬體資料" info="機器上線後會回報，之後有變化時更新。" />
      </>
    );
  const { cpu, memory, system, gpus, drives, interfaces } = inventory;
  const model = withVendor(system?.vendor, system?.model);
  const cpuName = withVendor(cpu?.vendor, cpu?.model);
  const cores = coresText(cpu);
  const clock = clockText(cpu);
  const memoryType = memoryKind(memory);

  return (
    <>
      <MachineHeader
        title="硬體"
        info="hsulabd 啟動時讀取，之後每小時檢查一次。不含序號等識別資料。"
      />
      {model && (
        <Section caption="系統">
          <ValueRow leading={<Glyph icon={Server} />} label="機型" value={model} />
        </Section>
      )}
      <Columns>
        {(cpuName || cores || clock) && (
          <Section caption="處理器">
            {cpuName && <ValueRow leading={<Glyph icon={Cpu} />} label="型號" value={cpuName} />}
            {cores && <ValueRow label="核心" value={cores} />}
            {clock && <ValueRow label="時脈" value={clock} />}
          </Section>
        )}
        {(memory?.totalBytes || memoryType) && (
          <Section caption="記憶體">
            {memory?.totalBytes ? (
              <ValueRow
                leading={<Glyph icon={MemoryStick} />}
                label="容量"
                value={bytesText(memory.totalBytes)}
              />
            ) : null}
            {memoryType && <ValueRow label="類型" value={memoryType} />}
          </Section>
        )}
      </Columns>
      {gpus.length > 0 && (
        <Section caption={gpus.length > 1 ? `GPU · ${gpus.length} 張` : "GPU"}>
          {gpus.map((gpu, index) => (
            <Row
              key={index}
              leading={<Glyph icon={Monitor} />}
              label={withVendor(undefined, gpu.model) ?? `GPU ${index}`}
              detail={gpuDetail(gpu)}
              value={gpu.memoryBytes ? bytesText(gpu.memoryBytes) : undefined}
            />
          ))}
        </Section>
      )}
      <Columns>
        {drives.length > 0 && (
          <Section caption="儲存裝置">
            {drives.map((drive, index) => (
              <Row
                key={index}
                leading={<Glyph icon={HardDrive} />}
                label={drive.model ?? driveKind(drive.kind) ?? `磁碟 ${index + 1}`}
                detail={drive.model ? driveKind(drive.kind) : undefined}
                value={driveSize(drive.sizeBytes)}
              />
            ))}
          </Section>
        )}
        {interfaces.length > 0 && (
          <Section caption="網路介面">
            {interfaces.map((item) => (
              <Row
                key={item.name}
                leading={<Glyph icon={Network} />}
                label={item.name}
                detail={interfaceKind(item.kind)}
                value={speedText(item.speedMbps)}
              />
            ))}
          </Section>
        )}
      </Columns>
    </>
  );
}
