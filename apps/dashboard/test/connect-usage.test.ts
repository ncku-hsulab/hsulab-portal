import { expect, test } from "bun:test";
import { gpuModels, seriesStats, splitUnit } from "../src/features/connect/lib/usage";

const GB = 1024 ** 3;

test("a reading splits into its number and its unit", () => {
  expect(splitUnit("54.1 GiB")).toEqual({ number: "54.1", unit: "GiB" });
  expect(splitUnit("24%")).toEqual({ number: "24", unit: "%" });
  expect(splitUnit("12.5 MiB/s")).toEqual({ number: "12.5", unit: "MiB/s" });
  expect(splitUnit("—")).toEqual({ number: "—", unit: "" });
});

test("range stats skip empty slots", () => {
  expect(seriesStats([null, 0.2, 0.4, null])).toEqual({ mean: 0.30000000000000004, peak: 0.4 });
  expect(seriesStats([null, null])).toBeNull();
});

test("GPUs group by model in order, with their indexes", () => {
  const h100 = { vendor: "NVIDIA", model: "NVIDIA H100 80GB HBM3", memoryBytes: 80 * GB };
  expect(gpuModels(Array.from({ length: 8 }, () => h100))).toEqual([
    { label: "NVIDIA H100 80GB HBM3 80.0 GiB", count: 8, indexes: [0, 1, 2, 3, 4, 5, 6, 7] },
  ]);
  const mixed = gpuModels([
    { model: "NVIDIA GeForce RTX 4090", memoryBytes: 24 * GB },
    { model: "NVIDIA RTX A6000", memoryBytes: 48 * GB },
    { model: "NVIDIA GeForce RTX 4090", memoryBytes: 24 * GB },
    { vendor: "Apple" },
  ]);
  expect(mixed.map((model) => [model.label, model.indexes])).toEqual([
    ["NVIDIA GeForce RTX 4090 24.0 GiB", [0, 2]],
    ["NVIDIA RTX A6000 48.0 GiB", [1]],
    ["GPU", [3]],
  ]);
});
