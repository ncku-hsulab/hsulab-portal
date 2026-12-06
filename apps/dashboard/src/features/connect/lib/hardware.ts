import { bytesText } from "@/features/operations/status/model";
import type { Inventory } from "../api/types";

/**
 * The 硬體 page's words, from the inventory. Every function returns undefined for what the
 * machine did not report, so the page leaves the row out instead of showing a placeholder. Pure,
 * for tests.
 */

const join = (parts: (string | undefined | false)[], separator = " · ") =>
  parts.filter(Boolean).join(separator) || undefined;

/** 「2.1 GHz」 */
export const hzText = (hz?: number) =>
  hz ? `${(hz / 1e9).toFixed(hz % 1e9 === 0 ? 0 : 1)} GHz` : undefined;

/** Disk sizes the way their makers label them (1 TB = 10¹² bytes). */
export function driveSize(bytes?: number) {
  if (!bytes) return undefined;
  const [unit, size] = bytes >= 1e12 ? ["TB", 1e12] : bytes >= 1e9 ? ["GB", 1e9] : ["MB", 1e6];
  const value = bytes / (size as number);
  return `${value >= 100 ? Math.round(value) : Number(value.toPrecision(3))} ${unit}`;
}

/** 「10 Gb/s」, 「100 Mb/s」 */
export const speedText = (mbps?: number) =>
  mbps
    ? mbps >= 1000
      ? `${Number((mbps / 1000).toPrecision(3))} Gb/s`
      : `${mbps} Mb/s`
    : undefined;

/** The model with its maker in front, unless the model already starts with it. */
export function withVendor(vendor?: string, model?: string) {
  if (!model) return vendor;
  if (!vendor || model.toLowerCase().startsWith(vendor.toLowerCase())) return model;
  return `${vendor} ${model}`;
}

/** 「64 核心 · 128 執行緒」; one number when they are the same or only one is known. */
export function coresText(cpu: Inventory["cpu"]) {
  if (!cpu) return undefined;
  const { cores, threads } = cpu;
  if (cores && threads && cores !== threads) return `${cores} 核心 · ${threads} 執行緒`;
  if (cores) return `${cores} 核心`;
  return threads ? `${threads} 執行緒` : undefined;
}

/** 「基本 2.1 GHz · 最高 4.1 GHz」 */
export function clockText(cpu: Inventory["cpu"]) {
  if (!cpu) return undefined;
  const base = hzText(cpu.baseHz);
  const max = hzText(cpu.maxHz);
  if (base && max && base !== max) return `基本 ${base} · 最高 ${max}`;
  return base ?? max;
}

/** 「DDR5 · 4800 MT/s」 */
export const memoryKind = (memory: Inventory["memory"]) =>
  join([memory?.type, memory?.speedMTs ? `${memory.speedMTs} MT/s` : undefined]);

export const memoryTotal = (inventory: Inventory | null) => inventory?.memory?.totalBytes;

const driveKinds = { nvme: "NVMe SSD", ssd: "SSD", hdd: "硬碟" } as const;
export const driveKind = (kind?: keyof typeof driveKinds) => (kind ? driveKinds[kind] : undefined);

const interfaceKinds = { ethernet: "乙太網路", wifi: "Wi-Fi", other: "其他" } as const;
export const interfaceKind = (kind?: keyof typeof interfaceKinds) =>
  kind ? interfaceKinds[kind] : undefined;

/** One GPU's second line: its maker (unless the model names it) and driver. */
export function gpuDetail(gpu: Inventory["gpus"][number]) {
  const named = gpu.vendor && gpu.model?.toLowerCase().startsWith(gpu.vendor.toLowerCase());
  return join([
    named ? undefined : gpu.vendor,
    gpu.driverVersion && `驅動程式 ${gpu.driverVersion}`,
  ]);
}

/** 「NVIDIA H100L-3-47C 47 GiB」, or 「4 × RTX 4090 24 GiB」 when they are the same. */
export function gpuSummary(gpus: Inventory["gpus"]) {
  const labels = gpus.map((gpu) =>
    join(
      [
        withVendor(undefined, gpu.model) ?? "GPU",
        gpu.memoryBytes ? bytesText(gpu.memoryBytes) : undefined,
      ],
      " ",
    ),
  );
  return new Set(labels).size === 1 && labels.length > 1
    ? `${labels.length} × ${labels[0]}`
    : labels.join("、");
}

/** The 硬體 row's summary in the machine's list: the GPU, else the processor. */
export function hardwareSummary(inventory: Inventory | null) {
  if (!inventory) return undefined;
  if (inventory.gpus.length) return gpuSummary(inventory.gpus);
  return inventory.cpu?.model;
}

/** Mounts that are the system's plumbing, not space anyone fills. */
const PLUMBING = [
  /^\/dev(\/|$)/,
  /^\/boot(\/|$)/,
  /^\/System\/Volumes\/(?!Data$)/,
  /^\/private\/var\//,
  /^\/Volumes\/Recovery$/,
  /^\/snap\//,
  /^\/run(\/|$)/,
];

export type DiskUse = { mount: string; usedBytes: number; totalBytes: number };

/**
 * The disks 使用狀況 shows: a sample's used bytes with the size from the sample or the
 * inventory, without system plumbing. On macOS the data volume is where files go, so it stands in
 * for `/` (the sealed system volume) under the same name.
 */
export function usageDisks(
  samples: { mount?: string; usedBytes?: number; totalBytes?: number }[],
  inventory: { mount: string; totalBytes?: number }[],
): DiskUse[] {
  const size = new Map(inventory.map((disk) => [disk.mount, disk.totalBytes]));
  const hasData = samples.some((disk) => disk.mount === "/System/Volumes/Data");
  const out: DiskUse[] = [];
  for (const disk of samples) {
    if (!disk.mount || disk.usedBytes === undefined) continue;
    if (hasData && disk.mount === "/") continue;
    if (PLUMBING.some((pattern) => pattern.test(disk.mount!))) continue;
    const totalBytes = disk.totalBytes ?? size.get(disk.mount);
    if (!totalBytes) continue;
    const mount = disk.mount === "/System/Volumes/Data" ? "/" : disk.mount;
    out.push({ mount, usedBytes: disk.usedBytes, totalBytes });
  }
  return out;
}
