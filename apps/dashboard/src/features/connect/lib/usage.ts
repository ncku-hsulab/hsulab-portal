import { bytesText } from "@/features/operations/status/model";
import type { Inventory } from "../api/types";
import { withVendor } from "./hardware";

/** 「54.1 GiB」 → number 「54.1」, unit 「GiB」; 「24%」 → 「24」, 「%」; 「—」 stays whole. */
export function splitUnit(text: string): { number: string; unit: string } {
  const match = /^([-+]?[\d.,]+)\s*(.*)$/.exec(text);
  return match ? { number: match[1]!, unit: match[2]! } : { number: text, unit: "" };
}

/** The mean and the peak of a chart's readings; null when it has none. */
export function seriesStats(
  values: readonly (number | null)[],
): { mean: number; peak: number } | null {
  const known = values.filter((value): value is number => value !== null);
  if (!known.length) return null;
  return {
    mean: known.reduce((sum, value) => sum + value, 0) / known.length,
    peak: Math.max(...known),
  };
}

export type GpuModel = { label: string; count: number; indexes: number[] };

/**
 * The machine's GPUs by model, in the order they first appear: one line for 「8 × NVIDIA A100
 * 80.0 GiB」, one per model when they are mixed.
 */
export function gpuModels(gpus: Inventory["gpus"]): GpuModel[] {
  const models = new Map<string, GpuModel>();
  gpus.forEach((gpu, index) => {
    const name = withVendor(undefined, gpu.model) ?? "GPU";
    const label = gpu.memoryBytes ? `${name} ${bytesText(gpu.memoryBytes)}` : name;
    const model = models.get(label) ?? { label, count: 0, indexes: [] };
    model.count++;
    model.indexes.push(index);
    models.set(label, model);
  });
  return [...models.values()];
}
