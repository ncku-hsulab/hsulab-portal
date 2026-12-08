import { Cpu, HardDrive, MemoryStick, Monitor, Network, Server } from "lucide-react";
import { Row, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { bytesText } from "@/features/operations/status/model";
import type { MachineDetail } from "../api/types";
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
import { Glyph } from "../lib/ui";

/**
 * 規格, a group on 概覽 (2026-12-09): what the machine is made of, as hsulabd read it. One group
 * with one caption level; each fact or device is a row, and a fact the machine did not report
 * has no row (never a placeholder). Nothing when the machine has not reported yet.
 */
export function SpecSection({ machine }: { machine: MachineDetail }) {
  const inventory = machine.inventory;
  if (!inventory) return null;
  const { cpu, memory, system, gpus, drives, interfaces } = inventory;
  const model = withVendor(system?.vendor, system?.model);
  const cpuName = withVendor(cpu?.vendor, cpu?.model);
  const cores = coresText(cpu);
  const clock = clockText(cpu);
  const memoryType = memoryKind(memory);
  if (
    !model &&
    !cpuName &&
    !cores &&
    !clock &&
    !memory?.totalBytes &&
    !memoryType &&
    !gpus.length &&
    !drives.length &&
    !interfaces.length
  )
    return null;

  return (
    <Section caption="規格">
      {model && <ValueRow leading={<Glyph icon={Server} />} label="機型" value={model} />}
      {cpuName && <ValueRow leading={<Glyph icon={Cpu} />} label="處理器" value={cpuName} />}
      {cores && <ValueRow label="核心" value={cores} />}
      {clock && <ValueRow label="時脈" value={clock} />}
      {memory?.totalBytes ? (
        <ValueRow
          leading={<Glyph icon={MemoryStick} />}
          label="記憶體"
          value={bytesText(memory.totalBytes)}
        />
      ) : null}
      {memoryType && <ValueRow label="記憶體類型" value={memoryType} />}
      {gpus.map((gpu, index) => (
        <Row
          key={`gpu-${index}`}
          leading={<Glyph icon={Monitor} />}
          label={withVendor(undefined, gpu.model) ?? `GPU ${index}`}
          detail={gpuDetail(gpu)}
          value={gpu.memoryBytes ? bytesText(gpu.memoryBytes) : undefined}
        />
      ))}
      {drives.map((drive, index) => (
        <Row
          key={`drive-${index}`}
          leading={<Glyph icon={HardDrive} />}
          label={drive.model ?? driveKind(drive.kind) ?? `磁碟 ${index + 1}`}
          detail={drive.model ? driveKind(drive.kind) : undefined}
          value={driveSize(drive.sizeBytes)}
        />
      ))}
      {interfaces.map((item) => (
        <Row
          key={`if-${item.name}`}
          leading={<Glyph icon={Network} />}
          label={item.name}
          detail={interfaceKind(item.kind)}
          value={speedText(item.speedMbps)}
        />
      ))}
    </Section>
  );
}
