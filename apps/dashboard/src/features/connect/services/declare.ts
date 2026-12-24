import type { Service } from "../api/types";
import { isDnsLabel } from "../lib/format";
import { serviceType, type ServiceKey } from "./types";

/*
 * 新增服務: a service typed in a form, and what it is declared as. Pure, for the share form and a
 * machine's own 新增.
 */

/** As typed. `proto` counts only for 其他; an empty `name` takes the derived one. */
export type NewService = {
  id: string;
  type: ServiceKey;
  port: string;
  proto: "TCP" | "UDP";
  name: string;
};
export type Declared = Pick<Service, "name" | "protocol" | "port">;

/** Everything but SSH, which is a choice of its own. */
/** One port is one service, whatever it is called: HTTP and TCP share the TCP ports. */
export const samePort = (a: Declared, b: Declared) =>
  a.port === b.port && (a.protocol === "UDP") === (b.protocol === "UDP");

export const newService = (type: ServiceKey = "smb"): NewService => ({
  id: crypto.randomUUID(),
  type,
  port: String(serviceType(type).port ?? ""),
  proto: "TCP",
  name: "",
});

/** The first type whose port nothing uses yet. */
export function nextType(taken: readonly Pick<Service, "port">[]): ServiceKey {
  const order: ServiceKey[] = ["smb", "http", "rdp", "vnc", "postgres", "mysql", "rtmp", "rtsp"];
  return order.find((key) => !taken.some((s) => s.port === serviceType(key).port)) ?? "other";
}

/** `base`, or `base-2`, `base-3`…: a DNS label no other service has. */
export function uniqueName(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * What each entry is declared as, or why it cannot be yet (an empty reason: still being typed).
 * One port is one service: a second name for it would leave a share that names neither.
 */
export function declare(
  entries: readonly NewService[],
  existing: readonly Declared[],
): (Declared | { problem: string })[] {
  const taken: Declared[] = [...existing];
  return entries.map((entry) => {
    const type = serviceType(entry.type);
    const port = Number(entry.port);
    if (!entry.port.trim()) return { problem: "" };
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      return { problem: "連接埠須介於 1 到 65535。" };
    if (port === 22) return { problem: "連接埠 22 留給 SSH。" };
    const protocol = entry.type === "other" ? entry.proto : type.protocol;
    const same = taken.find((item) => samePort(item, { name: "", protocol, port }));
    if (same) return { problem: `${same.name} 已使用這個連接埠。` };
    const names = taken.map((item) => item.name);
    if (entry.name && !isDnsLabel(entry.name))
      return { problem: "名稱只能用小寫英文字母、數字與 -。" };
    if (entry.name && names.includes(entry.name)) return { problem: "已有同名的服務。" };
    const base = entry.type === "other" ? `${protocol.toLowerCase()}-${port}` : type.name;
    const next = { name: entry.name || uniqueName(base, names), protocol, port };
    taken.push(next);
    return next;
  });
}

/**
 * The entries a signing already put on the machine, once its second half failed: they are services
 * there now, to be ticked instead of declared again. `sent`: what each entry was sent as. An entry
 * nobody signed yet keeps its conflict.
 */
export function landed(
  sent: ReadonlyMap<string, Declared>,
  existing: readonly Declared[],
): Map<string, string> {
  const found = new Map<string, string>();
  for (const [id, item] of sent) {
    const there = existing.find((service) => samePort(service, item));
    if (there) found.set(id, there.name);
  }
  return found;
}

export const isDeclared = (item: Declared | { problem: string }): item is Declared =>
  "name" in item;
