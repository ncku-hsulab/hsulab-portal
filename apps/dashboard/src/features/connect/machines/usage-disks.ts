/**
 * The disk list on a machine's 用量 page. A Kubernetes node or a container host mounts dozens of
 * volumes that are the orchestrator's or the runtime's (kubelet pods, CSI plugins, overlay
 * layers, snap loops): they are not the machine's own disks, so they sit behind 「顯示全部」.
 */

const CONTAINER_MOUNT = [
  /^\/var\/lib\/kubelet(\/|$)/,
  /kubernetes\.io[~/]csi/,
  /^\/var\/lib\/(docker|containerd|containers|rancher)(\/|$)/,
  /^\/run\/(containerd|k3s|docker|netns)(\/|$)/,
  /^\/snap\//,
  /^\/dev\/shm$/,
  /^\/sys\/fs\/cgroup(\/|$)/,
];

export function isContainerMount(mount: string): boolean {
  return CONTAINER_MOUNT.some((pattern) => pattern.test(mount));
}

/** A mount path cut in the middle, so both its start and its end stay readable (…). */
export function middleEllipsis(text: string, max = 40): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) * 0.55);
  const tail = max - 1 - head;
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

/** The disks to show by default, and how many container mounts sit behind 「顯示全部」. */
export function splitDisks<T extends { mount: string }>(disks: T[]) {
  const own = disks.filter((disk) => !isContainerMount(disk.mount));
  return { own, hidden: disks.length - own.length };
}
