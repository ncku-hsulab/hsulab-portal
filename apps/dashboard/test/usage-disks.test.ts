import { describe, expect, test } from "bun:test";
import {
  isContainerMount,
  middleEllipsis,
  splitDisks,
} from "../src/features/connect/machines/usage-disks";

describe("disk list", () => {
  test("orchestrator and runtime mounts are container mounts", () => {
    for (const mount of [
      "/var/lib/kubelet/pods/3f2a/volumes/kubernetes.io~csi/pvc-1/mount",
      "/var/lib/kubelet/plugins/csi",
      "/var/lib/docker/overlay2/abc/merged",
      "/var/lib/containerd/io.containerd.snapshotter.v1.overlayfs",
      "/run/containerd/io.containerd.runtime",
      "/snap/core22/1600",
      "/dev/shm",
    ]) {
      expect(isContainerMount(mount)).toBe(true);
    }
  });

  test("the machine's own disks are not hidden", () => {
    for (const mount of ["/", "/data", "/home", "/srv/nas", "/var/lib/postgresql"]) {
      expect(isContainerMount(mount)).toBe(false);
    }
  });

  test("splitDisks keeps the own disks and counts the rest", () => {
    const disks = [{ mount: "/" }, { mount: "/var/lib/kubelet/pods/a" }, { mount: "/data" }];
    const { own, hidden } = splitDisks(disks);
    expect(own.map((disk) => disk.mount)).toEqual(["/", "/data"]);
    expect(hidden).toBe(1);
  });

  test("long paths are cut in the middle to the width asked", () => {
    const path =
      "/var/lib/kubelet/pods/3f2a9c0e-1b2d-4e5f-8a9b-0c1d2e3f4a5b/volumes/kubernetes.io~csi/pvc-1/mount";
    const short = middleEllipsis(path, 40);
    expect(short.length).toBe(40);
    expect(short.startsWith("/var/lib/kubelet")).toBe(true);
    expect(short.includes("…")).toBe(true);
    expect(middleEllipsis("/data", 40)).toBe("/data");
  });
});
