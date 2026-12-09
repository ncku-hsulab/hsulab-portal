import { expect, test } from "bun:test";
import { parseMachineDetail } from "../src/features/connect/api/parse";
import {
  clockText,
  coresText,
  driveSize,
  gpuDetail,
  hardwareSummary,
  memoryKind,
  speedText,
  usageDisks,
  withVendor,
} from "../src/features/connect/lib/hardware";

test("unknown facts have no words, never a placeholder", () => {
  expect(coresText(undefined)).toBeUndefined();
  expect(coresText({ threads: 64 })).toBe("64 執行緒");
  expect(coresText({ cores: 32, threads: 64 })).toBe("32 核心 · 64 執行緒");
  expect(coresText({ cores: 10, threads: 10 })).toBe("10 核心");
  expect(clockText({ model: "Apple M5" })).toBeUndefined();
  expect(clockText({ baseHz: 2_100_000_000, maxHz: 4_100_000_000 })).toBe(
    "基本 2.1 GHz · 最高 4.1 GHz",
  );
  expect(clockText({ maxHz: 3_000_000_000 })).toBe("3 GHz");
  expect(memoryKind({ totalBytes: 1 })).toBeUndefined();
  expect(memoryKind({ type: "DDR5", speedMTs: 4800 })).toBe("DDR5 · 4800 MT/s");
  expect(speedText(undefined)).toBeUndefined();
  expect(speedText(10_000)).toBe("10 Gb/s");
  expect(speedText(100)).toBe("100 Mb/s");
  expect(driveSize(1_920_383_410_176)).toBe("1.92 TB");
  expect(driveSize(8_001_563_222_016)).toBe("8 TB");
  expect(withVendor("Intel", "INTEL(R) XEON(R) GOLD 6548Y+")).toBe("INTEL(R) XEON(R) GOLD 6548Y+");
  expect(withVendor("Supermicro", "X13DEI")).toBe("Supermicro X13DEI");
  expect(gpuDetail({ vendor: "NVIDIA", model: "NVIDIA H100", driverVersion: "595.71.05" })).toBe(
    "驅動程式 595.71.05",
  );
  expect(gpuDetail({ vendor: "AMD", model: "Radeon PRO W7900" })).toBe("AMD");
});

test("the 硬體 summary names the GPUs, else the processor", () => {
  const gpu = { vendor: "NVIDIA", model: "NVIDIA GeForce RTX 4090", memoryBytes: 24 * 2 ** 30 };
  const base = { gpus: [], drives: [], interfaces: [], disks: [] };
  expect(hardwareSummary({ ...base, gpus: [gpu, gpu] })).toBe(
    "2 × NVIDIA GeForce RTX 4090 24.0 GiB",
  );
  expect(hardwareSummary({ ...base, cpu: { model: "AMD EPYC 7543" } })).toBe("AMD EPYC 7543");
  expect(hardwareSummary(null)).toBeUndefined();
});

test("usage disks take sizes from the inventory and leave out system plumbing", () => {
  const disks = usageDisks(
    [
      { mount: "/", usedBytes: 12 },
      { mount: "/System/Volumes/Data", usedBytes: 600 },
      { mount: "/System/Volumes/VM", usedBytes: 5 },
      { mount: "/boot/efi", usedBytes: 1 },
      { mount: "/data", usedBytes: 50 },
      { mount: "/scratch", usedBytes: 50 },
    ],
    [
      { mount: "/", totalBytes: 1000 },
      { mount: "/System/Volumes/Data", totalBytes: 1000 },
      { mount: "/System/Volumes/VM", totalBytes: 1000 },
      { mount: "/boot/efi", totalBytes: 100 },
      { mount: "/data", totalBytes: 200 },
    ],
  );
  expect(disks).toEqual([
    { mount: "/", usedBytes: 600, totalBytes: 1000 },
    { mount: "/data", usedBytes: 50, totalBytes: 200 },
  ]);
});

test("the inventory parses the contract's groups; an old machine's lists are empty", () => {
  const detail = (inventory: unknown) =>
    parseMachineDetail({
      id: "m",
      name: "gpu-lab",
      kind: "PERSONAL",
      ownerUserId: "u",
      online: true,
      transport: "quic",
      lastOnlineAt: null,
      hostname: null,
      os: null,
      arch: null,
      daemonVersion: null,
      policyVersion: 1,
      mine: true,
      permissions: [],
      capabilities: ["view_all", "reduce", "sign", "approve", "handover"],
      services: [],
      grants: [],
      addresses: [],
      sshLogins: [],
      adminAccess: null,
      relayHealthy: true,
      inventory,
    }).inventory;
  expect(detail(null)).toBeNull();
  const inventory = detail({
    cpu: { model: "INTEL(R) XEON(R) GOLD 6548Y+", threads: 64 },
    memory: { totalBytes: 67378143232 },
    gpus: [{ model: "NVIDIA H100L-3-47C", memoryBytes: 50465865728 }],
    drives: [{ model: "QEMU HARDDISK", sizeBytes: 1, kind: "tape" }],
    interfaces: [],
    disks: [{ mount: "/", totalBytes: 1040318562304 }],
  });
  expect(inventory?.memory?.totalBytes).toBe(67378143232);
  expect(inventory?.gpus[0]?.model).toBe("NVIDIA H100L-3-47C");
  expect(inventory?.drives[0]?.kind).toBeUndefined();
});
